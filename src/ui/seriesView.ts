import type { AudioPlayer } from '../audio/audioPlayer';
import {
  decodeAudioForTranscription,
  transcribeAudio,
  type TranscriptSegment,
} from '../audio/transcription';
import { decodeAudioPeaks } from '../audio/waveformLoader';
import {
  clamp,
  clampViewport,
  lastIndexAtOrBefore,
  zoomViewport,
  type Viewport,
} from '../lib/chartMath';
import {
  groupVisibleCurvesByUnit,
  MIN_UNIT_CHART_GROUPS,
  type UnitCurveGroup,
} from '../lib/chartGroups';
import {
  decimalToHex,
  formatFileSize,
  formatNumber,
  formatOffsetMs,
  parseOffsetMsInput,
} from '../lib/format';
import {
  requestSaveDestination,
  saveBytesWithPicker,
  saveTextWithPicker,
  type SaveDestination,
} from '../lib/fileSave';
import { evaluateFormula, formatComputedValue } from '../lib/formula';
import {
  buildInterpretation,
  type InterpretationResult,
  type MatchConfidence,
} from '../lib/interpretation';
import { loadCustomObjectDictionary } from '../lib/interpretationSettings';
import { computeParameterScaleRange } from '../lib/parseSeries';
import { buildPdfReport, type PdfReportSections } from '../lib/pdfReport';
import { loadVehicleSettings, parseEcus } from '../lib/vehicleSettings';
import {
  loadStoredTranscribeModel,
  onTranscribeModelChange,
  saveStoredTranscribeModel,
} from '../lib/transcriptionSettings';
import {
  attachResizeHandle,
  loadColumnWidths,
  saveColumnWidths,
} from '../lib/columnSizing';
import {
  buildSyncSidecar,
  loadStoredOffset,
  offsetFingerprintKey,
  offsetStorageKey,
  roundOffsetSec,
  saveStoredOffset,
  syncMatchesAudio,
  syncMatchesCsv,
  syncMatchesGps,
  syncSidecarFileName,
  type OffsetStorageLike,
  type SyncSidecar,
} from '../lib/sync';
import { parseTranscriptText } from '../lib/transcript';
import { removeSeriesRows } from '../lib/seriesEdit';
import { buildSeriesExportCsv, seriesExportFileName } from '../lib/seriesExport';
import { formatClock, formatTimestampLocal } from '../lib/time';
import type { ParameterSeries, SeriesData, SeriesRow } from '../lib/types';
import { TimeSeriesChart } from './chart';
import { ICONS, escapeHtml, query } from './dom';
import { ColumnContextMenu } from './columnMenu';
import { GpsMap } from './gpsMap';
import { parameterColor } from './palette';
import { WaveformView } from './waveform';
import {
  gpxMatchesCsvName,
  gpxPositionAt,
  parseGpx,
  type GpxTrack,
} from '../lib/gpx';

export interface SeriesViewCallbacks {
  onRequestData: () => void;
  onRequestAudio: () => void;
  onRequestGpx: () => void;
  onToast: (message: string, kind?: 'info' | 'success' | 'error') => void;
}

export interface GpxFileData {
  name: string;
  size: number;
  content: string;
}

export type ApplySyncResult =
  | { ok: false; code: 'csv-mismatch'; reason: string }
  | {
      ok: true;
      appliedAudio: boolean;
      appliedGps: boolean;
      waitingForAudio: boolean;
      waitingForGps: boolean;
      mismatchedAudio: boolean;
      mismatchedGps: boolean;
      audioOffsetSec?: number;
      gpsOffsetSec?: number;
    };

const ROW_HEIGHT = 32;
const TABLE_HEADER_FALLBACK = 34;
const EMPTY_FILTER = '__empty__';
type ColumnFilterKey =
  | 'ecu'
  | 'did'
  | 'parameterKey'
  | 'rawValue'
  | 'hex'
  | 'computed'
  | 'unit';
type AnalysisSectionKind = 'transcript' | 'interpretation';
type PanelKey = 'charts' | 'audio' | 'gps' | 'sync' | 'playback' | 'analysis' | 'measures';
const PANEL_LABELS: Record<PanelKey, string> = {
  charts: 'Graphiques',
  audio: 'Audio',
  gps: 'GPS',
  sync: 'Synchronisation',
  playback: 'Lecture',
  analysis: 'Analyse',
  measures: 'Mesures',
};
const PANELS_COLLAPSED_KEY = 'ev-data-viewer.panels-collapsed-v1';
const FILTER_TITLES: Record<ColumnFilterKey, string> = {
  ecu: 'ECU (0x)',
  did: 'DID (0x)',
  parameterKey: 'Nom DID',
  rawValue: 'Data brute (0d)',
  hex: 'Data brute (0x)',
  computed: 'Data calculé',
  unit: 'Unité',
};
const FORMULA_KEY_PREFIX = 'ev-data-viewer.formula.v1.';
const CURVES_KEY_PREFIX = 'ev-data-viewer.curves.v1.';
const UNIT_KEY_PREFIX = 'ev-data-viewer.unit.v1.';
const FORMULA_HELP_HTML = `
  <div class="ft-title">Formule — couple ECU/DID</div>
  <div class="ft-row"><strong>Variables :</strong> <code>raw</code> (valeur brute décimale) · <code>hex</code> (valeur hexadécimale)</div>
  <div class="ft-row"><strong>Littéraux :</strong> <code>0xFF</code>, <code>0x0BB8</code></div>
  <div class="ft-row"><strong>Opérateurs :</strong> <code>+ - * / % **</code> · bit à bit <code>&amp; | ^ &lt;&lt; &gt;&gt; ~</code> · parenthèses</div>
  <div class="ft-row"><strong>Fonctions :</strong> <code>abs</code>, <code>round(x[, n])</code>, <code>floor</code>, <code>ceil</code>, <code>trunc</code>, <code>sqrt</code>, <code>sign</code>, <code>min</code>, <code>max</code>, <code>clamp(x, min, max)</code>, <code>pow</code>, <code>byte(n)</code> (octet 0 = A), <code>signed8(x)</code>, <code>signed16(x)</code>, <code>signed32(x)</code>, <code>float32(b0, b1, b2, b3)</code></div>
  <div class="ft-row"><strong>Exemples :</strong> <code>(raw - 300) * 0.01</code> · <code>(hex &gt;&gt; 8) &amp; 0xFF</code></div>
`;

function formulaStorageKey(parameterKey: string): string {
  return `${FORMULA_KEY_PREFIX}${parameterKey}`;
}

function curvesStorageKey(parameterKey: string): string {
  return `${CURVES_KEY_PREFIX}${parameterKey}`;
}

function unitStorageKey(parameterKey: string): string {
  return `${UNIT_KEY_PREFIX}${parameterKey}`;
}

function readStoredItem(key: string): string | null {
  const storage = getStorage();
  if (!storage) return null;
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function loadCollapsedPanels(): Set<PanelKey> {
  const stored = readStoredItem(PANELS_COLLAPSED_KEY);
  if (!stored) return new Set();
  try {
    const parsed = JSON.parse(stored) as unknown;
    if (!Array.isArray(parsed)) return new Set();
    return new Set(
      parsed.filter(
        (value): value is PanelKey =>
          typeof value === 'string' && value in PANEL_LABELS,
      ),
    );
  } catch {
    return new Set();
  }
}

function saveCollapsedPanels(panels: ReadonlySet<PanelKey>): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(PANELS_COLLAPSED_KEY, JSON.stringify([...panels]));
  } catch {
    // Stockage indisponible.
  }
}

function formatRelative(relSec: number): string {
  return relSec < 0 ? `-${formatClock(-relSec)}` : formatClock(relSec);
}

const SERIES_COLUMNS_KEY = 'ev-data-viewer.series-column-widths';
const SERIES_COLUMN_DEFAULTS = [82, 172, 52, 104, 64, 180, 82, 90, 150, 108, 68];
const SELECT_COLUMN_WIDTH = 34;

const UNIT_CHARTS_COLLAPSED_KEY = 'ev-data-viewer.unit-charts-collapsed-v1';

interface UnitChartEntry {
  group: UnitCurveGroup;
  card: HTMLElement;
  wrap: HTMLElement;
  curvesEl: HTMLElement;
  body: HTMLElement;
  titleEl: HTMLElement;
  countEl: HTMLElement;
  toggleBtn: HTMLButtonElement;
  toggleIcon: HTMLElement;
  chart: TimeSeriesChart;
  /** Clés des courbes cochées dans le sélecteur du graphique. */
  selectedKeys: Set<string>;
}

function loadUnitChartsCollapsed(): boolean {
  const storage = getStorage();
  if (!storage) return false;
  try {
    return storage.getItem(UNIT_CHARTS_COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
}

function saveUnitChartsCollapsed(collapsed: boolean): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(UNIT_CHARTS_COLLAPSED_KEY, collapsed ? '1' : '0');
  } catch {
    // stockage indisponible
  }
}

function getStorage(): OffsetStorageLike | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

export class SeriesView {
  private readonly container: HTMLElement;
  private readonly player: AudioPlayer;
  private readonly callbacks: SeriesViewCallbacks;
  private readonly chart: TimeSeriesChart;
  private readonly unitChartsPanel: HTMLElement;
  private readonly unitChartsGrid: HTMLElement;
  private readonly unitChartsToggleBtn: HTMLButtonElement;
  private readonly unitChartsToggleIcon: HTMLElement;
  private readonly mainChartToggleBtn: HTMLButtonElement;
  private readonly mainChartBody: HTMLElement;
  private readonly unitCharts = new Map<string, UnitChartEntry>();
  private readonly collapsedUnitCharts = new Set<string>();
  private readonly collapsedPanels = loadCollapsedPanels();
  private mainChartCollapsed = false;
  private unitChartsCollapsed = loadUnitChartsCollapsed();
  private computedParameters = new Map<string, ParameterSeries>();
  /** Série restreinte aux lignes visibles par les filtres du tableau. */
  private chartSeries: SeriesData | null = null;
  /** Vrai si les graphiques reflètent actuellement des filtres de lignes actifs. */
  private chartFiltersActive = false;
  private readonly waveform: WaveformView;
  private readonly unsubscribePlayer: () => void;

  private series: SeriesData | null = null;
  private rowTimes: number[] = [];
  private offsetSec = 0;
  private domain: Viewport = { start: 0, end: 1 };
  private viewport: Viewport = { start: 0, end: 1 };
  private rawKeys = new Set<string>();
  private calcKeys = new Set<string>();
  private selectedRowIndex: number | null = null;
  private currentRowIndex: number | null = null;
  private filteredRows: SeriesRow[] = [];
  private visibleTableRows: SeriesRow[] = [];
  private filteredPosition = new Map<number, number>();
  private active = true;
  private audioToken = 0;
  private rafId: number | null = null;
  private scrollRaf: number | null = null;
  private destroyed = false;
  private filterTimer: number | null = null;
  private lastPlayingState: boolean | null = null;
  private chartDataTimer: number | null = null;
  private readonly columnFilters: Record<ColumnFilterKey, Set<string>> = {
    ecu: new Set<string>(),
    did: new Set<string>(),
    parameterKey: new Set<string>(),
    rawValue: new Set<string>(),
    hex: new Set<string>(),
    computed: new Set<string>(),
    unit: new Set<string>(),
  };
  private readonly filterOptions: Record<ColumnFilterKey, Array<[string, string]>> = {
    ecu: [],
    did: [],
    parameterKey: [],
    rawValue: [],
    hex: [],
    computed: [],
    unit: [],
  };
  private readonly filterButtons = new Map<ColumnFilterKey, HTMLButtonElement>();
  private filterPopoverKey: ColumnFilterKey | null = null;
  private readonly formulas = new Map<string, string>();
  private readonly formulaSaveTimers = new Map<string, number>();
  private readonly units = new Map<string, string>();
  private readonly unitSaveTimers = new Map<string, number>();

  private readonly statRows: HTMLElement;
  private readonly statParams: HTMLElement;
  private readonly statDuration: HTMLElement;
  private readonly statRate: HTMLElement;
  private readonly statAudio: HTMLElement;
  private readonly statFileName: HTMLElement;
  private readonly statFileSize: HTMLElement;
  private readonly statAudioName: HTMLElement;
  private readonly statAudioSize: HTMLElement;
  private readonly warningsEl: HTMLElement;
  private readonly chipsEl: HTMLElement;
  private readonly playBtn: HTMLButtonElement;
  private readonly datasetRow: HTMLElement;
  private readonly audioStatsBlock: HTMLElement;
  private readonly audioPanel: HTMLElement;
  private readonly syncPanel: HTMLElement;
  private readonly audioSyncSection: HTMLElement;
  private readonly gpsSyncSection: HTMLElement;
  private readonly playbackHintEl: HTMLElement;
  private readonly transcribeBtn: HTMLButtonElement;
  private readonly analyseBtn: HTMLButtonElement;
  private readonly interpretBtn: HTMLButtonElement;
  private readonly exportTranscriptBtn: HTMLButtonElement;
  private readonly exportInterpretationBtn: HTMLButtonElement;
  private readonly exportPdfBtn: HTMLButtonElement;
  private readonly exportFilteredBtn: HTMLButtonElement;
  private readonly exportSyncBtn: HTMLButtonElement;
  private readonly transcribeModelSelect: HTMLSelectElement;
  private readonly transcriptStatusEl: HTMLElement;
  private readonly transcriptProgressEl: HTMLElement;
  private readonly transcriptProgressBarEl: HTMLElement;
  private readonly transcriptProgressLabelEl: HTMLElement;
  private readonly transcriptSearchWrap: HTMLElement;
  private readonly transcriptSearchInput: HTMLInputElement;
  private readonly transcriptSearchCountEl: HTMLElement;
  private readonly transcriptEl: HTMLElement;
  private readonly interpretationWrap: HTMLElement;
  private readonly interpretationStatusEl: HTMLElement;
  private readonly interpretationSynthesisEl: HTMLElement;
  private readonly interpretationEl: HTMLTextAreaElement;
  private readonly transcriptToggleBtn: HTMLButtonElement;
  private readonly transcriptBody: HTMLElement;
  private readonly interpretationToggleBtn: HTMLButtonElement;
  private readonly interpretationBody: HTMLElement;
  private currentTranscript: TranscriptSegment[] = [];
  private currentInterpretation = '';
  private audioPeaks: Float32Array | null = null;
  private transcribing = false;
  private masterSec = 0;
  private timelinePlaying = false;
  private lastTickTs = 0;
  private transcriptTimeEls: HTMLElement[] = [];
  private transcriptRowEls: HTMLElement[] = [];
  private activeTranscriptIndex = -1;
  private readonly timeAudioEl: HTMLElement;
  private readonly rateSelect: HTMLSelectElement;
  private readonly volumeInput: HTMLInputElement;
  private readonly followInput: HTMLInputElement;
  private readonly offsetInput: HTMLInputElement;
  private readonly syncHintEl: HTMLElement;
  private readonly syncControls: Array<HTMLButtonElement | HTMLInputElement>;
  private readonly gpsPanel: HTMLElement;
  private readonly gpsStatsBlock: HTMLElement;
  private readonly gpsMapWrap: HTMLElement;
  private readonly gpsPositionEl: HTMLElement;
  private readonly gpsElevationEl: HTMLElement;
  private readonly gpsDistanceEl: HTMLElement;
  private readonly gpxOffsetInput: HTMLInputElement;
  private readonly gpsHintEl: HTMLElement;
  private readonly gpxControls: Array<HTMLButtonElement | HTMLInputElement>;
  private gpsMap: GpsMap | null = null;
  private gpx: { name: string; size: number; track: GpxTrack } | null = null;
  private gpxOffsetSec = 0;
  private readonly activeFiltersEl: HTMLElement;
  private readonly tableWindowLabelEl: HTMLElement;
  private readonly gpsWindowEl: HTMLElement;
  private readonly tableScroll: HTMLElement;
  private readonly tableSpacer: HTMLElement;
  private readonly tableRows: HTMLElement;
  private readonly tableHeader: HTMLElement;
  private seriesColumnWidths: number[] = [...SERIES_COLUMN_DEFAULTS];
  private seriesColumnOrder: number[] = SERIES_COLUMN_DEFAULTS.map((_, index) => index);
  private hiddenSeriesColumns = new Set<number>();
  private seriesHeaderDataCells: HTMLElement[] = [];
  private readonly columnMenu = new ColumnContextMenu();
  private dragSeriesColumn: number | null = null;
  private readonly seriesSearchInput: HTMLInputElement;
  private seriesSearchQuery = '';
  private readonly formulaHeaderEl: HTMLElement;
  private readonly formulaTooltipEl: HTMLElement;
  private readonly filterPopoverEl: HTMLElement;
  private readonly filterPopoverTitleEl: HTMLElement;
  private readonly filterPopoverSearchWrap: HTMLElement;
  private readonly filterPopoverSearchInput: HTMLInputElement;
  private readonly filterSelectAllInput: HTMLInputElement;
  private readonly filterPopoverListEl: HTMLElement;
  private readonly dialogEl: HTMLElement;
  private readonly pdfDialogEl: HTMLElement;
  private readonly dialogBodyEl: HTMLElement;
  private readonly dialogConfirmBtn: HTMLButtonElement;
  private readonly dialogCancelBtn: HTMLButtonElement;
  private readonly deleteSelectedBtn: HTMLButtonElement;
  private pendingDeleteIndexes: number[] | null = null;
  private selectionMode = false;
  private selectedForDelete = new Set<number>();
  private lastRowClickIndex: number | null = null;
  private lastRowClickTime = 0;

  constructor(container: HTMLElement, player: AudioPlayer, callbacks: SeriesViewCallbacks) {
    this.container = container;
    this.player = player;
    this.callbacks = callbacks;
    container.innerHTML = `
      <div class="dataset-row" data-dataset-row>
        <div class="dataset-block" data-action="change-data" role="button" tabindex="0" title="Cliquer pour changer le fichier CSV">
          <div class="dataset-title">Data</div>
          <div class="dataset-grid">
            <div class="stat-card"><span class="stat-label">Fichier</span><span class="stat-value stat-text" data-stat="file-name" title="">—</span></div>
            <div class="stat-card"><span class="stat-label">Taille</span><span class="stat-value" data-stat="file-size">—</span></div>
            <div class="stat-card"><span class="stat-label">Mesures</span><span class="stat-value" data-stat="rows">—</span></div>
            <div class="stat-card"><span class="stat-label">Paramètres</span><span class="stat-value" data-stat="params">—</span></div>
            <div class="stat-card"><span class="stat-label">Cadence globale</span><span class="stat-value" data-stat="rate">—</span></div>
            <div class="stat-card"><span class="stat-label">Durée</span><span class="stat-value" data-stat="duration">—</span></div>
          </div>
        </div>
        <div class="dataset-block" data-audio-block data-action="change-audio" role="button" tabindex="0" title="Cliquer pour changer le fichier audio">
          <div class="dataset-title">Audio</div>
          <div class="dataset-grid dataset-grid-audio">
            <div class="stat-card"><span class="stat-label">Fichier</span><span class="stat-value stat-text" data-stat="audio-name" title="">—</span></div>
            <div class="stat-card"><span class="stat-label">Taille</span><span class="stat-value" data-stat="audio-size">—</span></div>
            <div class="stat-card"><span class="stat-label">Durée</span><span class="stat-value" data-stat="audio">—</span></div>
          </div>
        </div>
        <div class="dataset-block hidden" data-gpx-block data-action="change-gpx" role="button" tabindex="0" title="Cliquer pour changer le fichier GPX">
          <div class="dataset-title">GPS</div>
          <div class="dataset-grid">
            <div class="stat-card"><span class="stat-label">Fichier</span><span class="stat-value stat-text" data-gps-stat="file-name" title="">—</span></div>
            <div class="stat-card"><span class="stat-label">Taille</span><span class="stat-value" data-gps-stat="file-size">—</span></div>
            <div class="stat-card"><span class="stat-label">Points</span><span class="stat-value" data-gps-stat="points">—</span></div>
            <div class="stat-card"><span class="stat-label">Distance</span><span class="stat-value" data-gps-stat="distance">—</span></div>
            <div class="stat-card"><span class="stat-label">Durée</span><span class="stat-value" data-gps-stat="duration">—</span></div>
          </div>
        </div>
      </div>
      <div class="warnings hidden" data-warnings></div>
      <section class="panel charts-panel">
        <div class="panel-head charts-head">
          <button type="button" class="panel-collapse-toggle" data-action="toggle-panel" data-panel="charts" aria-expanded="true" aria-label="Replier Graphiques" title="Replier Graphiques">
            <span class="analysis-collapse-icon" aria-hidden="true">−</span>
            <h3>Graphiques</h3>
          </button>
        </div>
        <div class="charts-body" data-panel-body="charts">
          <section class="analysis-section">
            <div class="analysis-section-head">
              <div class="analysis-section-title-group">
                <button type="button" class="analysis-collapse-toggle" data-action="toggle-main-chart" aria-expanded="true" aria-controls="main-chart-body" aria-label="Replier le graphique brut" title="Replier le graphique brut">
                  <span class="analysis-collapse-icon" aria-hidden="true">−</span>
                  <span class="analysis-section-title">Graphique brut</span>
                </button>
              </div>
              <div class="analysis-actions">
                <div class="btn-group chart-actions">
                  <button type="button" class="btn icon-btn" data-action="zoom-out" title="Dézoomer">−</button>
                  <button type="button" class="btn icon-btn" data-action="zoom-in" title="Zoomer">+</button>
                  <button type="button" class="btn small" data-action="zoom-reset" title="Vue complète (double-clic sur le graphique)">Vue complète</button>
                </div>
              </div>
            </div>
            <div class="analysis-section-body" id="main-chart-body" data-main-chart-body>
              <div class="chart-layout">
                <div class="chart-main">
                  <div class="chart-wrap" data-chart-wrap></div>
                  <div class="chart-hint">Molette : zoom synchronisé (graphiques, audio, mesures, carte) · glisser : déplacer · clic : positionner la lecture · clic droit sur une courbe : la masquer · double-clic : vue complète</div>
                </div>
                <aside class="param-sidebar">
                  <div class="param-chips" data-param-chips></div>
                </aside>
              </div>
            </div>
          </section>
          <section class="analysis-section hidden" data-unit-charts-panel>
            <div class="analysis-section-head">
              <div class="analysis-section-title-group">
                <button type="button" class="analysis-collapse-toggle" data-action="toggle-unit-charts" aria-expanded="true" aria-controls="unit-charts-grid" aria-label="Replier les graphiques par unité" title="Replier les graphiques par unité">
                  <span class="analysis-collapse-icon" data-unit-charts-toggle-icon aria-hidden="true">−</span>
                  <span class="analysis-section-title">Graphiques par unité</span>
                </button>
              </div>
            </div>
            <div class="analysis-section-body">
              <span class="unit-charts-sub">Une échelle par unité · curseur synchronisé · clic droit sur une courbe : la masquer</span>
              <div class="unit-charts-grid" id="unit-charts-grid" data-unit-charts-grid></div>
            </div>
          </section>
        </div>
      </section>
      <section class="panel audio-panel">
        <div class="panel-head audio-head">
          <button type="button" class="panel-collapse-toggle" data-action="toggle-panel" data-panel="audio" aria-expanded="true" aria-label="Replier Audio" title="Replier Audio">
            <span class="analysis-collapse-icon" aria-hidden="true">−</span>
            <h3>Audio</h3>
          </button>
        </div>
        <div class="audio-layout" data-panel-body="audio">
          <div class="audio-main">
            <div class="waveform-wrap" data-waveform-wrap></div>
          </div>
          <aside class="param-sidebar audio-sidebar">
            <div class="transport-options">
              <label class="field-inline">Volume
                <input type="range" data-volume min="0" max="1" step="0.05" value="1" />
              </label>
            </div>
            <div class="time-readouts">
              <div class="time-line"><span class="time-label">Audio</span><span class="time-value mono" data-time-audio>—</span></div>
            </div>
          </aside>
        </div>
      </section>
      <section class="panel gps-panel hidden" data-gps-panel>
        <div class="panel-head gps-head">
          <button type="button" class="panel-collapse-toggle" data-action="toggle-panel" data-panel="gps" aria-expanded="true" aria-label="Replier GPS" title="Replier GPS">
            <span class="analysis-collapse-icon" aria-hidden="true">−</span>
            <h3>GPS</h3>
          </button>
          <div class="analysis-actions">
            <button type="button" class="btn small" data-action="change-gpx" title="Importer ou remplacer le fichier GPX">Changer le GPX</button>
          </div>
        </div>
        <div class="gps-main" data-panel-body="gps">
          <div class="gps-map-wrap" data-gps-map-wrap></div>
          <div class="gps-under">
            <div class="gps-readouts">
              <span class="gps-readout"><span class="gps-readout-label">Position</span> <span class="mono" data-gps-position>—</span></span>
              <span class="gps-readout"><span class="gps-readout-label">Altitude</span> <span class="mono" data-gps-elevation>—</span></span>
              <span class="gps-readout"><span class="gps-readout-label">Distance parcourue</span> <span class="mono" data-gps-distance>—</span></span>
              <span class="gps-readout"><span class="gps-readout-label">Fenêtre</span> <span class="mono" data-gps-window>Vue complète</span></span>
            </div>
            <div class="gps-legend">
              <span><span class="gps-flag gps-flag-start"></span> Départ</span>
              <span><span class="gps-flag gps-flag-finish"></span> Arrivée</span>
              <span><span class="gps-dot"></span> Position</span>
            </div>
          </div>
        </div>
      </section>
      <section class="panel sync-panel hidden" data-sync-panel>
        <div class="panel-head sync-panel-head">
          <div class="sync-head-main">
            <button type="button" class="panel-collapse-toggle" data-action="toggle-panel" data-panel="sync" aria-expanded="true" aria-label="Replier Synchronisation" title="Replier Synchronisation">
              <span class="analysis-collapse-icon" aria-hidden="true">−</span>
              <h3>Synchronisation</h3>
            </button>
            <span class="sync-sub">Audio ↔ CSV · GPS ↔ CSV</span>
          </div>
          <div class="analysis-actions">
            <button type="button" class="btn small" data-action="export-sync" disabled title="Enregistre un fichier .sync.json contenant les calages audio et GPS">Export Synchronisation</button>
          </div>
        </div>
        <div class="sync-body" data-panel-body="sync">
          <section class="sync-section" data-audio-sync-section>
            <div class="analysis-section-head">
              <div class="analysis-section-title-group">
                <button type="button" class="analysis-collapse-toggle" data-action="toggle-audio-sync" aria-expanded="true" aria-controls="sync-audio-body" aria-label="Replier Synchro Data – Audio" title="Replier Synchro Data – Audio">
                  <span class="analysis-collapse-icon" aria-hidden="true">−</span>
                  <span class="analysis-section-title">Synchro Data – Audio</span>
                </button>
              </div>
            </div>
            <div class="analysis-section-body" id="sync-audio-body">
              <div class="sync-controls">
                <button type="button" class="btn small" data-nudge="-1000">−1 s</button>
                <button type="button" class="btn small" data-nudge="-100">−100 ms</button>
                <button type="button" class="btn small" data-nudge="-10">−10 ms</button>
                <label class="offset-field">Offset
                  <input type="text" inputmode="decimal" data-offset-input value="0" aria-label="Offset audio en millisecondes" />
                  <span>ms</span>
                </label>
                <button type="button" class="btn small" data-nudge="10">+10 ms</button>
                <button type="button" class="btn small" data-nudge="100">+100 ms</button>
                <button type="button" class="btn small" data-nudge="1000">+1 s</button>
                <button type="button" class="btn small" data-action="reset-offset" title="Remet l'offset à 0">0</button>
              </div>
              <div class="sync-hint" data-sync-hint></div>
            </div>
          </section>
          <section class="sync-section" data-gps-sync-section>
            <div class="analysis-section-head">
              <div class="analysis-section-title-group">
                <button type="button" class="analysis-collapse-toggle" data-action="toggle-gps-sync" aria-expanded="true" aria-controls="sync-gps-body" aria-label="Replier Synchro Data – GPS" title="Replier Synchro Data – GPS">
                  <span class="analysis-collapse-icon" aria-hidden="true">−</span>
                  <span class="analysis-section-title">Synchro Data – GPS</span>
                </button>
              </div>
            </div>
            <div class="analysis-section-body" id="sync-gps-body">
              <div class="sync-controls">
                <button type="button" class="btn small" data-gpx-nudge="-1000">−1 s</button>
                <button type="button" class="btn small" data-gpx-nudge="-100">−100 ms</button>
                <button type="button" class="btn small" data-gpx-nudge="-10">−10 ms</button>
                <label class="offset-field">Offset
                  <input type="text" inputmode="decimal" data-gpx-offset-input value="0" aria-label="Offset GPS en millisecondes" />
                  <span>ms</span>
                </label>
                <button type="button" class="btn small" data-gpx-nudge="10">+10 ms</button>
                <button type="button" class="btn small" data-gpx-nudge="100">+100 ms</button>
                <button type="button" class="btn small" data-gpx-nudge="1000">+1 s</button>
                <button type="button" class="btn small" data-action="reset-gpx-offset" title="Remet l'offset GPS à 0">0</button>
              </div>
              <div class="sync-hint" data-gps-hint></div>
            </div>
          </section>
        </div>
      </section>
      <section class="panel playback-panel">
        <div class="panel-head playback-head">
          <button type="button" class="panel-collapse-toggle" data-action="toggle-panel" data-panel="playback" aria-expanded="true" aria-label="Replier Lecture" title="Replier Lecture">
            <span class="analysis-collapse-icon" aria-hidden="true">−</span>
            <h3>Lecture</h3>
          </button>
        </div>
        <div class="playback-body" data-panel-body="playback">
          <div class="playback-controls">
            <div class="transport-buttons" role="group" aria-label="Commandes de lecture">
              <button type="button" class="btn icon-btn" data-action="play-restart" title="Retour au début" aria-label="Retour au début">${ICONS.replay}</button>
              <button type="button" class="btn icon-btn" data-action="play-back" title="Reculer de 5 s (Maj + ←)" aria-label="Reculer de 5 secondes">${ICONS.rewind}</button>
              <button type="button" class="play-btn" data-action="play" title="Lecture / pause (Espace)" disabled>${ICONS.play}</button>
              <button type="button" class="btn icon-btn" data-action="play-forward" title="Avancer de 5 s (Maj + →)" aria-label="Avancer de 5 secondes">${ICONS.forward}</button>
            </div>
            <div class="sync-controls">
              <label class="field-inline sync-field">Vitesse
                <select data-rate>
                  <option value="0.5">0,5×</option>
                  <option value="0.75">0,75×</option>
                  <option value="1" selected>1×</option>
                  <option value="1.25">1,25×</option>
                  <option value="1.5">1,5×</option>
                  <option value="2">2×</option>
                </select>
              </label>
              <label class="check-inline"><input type="checkbox" data-follow checked /> Suivre le tableau</label>
            </div>
          </div>
          <div class="sync-hint" data-playback-hint>Lecture sur le temps relatif des mesures. Chargez un fichier audio pour activer la synchronisation audio ↔ CSV.</div>
        </div>
      </section>
      <section class="panel analysis-panel">
        <div class="panel-head analysis-head">
          <button type="button" class="panel-collapse-toggle" data-action="toggle-panel" data-panel="analysis" aria-expanded="true" aria-label="Replier Analyse" title="Replier Analyse">
            <span class="analysis-collapse-icon" aria-hidden="true">−</span>
            <h3>Analyse</h3>
          </button>
          <div class="analysis-actions">
            <button type="button" class="btn small primary" data-action="analyse" disabled title="Lancer la transcription puis l’interprétation">Analyser</button>
            <button type="button" class="btn small" data-action="export-pdf" disabled title="Choisir le contenu et générer le rapport PDF">Rapport PDF</button>
          </div>
        </div>
        <div class="analysis-body" data-panel-body="analysis">
          <section class="analysis-section">
            <div class="analysis-section-head">
              <div class="analysis-section-title-group">
                <button type="button" class="analysis-collapse-toggle" data-action="toggle-transcript" aria-expanded="false" aria-controls="analysis-transcript-body" aria-label="Déplier la section Transcription" title="Déplier la section Transcription">
                  <span class="analysis-collapse-icon" aria-hidden="true">+</span>
                  <span class="analysis-section-title">Transcription</span>
                </button>
              </div>
              <div class="analysis-actions">
                <label class="analysis-model">Qualité
                  <select data-transcribe-model aria-label="Qualité du modèle de transcription">
                    <option value="Xenova/whisper-tiny">Rapide (tiny)</option>
                    <option value="Xenova/whisper-base" selected>Équilibré (base)</option>
                    <option value="Xenova/whisper-small">Précis (small)</option>
                  </select>
                </label>
                <button type="button" class="btn small primary" data-action="transcribe" disabled title="Transcrire le fichier audio localement avec Whisper">Transcrire</button>
                <button type="button" class="btn small" data-action="export-transcript" disabled title="Exporter le transcript à côté des fichiers CSV et audio">Export Transcription</button>
              </div>
            </div>
            <div class="analysis-section-body hidden" id="analysis-transcript-body" data-transcript-body>
              <div class="analysis-status-row">
                <div class="analysis-status" data-transcript-status>Chargez un fichier audio pour lancer la transcription.</div>
                <div class="transcript-progress hidden" data-transcript-progress role="progressbar" aria-label="Progression de la transcription" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">
                  <div class="transcript-progress-track"><div class="transcript-progress-bar" data-transcript-progress-bar></div></div>
                  <span class="transcript-progress-label mono" data-transcript-progress-label>0 %</span>
                </div>
              </div>
              <div class="transcript-search-wrap hidden" data-transcript-search-wrap>
                <input type="search" class="transcript-search" data-transcript-search placeholder="Rechercher dans le transcript…" aria-label="Rechercher dans le transcript" />
                <span class="transcript-search-count" data-transcript-search-count></span>
              </div>
              <div class="transcript hidden" data-transcript aria-label="Transcript par séquence"></div>
            </div>
          </section>
          <section class="analysis-section">
            <div class="analysis-section-head">
              <div class="analysis-section-title-group">
                <button type="button" class="analysis-collapse-toggle" data-action="toggle-interpretation" aria-expanded="false" aria-controls="analysis-interpretation-body" aria-label="Déplier la section Interprétation" title="Déplier la section Interprétation">
                  <span class="analysis-collapse-icon" aria-hidden="true">+</span>
                  <span class="analysis-section-title">Interprétation</span>
                </button>
              </div>
              <div class="analysis-actions">
                <button type="button" class="btn small primary" data-action="interpret" disabled title="Interpréter le test à partir des données et du transcript">Interpréter</button>
                <button type="button" class="btn small" data-action="export-interpretation" disabled title="Exporter le rapport d’interprétation">Export Interprétation</button>
              </div>
            </div>
            <div class="analysis-section-body hidden" id="analysis-interpretation-body" data-interpretation-body>
              <div class="analysis-status hidden" data-interpretation-status></div>
              <div class="interpretation-wrap hidden" data-interpretation-wrap>
                <div class="interpretation-hint">Cliquez sur une ligne horodatée du rapport ou sur une carte ci-dessous pour positionner la lecture et la carte GPS.</div>
                <div class="interpretation-synthesis hidden" data-interpretation-synthesis></div>
                <textarea class="interpretation-report" data-interpretation rows="4" spellcheck="false" aria-label="Interprétation éditable" title="Cliquez sur une ligne horodatée pour positionner la lecture et la carte GPS"></textarea>
              </div>
            </div>
          </section>
        </div>
      </section>
      <section class="panel table-panel">
        <div class="panel-head table-head">
          <div class="table-head-title">
            <button type="button" class="panel-collapse-toggle" data-action="toggle-panel" data-panel="measures" aria-expanded="true" aria-label="Replier Mesures" title="Replier Mesures">
              <span class="analysis-collapse-icon" aria-hidden="true">−</span>
              <h3>Mesures</h3>
            </button>
            <span class="filter-scope-note" title="Les filtres de ce tableau s’appliquent aussi aux courbes des graphiques (principal et par unité)">Les filtres s’appliquent aussi aux courbes des graphiques</span>
            <div class="table-zoom-controls" role="group" aria-label="Zoom temporel synchronisé">
              <button type="button" class="btn icon-btn" data-action="zoom-out" title="Dézoomer (mesures, graphiques, audio, carte)" aria-label="Dézoomer">−</button>
              <button type="button" class="btn icon-btn" data-action="zoom-in" title="Zoomer (mesures, graphiques, audio, carte)" aria-label="Zoomer">+</button>
              <button type="button" class="btn small" data-action="zoom-reset" title="Vue complète synchronisée (mesures, graphiques, audio, carte)">Vue complète</button>
              <span class="table-window-label mono" data-table-window-label>Vue complète</span>
            </div>
          </div>
          <div class="table-head-right">
            <div class="measure-search">
              <input type="search" data-series-search placeholder="Rechercher dans les lignes…" aria-label="Rechercher dans les lignes" />
            </div>
            <button type="button" class="btn small hidden" data-action="cancel-selection" title="Quitter le mode sélection">Annuler</button>
            <button type="button" class="btn small danger hidden" data-action="delete-selected" title="Supprimer les mesures sélectionnées de l’affichage">Supprimer</button>
            <button type="button" class="btn small" data-action="export-filtered" disabled title="Exporter uniquement les mesures affichées après filtres">Export Mesures (filtrées)</button>
            <button type="button" class="btn small" data-action="export-csv" title="Exporter toutes les lignes et colonnes en CSV">Export Mesures</button>
          </div>
        </div>
        <div class="measure-body" data-panel-body="measures">
        <div class="active-filters hidden" data-active-filters></div>
        <div class="table-scroll" data-table-scroll>
          <div class="table-row table-header-row" data-table-header>
            <div class="select-cell"><input type="checkbox" class="select-all-input" title="Tout sélectionner" aria-label="Tout sélectionner les lignes affichées" /></div>
            <div>Temps relatif</div><div>Horodatage</div>
            <div><span class="table-header-label">ECU <span class="label-lower">(0x)</span></span><button type="button" class="header-filter-btn" data-filter-button="ecu" title="Filtrer par ECU (0x)" aria-label="Filtrer par ECU (0x)">▾</button></div>
            <div>Nom ECU</div>
            <div><span class="table-header-label">DID <span class="label-lower">(0x)</span></span><button type="button" class="header-filter-btn" data-filter-button="did" title="Filtrer par DID (0x)" aria-label="Filtrer par DID (0x)">▾</button></div>
            <div><span class="table-header-label">Nom DID</span><button type="button" class="header-filter-btn" data-filter-button="parameterKey" title="Filtrer par nom DID" aria-label="Filtrer par nom DID">▾</button></div>
            <div><span class="table-header-label">Data brute <span class="label-lower">(0x)</span></span><button type="button" class="header-filter-btn" data-filter-button="hex" title="Filtrer par data brute (0x)" aria-label="Filtrer par data brute (0x)">▾</button></div>
            <div><span class="table-header-label">Data brute <span class="label-lower">(0d)</span></span><button type="button" class="header-filter-btn" data-filter-button="rawValue" title="Filtrer par data brute (0d)" aria-label="Filtrer par data brute (0d)">▾</button></div>
            <div class="formula-header" data-formula-help>Formule</div>
            <div><span class="table-header-label">Data calculé</span><button type="button" class="header-filter-btn" data-filter-button="computed" title="Filtrer par data calculé" aria-label="Filtrer par data calculé">▾</button></div>
            <div><span class="table-header-label">Unité</span><button type="button" class="header-filter-btn" data-filter-button="unit" title="Filtrer par unité" aria-label="Filtrer par unité">▾</button></div>
          </div>
          <div class="table-spacer" data-table-spacer>
            <div class="table-rows" data-table-rows></div>
          </div>
        </div>
        </div>
      </section>
      <div class="formula-tooltip hidden" data-formula-tooltip></div>
      <datalist id="formula-presets">
        <option value="raw * 1"></option>
        <option value="raw * 0.01"></option>
        <option value="raw * 0.1"></option>
        <option value="raw / 10"></option>
        <option value="raw / 100"></option>
        <option value="raw / 1000"></option>
        <option value="raw / 2.55"></option>
        <option value="raw / 255 * 100"></option>
        <option value="raw * 100 / 255"></option>
        <option value="(raw - 40)"></option>
        <option value="(raw - 300) * 0.01"></option>
        <option value="raw / 10 - 40"></option>
        <option value="(hex >> 8) & 0xFF"></option>
      </datalist>
      <div class="filter-popover hidden" data-filter-popover>
        <div class="filter-popover-head">
          <span class="filter-popover-title" data-popover-title></span>
          <button type="button" class="btn small icon-btn" data-popover-close title="Fermer" aria-label="Fermer">${ICONS.close}</button>
        </div>
        <div class="filter-popover-search" data-popover-search-wrap><input type="search" data-popover-search placeholder="Rechercher une valeur…" /></div>
        <label class="filter-option filter-select-all"><input type="checkbox" data-filter-select-all /><span>Tout sélectionner</span></label>
        <div class="filter-popover-list" data-popover-list></div>
        <div class="filter-popover-foot">
          <button type="button" class="btn small" data-popover-clear>Effacer</button>
          <span class="filter-popover-spacer"></span>
          <button type="button" class="btn small" data-popover-cancel>Annuler</button>
          <button type="button" class="btn small primary" data-popover-ok>OK</button>
        </div>
      </div>
      <div class="modal-overlay hidden" data-delete-dialog>
        <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="delete-dialog-title">
          <div class="modal-head">
            <h3 id="delete-dialog-title">Supprimer la ligne</h3>
            <button type="button" class="btn icon-btn" data-dialog-close title="Fermer" aria-label="Fermer">${ICONS.close}</button>
          </div>
          <div class="modal-body" data-dialog-body></div>
          <div class="modal-actions">
            <button type="button" class="btn" data-dialog-cancel>Annuler</button>
            <button type="button" class="btn danger" data-dialog-confirm>Supprimer la ligne</button>
          </div>
        </div>
      </div>
      <div class="modal-overlay hidden" data-pdf-dialog>
        <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="pdf-dialog-title">
          <div class="modal-head">
            <h3 id="pdf-dialog-title">Contenu du rapport PDF</h3>
            <button type="button" class="btn icon-btn" data-pdf-dialog-close title="Fermer" aria-label="Fermer">${ICONS.close}</button>
          </div>
          <div class="modal-body">
            <div class="pdf-options">
              <label class="pdf-option">
                <input type="checkbox" data-pdf-option="charts" checked />
                <span><strong>Graphiques</strong><small data-pdf-hint="Graphique principal, graphiques par unité et onde audio">Graphique principal, graphiques par unité et onde audio</small></span>
              </label>
              <label class="pdf-option">
                <input type="checkbox" data-pdf-option="gps" checked />
                <span><strong>GPS</strong><small data-pdf-hint="Trajet, drapeaux départ/arrivée, distance et durée">Trajet, drapeaux départ/arrivée, distance et durée</small></span>
              </label>
              <label class="pdf-option">
                <input type="checkbox" data-pdf-option="transcript" checked />
                <span><strong>Transcription</strong><small data-pdf-hint="Texte du transcript synchronisé">Texte du transcript synchronisé</small></span>
              </label>
              <label class="pdf-option">
                <input type="checkbox" data-pdf-option="interpretation" checked />
                <span><strong>Interprétation</strong><small data-pdf-hint="Rapport d’interprétation rédigé">Rapport d’interprétation rédigé</small></span>
              </label>
              <label class="pdf-option">
                <input type="checkbox" data-pdf-option="measures" checked />
                <span><strong>Mesures</strong><small data-pdf-hint="Synthèse des données, valeurs moyennes et chronologie des changements">Synthèse des données, valeurs moyennes et chronologie des changements</small></span>
              </label>
            </div>
            <div class="dialog-note" data-pdf-options-note></div>
          </div>
          <div class="modal-actions">
            <button type="button" class="btn" data-pdf-dialog-cancel>Annuler</button>
            <button type="button" class="btn primary" data-pdf-dialog-confirm>Générer le PDF</button>
          </div>
        </div>
      </div>
    `;

    this.statRows = query(container, '[data-stat="rows"]');
    this.statParams = query(container, '[data-stat="params"]');
    this.statDuration = query(container, '[data-stat="duration"]');
    this.statRate = query(container, '[data-stat="rate"]');
    this.statAudio = query(container, '[data-stat="audio"]');
    this.statFileName = query(container, '[data-stat="file-name"]');
    this.statFileSize = query(container, '[data-stat="file-size"]');
    this.statAudioName = query(container, '[data-stat="audio-name"]');
    this.statAudioSize = query(container, '[data-stat="audio-size"]');
    this.warningsEl = query(container, '[data-warnings]');
    this.chipsEl = query(container, '[data-param-chips]');
    this.playBtn = query(container, '[data-action="play"]');
    this.datasetRow = query(container, '[data-dataset-row]');
    this.audioStatsBlock = query(container, '[data-audio-block]');
    this.audioPanel = query(container, '.audio-panel');
    this.syncPanel = query(container, '[data-sync-panel]');
    this.playbackHintEl = query(container, '[data-playback-hint]');
    this.transcribeBtn = query(container, '[data-action="transcribe"]');
    this.analyseBtn = query(container, '[data-action="analyse"]');
    this.interpretBtn = query(container, '[data-action="interpret"]');
    this.exportTranscriptBtn = query(container, '[data-action="export-transcript"]');
    this.exportInterpretationBtn = query(container, '[data-action="export-interpretation"]');
    this.exportPdfBtn = query(container, '[data-action="export-pdf"]');
    this.exportFilteredBtn = query(container, '[data-action="export-filtered"]');
    this.exportSyncBtn = query(container, '[data-action="export-sync"]');
    this.transcribeModelSelect = query(container, '[data-transcribe-model]');
    this.transcriptStatusEl = query(container, '[data-transcript-status]');
    this.transcriptProgressEl = query(container, '[data-transcript-progress]');
    this.transcriptProgressBarEl = query(container, '[data-transcript-progress-bar]');
    this.transcriptProgressLabelEl = query(container, '[data-transcript-progress-label]');
    this.transcriptSearchWrap = query(container, '[data-transcript-search-wrap]');
    this.transcriptSearchInput = query<HTMLInputElement>(container, '[data-transcript-search]');
    this.transcriptSearchCountEl = query(container, '[data-transcript-search-count]');
    this.transcriptEl = query(container, '[data-transcript]');
    this.interpretationWrap = query(container, '[data-interpretation-wrap]');
    this.interpretationStatusEl = query(container, '[data-interpretation-status]');
    this.interpretationSynthesisEl = query(
      container,
      '[data-interpretation-synthesis]',
    );
    this.interpretationEl = query<HTMLTextAreaElement>(container, '[data-interpretation]');
    this.interpretationSynthesisEl.addEventListener('click', (event) => {
      const target = event.target as HTMLElement;
      const row = target.closest<HTMLElement>('[data-interpretation-time]');
      if (!row) return;
      const timeSec = Number(row.dataset.interpretationTime);
      if (Number.isFinite(timeSec)) this.seekToMaster(timeSec);
    });
    this.interpretationEl.addEventListener('click', (event) => {
      this.seekFromInterpretationClick(event);
    });
    this.transcriptToggleBtn = query(container, '[data-action="toggle-transcript"]');
    this.transcriptBody = query(container, '[data-transcript-body]');
    this.interpretationToggleBtn = query(container, '[data-action="toggle-interpretation"]');
    this.interpretationBody = query(container, '[data-interpretation-body]');
    this.interpretationEl.addEventListener('input', () => {
      this.currentInterpretation = this.interpretationEl.value;
      this.resizeInterpretation();
    });
    this.transcribeModelSelect.value = loadStoredTranscribeModel();
    this.timeAudioEl = query(container, '[data-time-audio]');
    this.rateSelect = query(container, '[data-rate]');
    this.volumeInput = query(container, '[data-volume]');
    this.followInput = query(container, '[data-follow]');
    this.offsetInput = query(container, '[data-offset-input]');
    this.syncHintEl = query(container, '[data-sync-hint]');
    this.activeFiltersEl = query(container, '[data-active-filters]');
    this.tableWindowLabelEl = query(container, '[data-table-window-label]');
    this.tableScroll = query(container, '[data-table-scroll]');
    this.tableSpacer = query(container, '[data-table-spacer]');
    this.tableRows = query(container, '[data-table-rows]');
    this.tableHeader = query(container, '[data-table-header]');
    this.seriesSearchInput = query<HTMLInputElement>(container, '[data-series-search]');
    for (const button of container.querySelectorAll<HTMLButtonElement>('[data-filter-button]')) {
      const key = button.dataset.filterButton as ColumnFilterKey | undefined;
      if (key) this.filterButtons.set(key, button);
    }
    this.formulaHeaderEl = query(container, '[data-formula-help]');
    this.formulaTooltipEl = query(container, '[data-formula-tooltip]');
    this.filterPopoverEl = query(container, '[data-filter-popover]');
    this.filterPopoverTitleEl = query(container, '[data-popover-title]');
    this.filterPopoverSearchWrap = query(container, '[data-popover-search-wrap]');
    this.filterPopoverSearchInput = query(container, '[data-popover-search]');
    this.filterSelectAllInput = query(container, '[data-filter-select-all]');
    this.filterPopoverListEl = query(container, '[data-popover-list]');
    this.dialogEl = query(container, '[data-delete-dialog]');
    this.pdfDialogEl = query(container, '[data-pdf-dialog]');
    this.dialogBodyEl = query(container, '[data-dialog-body]');
    this.dialogConfirmBtn = query(container, '[data-dialog-confirm]');
    this.dialogCancelBtn = query(container, '[data-dialog-cancel]');
    this.deleteSelectedBtn = query(container, '[data-action="delete-selected"]');
    this.unitChartsPanel = query<HTMLElement>(container, '[data-unit-charts-panel]');
    this.unitChartsGrid = query<HTMLElement>(container, '[data-unit-charts-grid]');
    this.unitChartsToggleBtn = query<HTMLButtonElement>(
      container,
      '[data-action="toggle-unit-charts"]',
    );
    this.unitChartsToggleIcon = query<HTMLElement>(container, '[data-unit-charts-toggle-icon]');
    this.mainChartToggleBtn = query<HTMLButtonElement>(
      container,
      '[data-action="toggle-main-chart"]',
    );
    this.mainChartBody = query<HTMLElement>(container, '[data-main-chart-body]');

    this.syncControls = [
      ...container.querySelectorAll<HTMLButtonElement>('[data-nudge]'),
      query<HTMLInputElement>(container, '[data-offset-input]'),
      query<HTMLButtonElement>(container, '[data-action="reset-offset"]'),
    ];
    this.audioSyncSection = query<HTMLElement>(container, '[data-audio-sync-section]');
    this.gpsSyncSection = query<HTMLElement>(container, '[data-gps-sync-section]');
    this.gpsPanel = query<HTMLElement>(container, '[data-gps-panel]');
    this.gpsStatsBlock = query<HTMLElement>(container, '[data-gpx-block]');
    this.gpsMapWrap = query<HTMLElement>(container, '[data-gps-map-wrap]');
    this.gpsPositionEl = query<HTMLElement>(container, '[data-gps-position]');
    this.gpsElevationEl = query<HTMLElement>(container, '[data-gps-elevation]');
    this.gpsDistanceEl = query<HTMLElement>(container, '[data-gps-distance]');
    this.gpsWindowEl = query<HTMLElement>(container, '[data-gps-window]');
    this.gpxOffsetInput = query<HTMLInputElement>(container, '[data-gpx-offset-input]');
    this.gpsHintEl = query<HTMLElement>(container, '[data-gps-hint]');
    this.gpxControls = [
      ...container.querySelectorAll<HTMLButtonElement>('[data-gpx-nudge]'),
      this.gpxOffsetInput,
      query<HTMLButtonElement>(container, '[data-action="reset-gpx-offset"]'),
    ];

    this.chart = new TimeSeriesChart(query(container, '[data-chart-wrap]'), {
      onSeek: (rel) => this.handleChartSeek(rel),
      onViewportChange: (viewport) => this.setViewport(viewport),
      onResetViewport: () => this.resetViewport(),
      onHover: (rel, source) => this.syncOtherChartsHover(rel, source),
      onCurveRightClick: (key, kind) => {
        if (kind === 'raw') this.deselectRawCurve(key);
      },
    });
    this.waveform = new WaveformView(query(container, '[data-waveform-wrap]'), {
      onSeek: (audioSec) => {
        if (!this.player.track) return;
        this.seekToMaster(audioSec - this.offsetSec);
      },
      onViewportChange: (viewport) => this.setViewport(viewport),
      onResetViewport: () => this.resetViewport(),
    });

    this.unsubscribePlayer = this.player.on(() => this.handlePlayerEvent());
    this.bindEvents();
    this.initSeriesColumnResizing();
    this.initSeriesColumnManagement();
    this.updateGpsHeader();
    this.updateAudioHeader();
    this.updateSyncUi();
    this.updateTimeLabels();
    this.applyMainChartCollapsedUi();
    this.setAnalysisSectionCollapsed('transcript', true);
    this.setAnalysisSectionCollapsed('interpretation', true);
    for (const panel of this.collapsedPanels) this.setPanelCollapsed(panel, true, false);
  }

  private initSeriesColumnManagement(): void {
    this.seriesHeaderDataCells = [...this.tableHeader.children].filter(
      (element): element is HTMLElement =>
        element instanceof HTMLElement && !element.classList.contains('select-cell'),
    );
    this.seriesHeaderDataCells.forEach((cell, index) => {
      cell.dataset.seriesColIndex = String(index);
      cell.draggable = true;
      cell.classList.add('draggable-col');
      cell.title = 'Glisser pour déplacer · clic droit pour masquer';
    });
    this.tableHeader.addEventListener('contextmenu', (event) => {
      const cell = (event.target as HTMLElement).closest<HTMLElement>('[data-series-col-index]');
      if (!cell || !this.tableHeader.contains(cell)) return;
      event.preventDefault();
      const index = Number(cell.dataset.seriesColIndex);
      if (!Number.isInteger(index)) return;
      this.columnMenu.open(event.clientX, event.clientY, {
        canHide: this.visibleSeriesColumnCount() > 1,
        hasHidden: this.hiddenSeriesColumns.size > 0,
        onHide: () => {
          this.hiddenSeriesColumns.add(index);
          this.applySeriesColumnManagement();
        },
        onShowAll: () => {
          this.hiddenSeriesColumns.clear();
          this.applySeriesColumnManagement();
        },
      });
    });
    this.tableHeader.addEventListener('dragstart', (event) => {
      if (
        (event.target as HTMLElement).closest('.header-filter-btn, .col-resize-handle')
      ) {
        event.preventDefault();
        return;
      }
      const cell = (event.target as HTMLElement).closest<HTMLElement>('[data-series-col-index]');
      if (!cell || !this.tableHeader.contains(cell)) return;
      const index = Number(cell.dataset.seriesColIndex);
      if (!Number.isInteger(index)) return;
      this.dragSeriesColumn = index;
      cell.classList.add('dragging');
      event.dataTransfer?.setData('text/plain', String(index));
      if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
    });
    this.tableHeader.addEventListener('dragend', (event) => {
      (event.target as HTMLElement)
        .closest<HTMLElement>('[data-series-col-index]')
        ?.classList.remove('dragging');
      this.tableHeader
        .querySelectorAll('.drag-over')
        .forEach((el) => el.classList.remove('drag-over'));
      this.dragSeriesColumn = null;
    });
    this.tableHeader.addEventListener('dragover', (event) => {
      const cell = (event.target as HTMLElement).closest<HTMLElement>('[data-series-col-index]');
      if (!cell || this.dragSeriesColumn == null) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
      this.tableHeader
        .querySelectorAll('.drag-over')
        .forEach((el) => el.classList.remove('drag-over'));
      cell.classList.add('drag-over');
    });
    this.tableHeader.addEventListener('drop', (event) => {
      const cell = (event.target as HTMLElement).closest<HTMLElement>('[data-series-col-index]');
      const dragged = this.dragSeriesColumn;
      this.dragSeriesColumn = null;
      if (!cell || dragged == null) return;
      event.preventDefault();
      const target = Number(cell.dataset.seriesColIndex);
      if (!Number.isInteger(target) || target === dragged) return;
      const from = this.seriesColumnOrder.indexOf(dragged);
      const to = this.seriesColumnOrder.indexOf(target);
      if (from < 0 || to < 0) return;
      this.seriesColumnOrder.splice(from, 1);
      this.seriesColumnOrder.splice(to, 0, dragged);
      this.applySeriesColumnManagement();
    });
  }

  private visibleSeriesColumnCount(): number {
    return this.seriesColumnOrder.length - this.hiddenSeriesColumns.size;
  }

  private applySeriesColumnManagement(renderRows = true): void {
    const selectCell = this.tableHeader.querySelector<HTMLElement>('.select-cell');
    const ordered: HTMLElement[] = [];
    if (selectCell) ordered.push(selectCell);
    for (const index of this.seriesColumnOrder) {
      const cell = this.seriesHeaderDataCells[index];
      if (cell) ordered.push(cell);
    }
    this.tableHeader.replaceChildren(...ordered);
    this.seriesHeaderDataCells.forEach((cell, index) => {
      cell.classList.toggle('column-hidden', this.hiddenSeriesColumns.has(index));
    });
    this.applySeriesColumnWidths();
    if (renderRows) this.renderVirtualRows();
  }

  private initSeriesColumnResizing(): void {
    this.seriesColumnWidths = loadColumnWidths(SERIES_COLUMNS_KEY, SERIES_COLUMN_DEFAULTS);
    const cells = [...this.tableHeader.children].filter(
      (element): element is HTMLElement =>
        element instanceof HTMLElement && !element.classList.contains('select-cell'),
    );
    cells.forEach((cell, index) => {
      cell.classList.add('resizable-col');
      const handle = document.createElement('span');
      handle.className = 'col-resize-handle';
      handle.title = 'Glisser pour ajuster · double-clic pour réinitialiser';
      attachResizeHandle(handle, {
        onStart: () => this.seriesColumnWidths[index] ?? SERIES_COLUMN_DEFAULTS[index],
        onMove: (width) => {
          this.seriesColumnWidths[index] = width;
          this.applySeriesColumnWidths();
        },
        onEnd: () => saveColumnWidths(SERIES_COLUMNS_KEY, this.seriesColumnWidths),
        onReset: () => {
          this.seriesColumnWidths[index] = SERIES_COLUMN_DEFAULTS[index];
          this.applySeriesColumnWidths();
          saveColumnWidths(SERIES_COLUMNS_KEY, this.seriesColumnWidths);
        },
      });
      cell.appendChild(handle);
    });
    this.applySeriesColumnWidths();
  }

  private applySeriesColumnWidths(): void {
    const visibleDataWidths = this.seriesColumnOrder
      .filter((index) => !this.hiddenSeriesColumns.has(index))
      .map((index) => this.seriesColumnWidths[index] ?? SERIES_COLUMN_DEFAULTS[index]);
    const widths = this.selectionMode
      ? [SELECT_COLUMN_WIDTH, ...visibleDataWidths]
      : visibleDataWidths;
    const columns = widths.map((width) => `${width}px`).join(' ');
    const total = widths.reduce((sum, width) => sum + width, 0) + Math.max(0, widths.length - 1) * 6 + 20;
    this.tableScroll.classList.toggle('selection-mode', this.selectionMode);
    this.tableScroll.style.setProperty('--series-columns', columns);
    this.tableScroll.style.setProperty('--series-table-width', `${total}px`);
  }

  private bindEvents(): void {
    this.chipsEl.addEventListener('change', (event) => {
      const target = event.target as HTMLInputElement;
      if (!target.matches('input[type="checkbox"]') || !this.series) return;
      if (target.classList.contains('chip-raw-all')) {
        this.setAllRawCurves(target.checked);
        return;
      }
      if (target.classList.contains('chip-calc-all')) {
        this.setAllCalcCurves(target.checked);
        return;
      }
      const key = target.dataset.key ?? '';
      if (!key) return;
      if (target.classList.contains('chip-calc-toggle')) {
        if (target.checked) this.calcKeys.add(key);
        else this.calcKeys.delete(key);
        this.persistCurveSelection(key);
        this.refreshChipStates();
        this.applyChartData();
        return;
      }
      if (target.classList.contains('chip-raw-toggle')) {
        if (target.checked) this.rawKeys.add(key);
        else this.rawKeys.delete(key);
      }
      this.persistCurveSelection(key);
      this.refreshChipStates();
      this.refreshChartVisibility();
    });
    this.unitChartsGrid.addEventListener('change', (event) => {
      const target = event.target as HTMLElement;
      const card = target.closest<HTMLElement>('.unit-chart-card');
      const groupId = card?.dataset.unitGroup;
      const entry = groupId ? this.unitCharts.get(groupId) : undefined;
      if (!entry) return;
      const allInput = target.closest<HTMLInputElement>('[data-unit-curve-all]');
      if (allInput) {
        if (allInput.checked) {
          for (const key of entry.group.parameterKeys) entry.selectedKeys.add(key);
        } else {
          entry.selectedKeys.clear();
        }
        for (const box of entry.curvesEl.querySelectorAll<HTMLInputElement>(
          '[data-unit-curve-key]',
        )) {
          box.checked = entry.selectedKeys.has(box.dataset.unitCurveKey ?? '');
        }
        this.applyUnitChartSelection(entry);
        return;
      }
      const input = target.closest<HTMLInputElement>('[data-unit-curve-key]');
      if (!input) return;
      const key = input.dataset.unitCurveKey;
      if (!key) return;
      if (input.checked) entry.selectedKeys.add(key);
      else entry.selectedKeys.delete(key);
      this.applyUnitChartSelection(entry);
    });
    this.unitChartsGrid.addEventListener('click', (event) => {
      const button = (event.target as HTMLElement).closest<HTMLElement>(
        '[data-unit-collapse]',
      );
      if (!button) return;
      const card = button.closest<HTMLElement>('.unit-chart-card');
      const groupId = card?.dataset.unitGroup;
      const entry = groupId ? this.unitCharts.get(groupId) : undefined;
      if (!entry) return;
      this.toggleUnitChartEntry(entry);
    });
    this.unitChartsGrid.addEventListener('contextmenu', (event) => {
      const label = (event.target as HTMLElement).closest<HTMLElement>('.unit-chart-curve');
      if (!label || label.classList.contains('unit-chart-curve-all')) return;
      const key = label.querySelector<HTMLInputElement>('[data-unit-curve-key]')?.dataset
        .unitCurveKey;
      const card = label.closest<HTMLElement>('.unit-chart-card');
      const groupId = card?.dataset.unitGroup;
      const entry = groupId ? this.unitCharts.get(groupId) : undefined;
      if (!entry || !key) return;
      event.preventDefault();
      this.deselectUnitChartCurve(entry, key);
    });
    this.chipsEl.addEventListener('click', (event) => {
      const target = event.target as HTMLElement;
      if (target.closest('label, input, th')) return;
      const row = target.closest<HTMLElement>('.param-row');
      if (!row) return;
      const rawToggle = row.querySelector<HTMLInputElement>('.chip-raw-toggle');
      if (!rawToggle) return;
      rawToggle.checked = !rawToggle.checked;
      rawToggle.dispatchEvent(new Event('change', { bubbles: true }));
    });

    this.container.addEventListener('click', (event) => {
      const target = (event.target as HTMLElement).closest<HTMLElement>(
        '[data-action], [data-nudge], [data-gpx-nudge]',
      );
      if (!target) return;
      if (target.dataset.gpxNudge) {
        const ms = Number(target.dataset.gpxNudge);
        if (Number.isFinite(ms)) this.setGpxOffset(this.gpxOffsetSec + ms / 1000);
        return;
      }
      if (target.dataset.nudge) {
        const ms = Number(target.dataset.nudge);
        if (Number.isFinite(ms) && this.player.track) {
          this.setOffset(this.offsetSec + ms / 1000);
        }
        return;
      }
      switch (target.dataset.action) {
        case 'zoom-in':
          this.zoomBy(0.7);
          break;
        case 'zoom-out':
          this.zoomBy(1.4);
          break;
        case 'zoom-reset':
          this.resetViewport();
          break;
        case 'toggle-unit-charts':
          this.toggleUnitCharts();
          break;
        case 'toggle-main-chart':
          this.toggleMainChart();
          break;
        case 'toggle-panel': {
          const panel = target.dataset.panel as PanelKey | undefined;
          if (panel && panel in PANEL_LABELS) this.togglePanel(panel);
          break;
        }
        case 'play':
          this.togglePlayback();
          break;
        case 'play-restart':
          this.restartPlayback();
          break;
        case 'play-back':
          this.seekToMaster(this.masterSec - 5);
          break;
        case 'play-forward':
          this.seekToMaster(this.masterSec + 5);
          break;
        case 'change-data':
          this.callbacks.onRequestData();
          break;
        case 'change-audio':
          this.callbacks.onRequestAudio();
          break;
        case 'change-gpx':
          this.callbacks.onRequestGpx();
          break;
        case 'reset-offset':
          if (this.player.track) this.setOffset(0);
          break;
        case 'reset-gpx-offset':
          this.setGpxOffset(0);
          break;
        case 'export-sync':
          void this.exportSyncSidecar();
          break;
        case 'export-csv':
          void this.exportCsv();
          break;
        case 'export-filtered':
          void this.exportCsvFiltered();
          break;
        case 'clear-all-filters':
          this.clearAllFilters();
          break;
        case 'delete-selected':
          this.openDeleteSelectionDialog();
          break;
        case 'cancel-selection':
          this.exitSelectionMode();
          break;
        case 'analyse':
          void this.runAnalysis();
          break;
        case 'transcribe':
          this.setAnalysisSectionCollapsed('transcript', false);
          void this.transcribeAudio();
          break;
        case 'interpret':
          this.setAnalysisSectionCollapsed('interpretation', false);
          this.interpretTest();
          break;
        case 'toggle-transcript':
          this.toggleAnalysisSection('transcript');
          break;
        case 'toggle-interpretation':
          this.toggleAnalysisSection('interpretation');
          break;
        case 'toggle-audio-sync':
          this.toggleSyncSection('audio');
          break;
        case 'toggle-gps-sync':
          this.toggleSyncSection('gps');
          break;
        case 'export-transcript':
          void this.exportTranscript();
          break;
        case 'export-interpretation':
          void this.exportInterpretation();
          break;
        case 'export-pdf':
          this.openPdfDialog();
          break;
        default:
          break;
      }
    });

    this.container.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      const target = (event.target as HTMLElement).closest<HTMLElement>(
        '.dataset-block[data-action]',
      );
      if (!target) return;
      event.preventDefault();
      target.click();
    });

    this.transcribeModelSelect.addEventListener('change', () => {
      saveStoredTranscribeModel(this.transcribeModelSelect.value);
    });
    onTranscribeModelChange((model) => {
      if (this.transcribeModelSelect.value !== model) this.transcribeModelSelect.value = model;
    });
    this.transcriptSearchInput.addEventListener('input', () => this.filterTranscriptSearch());
    this.transcriptEl.addEventListener('click', (event) => {
      const target = event.target as HTMLElement;
      if (target.closest('.transcript-delete')) {
        const deleteRow = target.closest<HTMLElement>('.transcript-segment');
        if (deleteRow) this.deleteTranscriptSegment(deleteRow);
        return;
      }
      if (target.closest('textarea')) return;
      const row = target.closest<HTMLElement>('.transcript-segment');
      if (!row) return;
      const index = Number(row.dataset.segmentIndex);
      if (Number.isFinite(index)) this.seekTranscriptSegment(index);
    });

    this.rateSelect.addEventListener('change', () => {
      this.player.setRate(Number(this.rateSelect.value));
    });
    this.volumeInput.addEventListener('input', () => {
      this.player.setVolume(Number(this.volumeInput.value));
    });
    this.followInput.addEventListener('change', () => {
      if (this.followInput.checked && this.currentRowIndex != null) {
        const pos = this.filteredPosition.get(this.currentRowIndex);
        if (pos != null) this.scrollToRowPosition(pos);
      }
    });
    this.offsetInput.addEventListener('change', () => this.commitOffsetInput());
    this.offsetInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        this.offsetInput.blur();
      } else if (event.key === 'Escape') {
        this.updateSyncUi();
        this.offsetInput.blur();
      }
    });
    this.gpxOffsetInput.addEventListener('change', () => this.commitGpxOffsetInput());
    this.gpxOffsetInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        this.gpxOffsetInput.blur();
      } else if (event.key === 'Escape') {
        this.gpxOffsetInput.value = String(Math.round(this.gpxOffsetSec * 1000));
        this.gpxOffsetInput.blur();
      }
    });

    this.seriesSearchInput.addEventListener('input', () => {
      this.seriesSearchQuery = this.seriesSearchInput.value.trim().toLowerCase();
      this.updateFilters();
    });
    this.tableHeader.addEventListener('click', (event) => {
      const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-filter-button]');
      if (!button || button.disabled) return;
      const key = button.dataset.filterButton as ColumnFilterKey | undefined;
      if (!key) return;
      if (this.filterPopoverKey === key) this.closeFilterPopover();
      else this.openFilterPopover(key, button);
    });
    this.tableHeader.addEventListener('change', (event) => {
      const target = event.target as HTMLInputElement;
      if (!target.classList.contains('select-all-input')) return;
      for (const row of this.visibleTableRows) {
        if (target.checked) this.selectedForDelete.add(row.index);
        else this.selectedForDelete.delete(row.index);
      }
      this.renderVirtualRows();
      this.updateSelectionUi();
    });
    this.filterPopoverEl.addEventListener('click', (event) => {
      const target = event.target as HTMLElement;
      if (target.closest('[data-popover-close], [data-popover-cancel]')) {
        this.closeFilterPopover();
        return;
      }
      if (target.closest('[data-popover-clear]')) {
        const key = this.filterPopoverKey;
        if (!key) return;
        this.columnFilters[key].clear();
        this.refreshFilterButton(key);
        this.updateFilters();
        this.closeFilterPopover();
        return;
      }
      if (target.closest('[data-popover-ok]')) this.applyFilterPopover();
    });
    this.filterPopoverEl.addEventListener('change', (event) => {
      const target = event.target as HTMLInputElement;
      if (target === this.filterSelectAllInput) {
        for (const option of this.visibleFilterOptionInputs()) option.checked = target.checked;
        this.updateSelectAllState();
        return;
      }
      if (!target.matches('[data-filter-option]')) return;
      this.updateSelectAllState();
    });
    this.filterPopoverSearchInput.addEventListener('input', () => {
      const needle = this.filterPopoverSearchInput.value.trim().toLowerCase();
      for (const option of this.filterPopoverListEl.querySelectorAll<HTMLElement>('.filter-option')) {
        const haystack = option.dataset.search ?? '';
        option.classList.toggle('hidden', needle !== '' && !haystack.includes(needle));
      }
      this.updateSelectAllState();
    });
    this.activeFiltersEl.addEventListener('click', (event) => {
      const button = (event.target as HTMLElement).closest<HTMLElement>('[data-clear-filter]');
      if (!button) return;
      const key = button.dataset.clearFilter as ColumnFilterKey | undefined;
      if (!key || !(key in this.columnFilters)) return;
      this.columnFilters[key].clear();
      if (this.filterPopoverKey === key) this.closeFilterPopover();
      this.refreshFilterButton(key);
      this.updateFilters();
    });
    document.addEventListener('pointerdown', this.onDocumentPointerDown);
    this.tableScroll.addEventListener('scroll', () => {
      this.hideFormulaTooltip();
      if (this.scrollRaf != null) return;
      this.scrollRaf = requestAnimationFrame(() => {
        this.scrollRaf = null;
        this.renderVirtualRows();
      });
    });
    this.tableRows.addEventListener('click', (event) => {
      if (
        (event.target as HTMLElement).closest(
          '.formula-input, .unit-input, .select-cell, .row-select-input',
        )
      ) {
        return;
      }
      const rowEl = (event.target as HTMLElement).closest<HTMLElement>('.table-row.virtual');
      if (!rowEl) return;
      const index = Number(rowEl.dataset.rowIndex);
      if (!Number.isFinite(index)) return;
      const now = performance.now();
      const isDoubleClick =
        this.lastRowClickIndex === index && now - this.lastRowClickTime <= 450;
      if (isDoubleClick) {
        this.lastRowClickIndex = null;
        this.enterSelectionForRow(index);
        return;
      }
      this.lastRowClickIndex = index;
      this.lastRowClickTime = now;
      this.selectRow(index);
    });
    this.tableRows.addEventListener('change', (event) => {
      const target = event.target as HTMLInputElement;
      if (!target.classList.contains('row-select-input')) return;
      const index = Number(target.dataset.rowIndex);
      if (Number.isFinite(index)) {
        if (target.checked) this.selectedForDelete.add(index);
        else this.selectedForDelete.delete(index);
      }
      this.updateSelectionUi();
    });
    this.dialogEl.addEventListener('click', (event) => {
      const target = event.target as HTMLElement;
      if (
        target === this.dialogEl ||
        target.closest('[data-dialog-cancel], [data-dialog-close]')
      ) {
        this.closeDeleteDialog();
        this.exitSelectionMode();
        return;
      }
      if (target.closest('[data-dialog-confirm]')) this.confirmDeleteRows();
    });
    this.pdfDialogEl.addEventListener('click', (event) => {
      const target = event.target as HTMLElement;
      if (
        target === this.pdfDialogEl ||
        target.closest('[data-pdf-dialog-cancel], [data-pdf-dialog-close]')
      ) {
        this.closePdfDialog();
        return;
      }
      if (target.closest('[data-pdf-dialog-confirm]')) this.confirmPdfDialog();
    });
    this.tableRows.addEventListener('input', (event) => {
      const target = event.target as HTMLElement;
      if (target.matches('.formula-input')) {
        this.handleFormulaInput(target as HTMLInputElement);
      } else if (target.matches('.unit-input')) {
        this.handleUnitInput(target as HTMLInputElement);
      }
    });
    this.tableRows.addEventListener('keydown', (event) => {
      const target = event.target as HTMLElement;
      if (!target.matches('.formula-input, .unit-input')) return;
      if (event.key === 'Enter') {
        event.preventDefault();
        (target as HTMLInputElement).blur();
      }
    });
    this.formulaHeaderEl.addEventListener('pointerenter', () => {
      this.showFormulaTooltip(this.formulaHeaderEl);
    });
    this.formulaHeaderEl.addEventListener('pointerleave', () => this.hideFormulaTooltip());
    window.addEventListener('keydown', this.onKeyDown);
  }

  private isPlaying(): boolean {
    return this.timelinePlaying;
  }

  private seekToMaster(relSec: number): void {
    const series = this.series;
    if (!series) return;
    const durationSec = series.durationMs / 1000;
    this.masterSec = clamp(relSec, 0, durationSec);
    const track = this.player.track;
    if (track) {
      const audioSec = clamp(
        this.masterSec + this.offsetSec,
        0,
        this.player.duration || track.duration,
      );
      this.player.seek(audioSec);
    }
    this.syncFromPlayer();
  }

  private restartPlayback(): void {
    const durationSec = (this.series?.durationMs ?? 0) / 1000;
    if (durationSec <= 0) return;
    if (this.timelinePlaying) this.togglePlayback();
    this.seekToMaster(0);
  }

  private togglePlayback(): void {
    const durationSec = (this.series?.durationMs ?? 0) / 1000;
    if (this.timelinePlaying) {
      this.timelinePlaying = false;
      this.player.pause();
      if (this.rafId != null) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
      this.syncFromPlayer();
      return;
    }
    if (durationSec <= 0) return;
    if (this.masterSec >= durationSec - 0.001) this.masterSec = 0;
    const track = this.player.track;
    if (track) {
      const audioSec = clamp(
        this.masterSec + this.offsetSec,
        0,
        this.player.duration || track.duration,
      );
      this.player.seek(audioSec);
      void this.player.play().catch(() => undefined);
    }
    this.timelinePlaying = true;
    this.lastTickTs = performance.now();
    this.syncFromPlayer();
    this.ensureLoop();
  }

  private transcriptTimeLabel(audioSec: number): string {
    const displaySec = this.player.track ? audioSec - this.offsetSec : audioSec;
    return formatRelative(displaySec);
  }

  private updateTranscriptTimes(): void {
    this.currentTranscript.forEach((segment, index) => {
      const element = this.transcriptTimeEls[index];
      if (element) element.textContent = this.transcriptTimeLabel(segment.startSec);
    });
    this.updateActiveTranscriptSegment();
  }

  private transcriptForAnalysis(): TranscriptSegment[] {
    return this.currentTranscript.map((segment) => ({
      ...segment,
      startSec: this.player.track ? segment.startSec - this.offsetSec : segment.startSec,
    }));
  }

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (!this.active || this.destroyed) return;
    if (!this.pdfDialogEl.classList.contains('hidden')) {
      if (event.key === 'Escape') {
        event.preventDefault();
        this.closePdfDialog();
      }
      return;
    }
    if (this.pendingDeleteIndexes != null) {
      if (event.key === 'Escape') {
        event.preventDefault();
        this.closeDeleteDialog();
        this.exitSelectionMode();
      }
      return;
    }
    if (this.filterPopoverKey != null) {
      if (event.key === 'Escape') {
        event.preventDefault();
        this.closeFilterPopover();
      }
      return;
    }
    if (this.selectionMode && event.key === 'Escape') {
      event.preventDefault();
      this.exitSelectionMode();
      return;
    }
    const target = event.target as HTMLElement | null;
    if (
      target &&
      (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable)
    ) {
      return;
    }
    if (event.code === 'Space') {
      if (target?.tagName === 'BUTTON') return;
      event.preventDefault();
      this.togglePlayback();
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      const direction = event.key === 'ArrowLeft' ? -1 : 1;
      const step = event.shiftKey ? 5 : event.altKey ? 0.05 : 1;
      this.seekToMaster(this.masterSec + direction * step);
    } else if (event.key === ',' || event.key === '.') {
      if (!this.player.track) return;
      event.preventDefault();
      this.setOffset(this.offsetSec + (event.key === '.' ? 0.05 : -0.05));
    }
  };

  private setText(element: Element, text: string): void {
    if (element.textContent !== text) element.textContent = text;
  }

  setData(series: SeriesData): void {
    this.series = series;
    this.masterSec = 0;
    this.timelinePlaying = false;
    this.selectionMode = false;
    this.selectedForDelete.clear();
    this.columnMenu.close();
    this.seriesSearchInput.value = '';
    this.seriesSearchQuery = '';
    this.seriesColumnOrder = SERIES_COLUMN_DEFAULTS.map((_, index) => index);
    this.hiddenSeriesColumns.clear();
    this.applySeriesColumnManagement(false);
    this.updateSelectionUi();
    this.analyseBtn.disabled = false;
    this.interpretBtn.disabled = false;
    this.exportPdfBtn.disabled = false;
    this.currentTranscript = [];
    this.resetInterpretation();
    this.rowTimes = series.rows.map((row) => row.timestampMs);
    this.selectedRowIndex = null;
    this.currentRowIndex = null;
    for (const timer of this.formulaSaveTimers.values()) window.clearTimeout(timer);
    this.formulaSaveTimers.clear();
    for (const timer of this.unitSaveTimers.values()) window.clearTimeout(timer);
    this.unitSaveTimers.clear();
    if (this.chartDataTimer != null) {
      window.clearTimeout(this.chartDataTimer);
      this.chartDataTimer = null;
    }
    if (this.filterTimer != null) {
      window.clearTimeout(this.filterTimer);
      this.filterTimer = null;
    }
    this.formulas.clear();
    this.units.clear();
    for (const parameter of series.parameters) {
      const stored = readStoredItem(formulaStorageKey(parameter.key));
      if (stored && stored.trim() !== '') this.formulas.set(parameter.key, stored);
      const storedUnit = readStoredItem(unitStorageKey(parameter.key));
      if (storedUnit && storedUnit.trim() !== '') this.units.set(parameter.key, storedUnit);
    }
    const storage = getStorage();
    for (const [key, formula] of Object.entries(series.embeddedFormulas ?? {})) {
      if (formula.trim() === '') continue;
      this.formulas.set(key, formula);
      try {
        storage?.setItem(formulaStorageKey(key), formula);
      } catch {
        // Ignoré.
      }
    }
    for (const [key, unit] of Object.entries(series.embeddedUnits ?? {})) {
      if (unit.trim() === '') continue;
      this.units.set(key, unit);
      try {
        storage?.setItem(unitStorageKey(key), unit);
      } catch {
        // Ignoré.
      }
    }
    const numericParams = series.parameters.filter((parameter) => parameter.hasNumeric);
    const defaults = numericParams.length > 0 ? numericParams : series.parameters;
    this.rawKeys = new Set(defaults.map((parameter) => parameter.key));
    this.calcKeys = new Set();
    for (const parameter of series.parameters) {
      const saved = this.readStoredCurveSelection(parameter.key);
      if (!saved) continue;
      if (saved.raw) this.rawKeys.add(parameter.key);
      else this.rawKeys.delete(parameter.key);
      if (saved.calc && (this.formulas.get(parameter.key)?.trim() ?? '') !== '') {
        this.calcKeys.add(parameter.key);
      }
    }
    this.closeFilterPopover();
    for (const key of Object.keys(this.columnFilters) as ColumnFilterKey[]) {
      this.columnFilters[key].clear();
    }
    this.chartFiltersActive = false;
    this.chartSeries = null;
    this.buildChips();
    this.buildFilterOptions();
    this.applyChartData();
    this.updateStats();
    this.renderWarnings(series.warnings);
    this.domain = this.computeDomain();
    this.viewport = { ...this.domain };
    this.applyViewport();
    this.updateFilters();
    this.updateAudioHeader();
    this.updateSyncUi();
    this.updateTimeLabels();
    if (this.gpx) {
      this.gpsMap?.setTrack(this.gpx.track, series.startMs);
      this.syncGpsTimeWindow();
      this.restoreGpxOffsetForPair();
      this.updateGpsHeader();
      this.updateGpsUi();
    }
    this.syncFromPlayer();
    try {
      const hintKey = 'ev-data-viewer.hint-selection-v1';
      if (!localStorage.getItem(hintKey)) {
        localStorage.setItem(hintKey, '1');
        this.callbacks.onToast(
          'Astuce : double-cliquez une ligne du tableau pour la sélectionner/supprimer (Échap pour annuler).',
          'info',
        );
      }
    } catch {
      // stockage indisponible
    }
  }

  reloadFormulaLibrary(): void {
    const series = this.series;
    if (!series) return;
    this.formulas.clear();
    this.units.clear();
    for (const parameter of series.parameters) {
      const stored = readStoredItem(formulaStorageKey(parameter.key));
      if (stored && stored.trim() !== '') this.formulas.set(parameter.key, stored);
      const storedUnit = readStoredItem(unitStorageKey(parameter.key));
      if (storedUnit && storedUnit.trim() !== '') this.units.set(parameter.key, storedUnit);
    }
    this.refreshChipStates();
    this.renderVirtualRows();
    this.applyChartData();
    this.buildFilterOptions();
    this.updateFilters();
  }

  async setAudio(file: File): Promise<void> {
    if (this.destroyed) return;
    const token = ++this.audioToken;
    this.audioPeaks = null;
    this.timelinePlaying = false;
    this.resetTranscript();
    this.player.pause();
    this.waveform.setTrack(null);
    try {
      const track = await this.player.load(file);
      if (token !== this.audioToken || this.destroyed) return;
      this.waveform.setTrack(track);
      this.resetTranscript();
      this.waveform.setStatus("Calcul de l'onde sonore…");
      this.restoreOffsetForPair();
      this.waveform.setOffset(this.offsetSec);
      this.player.seek(
        clamp(this.masterSec + this.offsetSec, 0, this.player.duration || track.duration),
      );
      this.updateAudioHeader();
      this.updateSyncUi();
      this.updateStats();
      this.syncFromPlayer();
      try {
        const { peaks, durationSec } = await decodeAudioPeaks(file);
        if (token !== this.audioToken || this.destroyed) return;
        const duration = track.duration > 0 ? track.duration : durationSec;
        this.audioPeaks = peaks;
        this.waveform.setPeaks(peaks, duration);
        this.waveform.setStatus(null);
      } catch {
        if (token !== this.audioToken || this.destroyed) return;
        this.waveform.setPeaks(null, track.duration);
        this.waveform.setStatus(
          'Onde indisponible pour ce format — lecture et synchronisation disponibles',
        );
      }
      this.updateAudioHeader();
      this.updateSyncUi();
      this.updateStats();
    } catch (error) {
      if (token !== this.audioToken || this.destroyed) return;
      this.waveform.setTrack(null);
      this.resetTranscript();
      this.updateAudioHeader();
      this.updateSyncUi();
      this.updateStats();
      this.callbacks.onToast(
        error instanceof Error ? error.message : "Impossible de charger l'audio.",
        'error',
      );
    }
  }

  clearAudio(): void {
    this.audioToken++;
    this.audioPeaks = null;
    this.player.pause();
    this.player.unload();
    this.resetTranscript();
    this.waveform.setTrack(null);
    this.offsetSec = 0;
    this.waveform.setOffset(0);
    this.updateAudioHeader();
    this.updateSyncUi();
    this.updateStats();
    this.syncFromPlayer();
  }

  setGpx(fileName: string, content: string, size = content.length): boolean {
    try {
      const track = parseGpx(content, fileName);
      this.gpsMap?.destroy();
      this.gpsMap = null;
      this.gpx = { name: fileName, size, track };
      this.gpxOffsetSec = 0;
      this.restoreGpxOffsetForPair();
      this.gpxOffsetInput.value = String(Math.round(this.gpxOffsetSec * 1000));
      this.gpsPanel.classList.remove('hidden');
      this.gpsMap = new GpsMap(this.gpsMapWrap, {
        onSeek: (gpxRelCsvSec) => {
          this.seekToMaster(gpxRelCsvSec - this.gpxOffsetSec);
        },
        onZoom: (factor, centerMasterSec) => {
          this.zoomAt(factor, centerMasterSec);
        },
        onResetViewport: () => this.resetViewport(),
      });
      this.gpsMap.setTrack(track, this.series?.startMs ?? 0);
      this.syncGpsTimeWindow();
      this.updateGpsHeader();
      this.updateGpsUi();
      this.updateSyncPanels();
      this.updateSyncUi();
      this.syncGpsPosition();
      this.resetInterpretation();
      if (this.series && !gpxMatchesCsvName(fileName, this.series.fileName)) {
        this.callbacks.onToast(
          `Le nom du GPX (${fileName}) ne correspond pas au CSV (${this.series.fileName.replace(/\.csv$/i, '')}.gpx).`,
          'info',
        );
      }
      return true;
    } catch (error) {
      this.callbacks.onToast(
        `GPX : ${error instanceof Error ? error.message : 'fichier invalide.'}`,
        'error',
      );
      return false;
    }
  }

  clearGpx(): void {
    this.gpsMap?.destroy();
    this.gpsMap = null;
    this.gpx = null;
    this.gpxOffsetSec = 0;
    this.gpxOffsetInput.value = '0';
    this.gpsPanel.classList.add('hidden');
    for (const control of this.gpxControls) control.disabled = true;
    this.updateGpsHeader();
    this.updateSyncPanels();
    this.updateSyncUi();
    this.resetInterpretation();
  }

  private updateGpsHeader(): void {
    const gpx = this.gpx;
    const hasGpx = gpx != null;
    this.gpsStatsBlock.classList.toggle('hidden', !hasGpx);
    this.datasetRow.classList.toggle('has-gpx', hasGpx);
    if (!gpx) return;
    const set = (name: string, text: string, title?: string): void => {
      const element = this.gpsStatsBlock.querySelector<HTMLElement>(
        `[data-gps-stat="${name}"]`,
      );
      if (!element) return;
      element.textContent = text;
      if (title !== undefined) element.title = title;
    };
    set('file-name', gpx.name, gpx.name);
    set('file-size', formatFileSize(gpx.size));
    set('points', String(gpx.track.points.length));
    set('distance', this.formatGpsDistance(gpx.track.distanceMeters));
    set('duration', gpx.track.hasTimestamps ? formatClock(gpx.track.durationSec) : '—');
  }

  private updateGpsUi(): void {
    const hasGpx = this.gpx != null;
    const hasTimestamps = this.gpx?.track.hasTimestamps ?? false;
    this.gpsPanel.classList.toggle('hidden', !hasGpx);
    for (const control of this.gpxControls) control.disabled = !hasGpx || !hasTimestamps;
    this.gpsHintEl.textContent = !hasGpx
      ? ''
      : hasTimestamps
        ? 'Le point GPS suit le temps relatif des données et de l’audio. Ajustez l’offset si l’horloge du GPX diffère. Cliquez sur le trajet pour positionner la lecture.'
        : 'Le fichier GPX ne contient pas d’horodatage : le trajet est affiché sans synchronisation temporelle.';
  }

  private syncGpsPosition(): void {
    const gpx = this.gpx;
    const series = this.series;
    if (!gpx || !series) {
      this.gpsMap?.setPosition(null);
      return;
    }
    const targetMs = series.startMs + (this.masterSec + this.gpxOffsetSec) * 1000;
    const position = gpxPositionAt(gpx.track, targetMs);
    this.gpsMap?.setPosition(position);
    if (position) {
      this.setText(
        this.gpsPositionEl,
        `${position.lat.toFixed(5)}, ${position.lon.toFixed(5)}`,
      );
      this.setText(
        this.gpsElevationEl,
        position.ele == null ? '—' : `${formatNumber(Math.round(position.ele))} m`,
      );
      this.setText(this.gpsDistanceEl, this.formatGpsDistance(position.distanceMeters));
    } else {
      this.setText(this.gpsPositionEl, gpx.track.hasTimestamps ? 'Hors plage' : '—');
      this.setText(this.gpsElevationEl, '—');
      this.setText(this.gpsDistanceEl, '—');
    }
  }

  private formatGpsDistance(meters: number): string {
    if (!Number.isFinite(meters)) return '—';
    if (meters < 1000) return `${formatNumber(Math.round(meters))} m`;
    return `${(meters / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 2 })} km`;
  }

  private restoreGpxOffsetForPair(): void {
    const series = this.series;
    const gpx = this.gpx;
    if (!series || !gpx) {
      this.gpxOffsetSec = 0;
      return;
    }
    const stored = loadStoredOffset(
      getStorage(),
      offsetStorageKey(series.fileName, gpx.name, gpx.size),
    );
    this.gpxOffsetSec = stored ? roundOffsetSec(stored.offsetSec) : 0;
  }

  private saveGpxOffset(): void {
    const series = this.series;
    const gpx = this.gpx;
    if (!series || !gpx) return;
    saveStoredOffset(getStorage(), offsetStorageKey(series.fileName, gpx.name, gpx.size), {
      offsetSec: this.gpxOffsetSec,
      updatedAt: Date.now(),
      audioName: gpx.name,
      audioSize: gpx.size,
    });
  }

  private setGpxOffset(valueSec: number, options: { save?: boolean; notify?: boolean } = {}): void {
    if (!this.gpx) return;
    const next = roundOffsetSec(valueSec);
    const changed = next !== this.gpxOffsetSec;
    this.gpxOffsetSec = next;
    this.gpxOffsetInput.value = String(Math.round(next * 1000));
    this.syncGpsPosition();
    this.syncGpsTimeWindow();
    if (changed) this.resetInterpretation();
    if (options.save !== false) this.saveGpxOffset();
    if (options.notify) {
      this.callbacks.onToast(`Offset GPS appliqué : ${formatOffsetMs(next)}`, 'info');
    }
  }

  private commitGpxOffsetInput(): void {
    if (!this.gpx || !this.gpx.track.hasTimestamps) return;
    const parsed = parseOffsetMsInput(this.gpxOffsetInput.value);
    if (parsed == null) {
      this.callbacks.onToast(
        'Offset GPS invalide : saisissez une valeur en millisecondes.',
        'error',
      );
      this.gpxOffsetInput.value = String(Math.round(this.gpxOffsetSec * 1000));
      return;
    }
    this.setGpxOffset(parsed);
  }

  private csvFingerprint(): { rows: number; startMs: number; endMs: number } | null {
    const series = this.series;
    if (!series) return null;
    return { rows: series.rows.length, startMs: series.startMs, endMs: series.endMs };
  }

  private restoreOffsetForPair(): void {
    const series = this.series;
    const track = this.player.track;
    if (!series || !track) {
      this.offsetSec = 0;
      return;
    }
    const storage = getStorage();
    const fingerprint = this.csvFingerprint();
    const stored =
      (fingerprint ? loadStoredOffset(storage, offsetFingerprintKey(fingerprint, track.size)) : null) ??
      loadStoredOffset(storage, offsetStorageKey(series.fileName, track.name, track.size));
    this.offsetSec = stored ? roundOffsetSec(stored.offsetSec) : 0;
  }

  private saveOffset(): void {
    const series = this.series;
    const track = this.player.track;
    if (!series || !track) return;
    const storage = getStorage();
    const data = {
      offsetSec: this.offsetSec,
      updatedAt: Date.now(),
      audioName: track.name,
      audioSize: track.size,
    };
    saveStoredOffset(storage, offsetStorageKey(series.fileName, track.name, track.size), data);
    const fingerprint = this.csvFingerprint();
    if (fingerprint) {
      saveStoredOffset(storage, offsetFingerprintKey(fingerprint, track.size), data);
    }
  }

  private async saveCsvExport(
    content: string,
    fileName: string,
    count: number,
    label: string,
  ): Promise<void> {
    try {
      const result = await saveTextWithPicker({
        fileName,
        content,
        description: 'Export CSV',
        accept: { 'text/csv': ['.csv'] },
        mimeType: 'text/csv;charset=utf-8',
      });
      if (!result) return;
      this.callbacks.onToast(
        result.direct
          ? `${label} enregistré : ${result.name} (${count} mesure(s)).`
          : `${label} : ${result.name} (${count} mesure(s)).`,
        'success',
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : "Échec de l'enregistrement.";
      this.callbacks.onToast(`${label} : ${message}`, 'error');
    }
  }

  async exportCsv(): Promise<void> {
    const series = this.series;
    if (!series) return;
    const content = buildSeriesExportCsv(series, {
      formulas: this.formulas,
      units: this.units,
    });
    await this.saveCsvExport(
      content,
      seriesExportFileName(series.fileName),
      series.rows.length,
      'Export Mesures',
    );
  }

  async exportCsvFiltered(): Promise<void> {
    const series = this.series;
    if (!series) return;
    if (!this.hasActiveColumnFilters()) return;
    const filteredSeries: SeriesData = { ...series, rows: this.filteredRows };
    const content = buildSeriesExportCsv(filteredSeries, {
      formulas: this.formulas,
      units: this.units,
    });
    const fileName = `${series.fileName.replace(/\.csv$/i, '')}_export_filtre.csv`;
    await this.saveCsvExport(
      content,
      fileName,
      this.filteredRows.length,
      'Export Mesures (filtrées)',
    );
  }

  async exportSyncSidecar(): Promise<void> {
    const series = this.series;
    const track = this.player.track;
    const gpx = this.gpx;
    const fingerprint = this.csvFingerprint();
    if (!series || !fingerprint || (!track && !gpx)) return;
    const sidecar = buildSyncSidecar({
      csv: { name: series.fileName, ...fingerprint },
      audio: track
        ? { name: track.name, size: track.size, durationSec: track.duration }
        : undefined,
      offsetSec: track ? this.offsetSec : 0,
      gps: gpx ? { name: gpx.name, size: gpx.size, offsetSec: this.gpxOffsetSec } : undefined,
    });
    const fileName = syncSidecarFileName(series.fileName);
    const content = `${JSON.stringify(sidecar, null, 2)}\n`;
    try {
      const result = await saveTextWithPicker({
        fileName,
        content,
        description: 'Synchronisation JSON',
        accept: { 'application/json': ['.json'] },
        mimeType: 'application/json',
      });
      if (!result) return;
      this.callbacks.onToast(
        result.direct
          ? `Synchronisation enregistrée : ${result.name}`
          : `Synchronisation exportée : ${result.name}.`,
        'success',
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : "Échec de l'enregistrement.";
      this.callbacks.onToast(`Export Synchronisation : ${message}`, 'error');
    }
  }

  applySyncSidecar(sidecar: SyncSidecar): ApplySyncResult {
    const series = this.series;
    const fingerprint = this.csvFingerprint();
    if (!series || !fingerprint) {
      return { ok: false, code: 'csv-mismatch', reason: 'Aucune capture continue chargée.' };
    }
    if (!syncMatchesCsv(sidecar, fingerprint)) {
      return {
        ok: false,
        code: 'csv-mismatch',
        reason: "Ce fichier de synchro ne correspond pas au CSV continu chargé.",
      };
    }
    const hasAudioRef = !!(
      sidecar.audio.name ||
      sidecar.audio.size != null ||
      sidecar.audio.durationSec != null
    );
    const track = this.player.track;
    let appliedAudio = false;
    let waitingForAudio = false;
    let mismatchedAudio = false;
    let audioOffsetSec: number | undefined;
    if (hasAudioRef) {
      if (!track) {
        waitingForAudio = true;
      } else if (
        syncMatchesAudio(sidecar, {
          name: track.name,
          size: track.size,
          durationSec: track.duration,
        })
      ) {
        this.setOffset(sidecar.offsetSec);
        appliedAudio = true;
        audioOffsetSec = sidecar.offsetSec;
      } else {
        mismatchedAudio = true;
      }
    }
    const gpsRef = sidecar.gps;
    const gpx = this.gpx;
    let appliedGps = false;
    let waitingForGps = false;
    let mismatchedGps = false;
    let gpsOffsetSec: number | undefined;
    if (gpsRef) {
      if (!gpx) {
        waitingForGps = true;
      } else if (syncMatchesGps(sidecar, { name: gpx.name, size: gpx.size })) {
        this.setGpxOffset(gpsRef.offsetSec);
        appliedGps = true;
        gpsOffsetSec = gpsRef.offsetSec;
      } else {
        mismatchedGps = true;
      }
    }
    return {
      ok: true,
      appliedAudio,
      appliedGps,
      waitingForAudio,
      waitingForGps,
      mismatchedAudio,
      mismatchedGps,
      audioOffsetSec,
      gpsOffsetSec,
    };
  }

  /**
   * L'axe temporel reste calé sur la plage CSV, indépendamment de l'audio :
   * régler l'offset déplace uniquement la bande son, jamais les données.
   */
  private computeDomain(): Viewport {
    const csvDuration = (this.series?.durationMs ?? 0) / 1000;
    return { start: 0, end: Math.max(csvDuration, 0.1) };
  }

  private isFullViewport(): boolean {
    return (
      Math.abs(this.viewport.start - this.domain.start) < 1e-6 &&
      Math.abs(this.viewport.end - this.domain.end) < 1e-6
    );
  }

  private applyViewport(): void {
    this.chart.setDomain(this.domain.start, this.domain.end);
    this.chart.setViewport(this.viewport);
    for (const entry of this.unitCharts.values()) {
      entry.chart.setDomain(this.domain.start, this.domain.end);
      entry.chart.setViewport(this.viewport);
    }
    this.waveform.setDomain(this.domain.start, this.domain.end);
    this.waveform.setViewport(this.viewport);
    this.syncGpsTimeWindow();
    this.updateVisibleTableRows(true);
  }

  private syncGpsTimeWindow(): void {
    if (!this.gpsMap) return;
    const gpx = this.gpx;
    if (!gpx || !gpx.track.hasTimestamps || this.isFullViewport()) {
      this.gpsMap.setTimeWindow(null, null, this.gpxOffsetSec);
    } else {
      this.gpsMap.setTimeWindow(this.viewport.start, this.viewport.end, this.gpxOffsetSec);
    }
    this.updateViewportLabels();
  }

  private updateViewportLabels(): void {
    const full = this.isFullViewport();
    const count = this.visibleTableRows.length;
    if (full) {
      this.tableWindowLabelEl.textContent = `Vue complète · ${count} mesure(s)`;
      this.gpsWindowEl.textContent = 'Vue complète';
    } else {
      const range = `${formatClock(this.viewport.start)} → ${formatClock(this.viewport.end)}`;
      this.tableWindowLabelEl.textContent = `${range} · ${count} mesure(s)`;
      this.gpsWindowEl.textContent = `${formatClock(this.viewport.start)} → ${formatClock(this.viewport.end)}`;
    }
  }

  private updateVisibleTableRows(resetScroll = false): void {
    const series = this.series;
    if (!series) return;
    if (this.isFullViewport()) {
      this.visibleTableRows = this.filteredRows;
    } else {
      const startMs = series.startMs + this.viewport.start * 1000 - 1e-6;
      const endMs = series.startMs + this.viewport.end * 1000 + 1e-6;
      this.visibleTableRows = this.filteredRows.filter(
        (row) => row.timestampMs >= startMs && row.timestampMs <= endMs,
      );
    }
    this.filteredPosition = new Map(
      this.visibleTableRows.map((row, position) => [row.index, position]),
    );
    const height = `${this.visibleTableRows.length * ROW_HEIGHT}px`;
    this.tableSpacer.style.height = height;
    this.tableRows.style.height = height;
    if (resetScroll) this.tableScroll.scrollTop = 0;
    this.updateViewportLabels();
    this.renderVirtualRows();
    this.updateSelectionUi();
  }

  private setViewport(viewport: Viewport): void {
    this.viewport = clampViewport(viewport, this.domain.start, this.domain.end);
    this.applyViewport();
  }

  private zoomBy(factor: number): void {
    const center = (this.viewport.start + this.viewport.end) / 2;
    this.zoomAt(factor, center);
  }

  private zoomAt(factor: number, centerSec: number | null): void {
    const center =
      centerSec != null && Number.isFinite(centerSec)
        ? centerSec
        : (this.viewport.start + this.viewport.end) / 2;
    this.setViewport(
      zoomViewport(this.viewport, factor, center, this.domain.start, this.domain.end),
    );
  }

  private resetViewport(): void {
    this.viewport = { ...this.domain };
    this.applyViewport();
  }

  private setOffset(valueSec: number, options: { save?: boolean; notify?: boolean } = {}): void {
    const track = this.player.track;
    if (!track) return;
    const next = roundOffsetSec(valueSec);
    this.offsetSec = next;
    const audioSec = clamp(
      this.masterSec + next,
      0,
      this.player.duration || track.duration,
    );
    this.player.seek(audioSec);
    this.waveform.setOffset(next);
    this.updateTranscriptTimes();
    this.updateSyncUi();
    this.updateStats();
    this.syncFromPlayer();
    if (options.save !== false) this.saveOffset();
    if (options.notify) {
      this.callbacks.onToast(`Offset appliqué : ${formatOffsetMs(next)}`, 'info');
    }
  }

  private commitOffsetInput(): void {
    if (!this.player.track) return;
    const parsed = parseOffsetMsInput(this.offsetInput.value);
    if (parsed == null) {
      this.callbacks.onToast('Offset invalide : saisissez une valeur en millisecondes.', 'error');
      this.updateSyncUi();
      return;
    }
    this.setOffset(parsed);
  }

  private readStoredCurveSelection(parameterKey: string): { raw: boolean; calc: boolean } | null {
    const stored = readStoredItem(curvesStorageKey(parameterKey));
    if (!stored) return null;
    try {
      const parsed = JSON.parse(stored) as { raw?: unknown; calc?: unknown };
      return { raw: parsed.raw === true, calc: parsed.calc === true };
    } catch {
      return null;
    }
  }

  private persistCurveSelection(parameterKey: string): void {
    const storage = getStorage();
    if (!storage) return;
    try {
      storage.setItem(
        curvesStorageKey(parameterKey),
        JSON.stringify({ raw: this.rawKeys.has(parameterKey), calc: this.calcKeys.has(parameterKey) }),
      );
    } catch {
      // Stockage indisponible : la sélection reste en mémoire.
    }
  }

  private buildChips(): void {
    const series = this.series;
    if (!series) return;
    this.chipsEl.replaceChildren();
    const table = document.createElement('table');
    table.className = 'param-table';
    table.innerHTML =
      '<thead><tr>' +
      '<th class="param-color-cell"></th>' +
      '<th>ECU/DID</th>' +
      '<th>Paramètre</th>' +
      '<th class="param-check-head" title="Afficher la valeur brute (trait plein)"><label class="param-head-label" title="Tout sélectionner / désélectionner les courbes brutes"><input type="checkbox" class="chip-raw-all" aria-label="Tout sélectionner ou désélectionner les courbes brutes" /><span class="line-swatch solid"></span> Brut</label></th>' +
      '<th class="param-check-head" title="Afficher la valeur calculée dans les graphiques par unité"><label class="param-head-label" title="Tout sélectionner / désélectionner les courbes calculées dans les graphiques par unité"><input type="checkbox" class="chip-calc-all" aria-label="Tout sélectionner ou désélectionner les courbes calculées" /><span class="line-swatch dashed"></span> Calc</label></th>' +
      '</tr></thead>';
    const tbody = document.createElement('tbody');
    series.parameters.forEach((parameter, index) => {
      const color = parameterColor(index);
      const info =
        `${parameter.name} · ECU ${parameter.ecu} · DID ${parameter.did} · ` +
        `${parameter.points.length} point(s)` +
        (parameter.hasNumeric
          ? ` · valeurs ${formatNumber(parameter.min)} à ${formatNumber(parameter.max)}`
          : ' · non numérique');
      const row = document.createElement('tr');
      row.className = 'param-row';
      row.dataset.key = parameter.key;
      row.style.setProperty('--chip-color', color);

      const colorCell = document.createElement('td');
      colorCell.className = 'param-color-cell';
      const dot = document.createElement('span');
      dot.className = 'chip-dot';
      dot.style.background = color;
      colorCell.appendChild(dot);

      const idCell = document.createElement('td');
      idCell.className = 'param-id-cell mono';
      idCell.textContent = `${parameter.ecu}/${parameter.did}`;
      idCell.title = info;

      const nameCell = document.createElement('td');
      nameCell.className = 'param-name-cell';
      nameCell.textContent = parameter.name;
      nameCell.title = info;

      const rawCell = document.createElement('td');
      rawCell.className = 'param-check-cell';
      const rawLabel = document.createElement('label');
      rawLabel.className = 'chip-flag chip-raw';
      rawLabel.title = 'Afficher la valeur brute (trait plein)';
      const rawInput = document.createElement('input');
      rawInput.type = 'checkbox';
      rawInput.className = 'chip-raw-toggle';
      rawInput.dataset.key = parameter.key;
      rawInput.checked = this.rawKeys.has(parameter.key);
      rawLabel.appendChild(rawInput);
      rawCell.appendChild(rawLabel);

      const calcCell = document.createElement('td');
      calcCell.className = 'param-check-cell';
      const calcLabel = document.createElement('label');
      calcLabel.className = 'chip-flag chip-calc';
      calcLabel.title = 'Afficher la valeur calculée dans les graphiques par unité';
      const calcInput = document.createElement('input');
      calcInput.type = 'checkbox';
      calcInput.className = 'chip-calc-toggle';
      calcInput.dataset.key = parameter.key;
      calcInput.checked = this.calcKeys.has(parameter.key);
      calcLabel.appendChild(calcInput);
      calcCell.appendChild(calcLabel);

      row.append(colorCell, idCell, nameCell, rawCell, calcCell);
      tbody.appendChild(row);
    });
    table.appendChild(tbody);
    this.chipsEl.appendChild(table);
    this.refreshChipStates();
  }

  private setAllRawCurves(checked: boolean): void {
    const series = this.series;
    if (!series) return;
    for (const parameter of series.parameters) {
      if (checked) this.rawKeys.add(parameter.key);
      else this.rawKeys.delete(parameter.key);
      this.persistCurveSelection(parameter.key);
    }
    this.refreshChipStates();
    this.refreshChartVisibility();
  }

  private refreshChartVisibility(): void {
    // Le graphique principal n'affiche que les valeurs brutes : les grandeurs
    // calculées sont réservées aux graphiques par unité.
    this.chart.setVisibleCurves(this.rawKeys, new Set<string>());
  }

  private setAllCalcCurves(checked: boolean): void {
    const series = this.series;
    if (!series) return;
    for (const parameter of series.parameters) {
      if ((this.formulas.get(parameter.key) ?? '').trim() === '') continue;
      if (checked) this.calcKeys.add(parameter.key);
      else this.calcKeys.delete(parameter.key);
      this.persistCurveSelection(parameter.key);
    }
    this.refreshChipStates();
    this.applyChartData();
  }

  private refreshChipStates(): void {
    const series = this.series;
    if (!series) return;
    let rawSelected = 0;
    let calcEligible = 0;
    let calcSelected = 0;
    for (const parameter of series.parameters) {
      if (this.rawKeys.has(parameter.key)) rawSelected += 1;
      if ((this.formulas.get(parameter.key) ?? '').trim() !== '') {
        calcEligible += 1;
        if (this.calcKeys.has(parameter.key)) calcSelected += 1;
      }
    }
    const rawAll = this.chipsEl.querySelector<HTMLInputElement>('.chip-raw-all');
    if (rawAll) {
      rawAll.checked = series.parameters.length > 0 && rawSelected === series.parameters.length;
      rawAll.indeterminate = rawSelected > 0 && rawSelected < series.parameters.length;
    }
    const calcAll = this.chipsEl.querySelector<HTMLInputElement>('.chip-calc-all');
    if (calcAll) {
      calcAll.disabled = calcEligible === 0;
      calcAll.checked = calcEligible > 0 && calcSelected === calcEligible;
      calcAll.indeterminate = calcSelected > 0 && calcSelected < calcEligible;
    }
    for (const row of this.chipsEl.querySelectorAll<HTMLElement>('.param-row')) {
      const key = row.dataset.key ?? '';
      if (!key) continue;
      const hasFormula = (this.formulas.get(key) ?? '').trim() !== '';
      if (this.calcKeys.has(key) && !hasFormula) {
        this.calcKeys.delete(key);
        this.persistCurveSelection(key);
      }
      const rawEnabled = this.rawKeys.has(key);
      const calcEnabled = this.calcKeys.has(key);
      const rawToggle = row.querySelector<HTMLInputElement>('.chip-raw-toggle');
      const calcToggle = row.querySelector<HTMLInputElement>('.chip-calc-toggle');
      if (rawToggle) rawToggle.checked = rawEnabled;
      if (calcToggle) {
        calcToggle.checked = calcEnabled;
        calcToggle.disabled = !hasFormula;
      }
      const rawLabel = row.querySelector<HTMLElement>('.chip-raw');
      if (rawLabel) rawLabel.classList.toggle('active', rawEnabled);
      const calcLabel = row.querySelector<HTMLElement>('.chip-calc');
      if (calcLabel) {
        calcLabel.classList.toggle('active', calcEnabled);
        calcLabel.classList.toggle('disabled', !hasFormula);
        calcLabel.title = hasFormula
          ? 'Afficher la valeur calculée (trait pointillé)'
          : 'Saisissez une formule dans le tableau pour activer la valeur calculée';
      }
      row.classList.toggle('active', rawEnabled || calcEnabled);
    }
  }

  private buildComputedParameters(
    parameters: readonly ParameterSeries[],
    rows: readonly SeriesRow[],
  ): Map<string, ParameterSeries> {
    const result = new Map<string, ParameterSeries>();
    for (const parameter of parameters) {
      if (!this.calcKeys.has(parameter.key)) continue;
      const formula = this.formulas.get(parameter.key) ?? '';
      if (formula.trim() === '') continue;
      const points = parameter.points.map((point) => {
        const evaluation = evaluateFormula(formula, {
          raw: point.value,
          hex: point.value,
          dataHex: rows[point.rowIndex]?.dataHex ?? null,
        });
        if (!evaluation.ok) {
          return {
            ...point,
            value: null,
            displayText: 'Erreur',
            displaySub: evaluation.error,
          };
        }
        const value = evaluation.value;
        if (value == null) {
          return { ...point, value: null, displayText: '—', displaySub: '' };
        }
        const unit = (this.units.get(parameter.key) ?? '').trim();
        return {
          ...point,
          value,
          displayText: `${formatComputedValue(value)}${unit ? ` ${unit}` : ''}`,
          displaySub: point.rawValue === '' ? 'brut —' : `brut ${point.rawValue}`,
        };
      });
      let min = Number.POSITIVE_INFINITY;
      let max = Number.NEGATIVE_INFINITY;
      let hasNumeric = false;
      const numericValues: number[] = [];
      for (const point of points) {
        if (point.value == null) continue;
        hasNumeric = true;
        numericValues.push(point.value);
        if (point.value < min) min = point.value;
        if (point.value > max) max = point.value;
      }
      const displayRange = computeParameterScaleRange(points, rows);
      result.set(parameter.key, {
        ...parameter,
        points,
        min: hasNumeric ? min : 0,
        max: hasNumeric ? max : 0,
        scaleMin: displayRange ? displayRange.min : 0,
        scaleMax: displayRange ? displayRange.max : 0,
        hasNumeric,
      });
    }
    return result;
  }

  /**
   * Restreint les séries des graphiques aux lignes qui passent les filtres du
   * tableau des mesures. Les paramètres sont conservés dans le même ordre pour
   * garder les couleurs et seuls leurs points visibles sont recalculés.
   */
  private buildFilteredChartSeries(series: SeriesData): SeriesData {
    const visible = new Set<number>();
    for (const row of this.filteredRows) visible.add(row.index);
    const parameters = series.parameters.map((parameter) => {
      const points = parameter.points.filter((point) => visible.has(point.rowIndex));
      if (points.length === parameter.points.length) return parameter;
      let min = Number.POSITIVE_INFINITY;
      let max = Number.NEGATIVE_INFINITY;
      let hasNumeric = false;
      for (const point of points) {
        if (point.value == null) continue;
        hasNumeric = true;
        if (point.value < min) min = point.value;
        if (point.value > max) max = point.value;
      }
      if (!hasNumeric) {
        return {
          ...parameter,
          points,
          min: 0,
          max: 0,
          scaleMin: 0,
          scaleMax: 0,
          hasNumeric: false,
        };
      }
      const range = computeParameterScaleRange(points, series.rows);
      return {
        ...parameter,
        points,
        min,
        max,
        scaleMin: range ? range.min : min,
        scaleMax: range ? range.max : max,
        hasNumeric: true,
      };
    });
    return { ...series, parameters };
  }

  private applyChartData(): void {
    const series = this.series;
    if (!series) return;
    const hasActiveFilters = this.hasActiveColumnFilters();
    const chartSeries = hasActiveFilters
      ? this.buildFilteredChartSeries(series)
      : series;
    const computed = this.buildComputedParameters(chartSeries.parameters, series.rows);
    this.chartSeries = chartSeries;
    this.computedParameters = computed;
    this.chartFiltersActive = hasActiveFilters;
    this.chart.setRowFilterActive(hasActiveFilters);
    this.chart.setData(chartSeries);
    this.chart.setComputedData(computed);
    // Le graphique principal n'affiche que les valeurs brutes ; les courbes
    // calculées apparaissent uniquement dans les graphiques par unité.
    this.chart.setVisibleCurves(this.rawKeys, new Set<string>());
    this.refreshUnitCharts(true);
  }

  private hasActiveColumnFilters(): boolean {
    return (
      this.seriesSearchQuery !== '' ||
      (Object.keys(this.columnFilters) as ColumnFilterKey[]).some(
        (key) => this.columnFilters[key].size > 0,
      )
    );
  }

  private syncOtherChartsHover(rel: number | null, source: TimeSeriesChart): void {
    if (source !== this.chart) this.chart.setHoverCursor(rel);
    for (const entry of this.unitCharts.values()) {
      if (entry.chart !== source) entry.chart.setHoverCursor(rel);
    }
  }

  private clearUnitCharts(): void {
    for (const entry of this.unitCharts.values()) {
      entry.chart.destroy();
      entry.card.remove();
    }
    this.unitCharts.clear();
    this.unitChartsGrid.replaceChildren();
  }

  private applyMainChartCollapsedUi(): void {
    const collapsed = this.mainChartCollapsed;
    this.mainChartBody.classList.toggle('hidden', collapsed);
    this.mainChartToggleBtn.setAttribute('aria-expanded', String(!collapsed));
    const icon = this.mainChartToggleBtn.querySelector<HTMLElement>(
      '.analysis-collapse-icon',
    );
    if (icon) icon.textContent = collapsed ? '+' : '−';
    const label = collapsed ? 'Déplier le graphique brut' : 'Replier le graphique brut';
    this.mainChartToggleBtn.title = label;
    this.mainChartToggleBtn.setAttribute('aria-label', label);
  }

  private toggleMainChart(): void {
    this.mainChartCollapsed = !this.mainChartCollapsed;
    this.applyMainChartCollapsedUi();
    if (!this.mainChartCollapsed) {
      requestAnimationFrame(() => this.chart.resize());
    }
  }

  private setPanelCollapsed(panel: PanelKey, collapsed: boolean, persist = true): void {
    const body = this.container.querySelector<HTMLElement>(`[data-panel-body="${panel}"]`);
    const button = this.container.querySelector<HTMLButtonElement>(
      `[data-action="toggle-panel"][data-panel="${panel}"]`,
    );
    if (!body || !button) return;
    body.classList.toggle('hidden', collapsed);
    button.setAttribute('aria-expanded', String(!collapsed));
    const icon = button.querySelector<HTMLElement>('.analysis-collapse-icon');
    if (icon) icon.textContent = collapsed ? '+' : '−';
    const label = PANEL_LABELS[panel];
    const action = collapsed ? 'Déplier' : 'Replier';
    button.title = `${action} ${label}`;
    button.setAttribute('aria-label', `${action} ${label}`);
    if (persist) {
      if (collapsed) this.collapsedPanels.add(panel);
      else this.collapsedPanels.delete(panel);
      saveCollapsedPanels(this.collapsedPanels);
    }
  }

  private togglePanel(panel: PanelKey): void {
    const body = this.container.querySelector<HTMLElement>(`[data-panel-body="${panel}"]`);
    if (!body) return;
    this.setPanelCollapsed(panel, !body.classList.contains('hidden'));
  }

  private applyUnitChartsCollapsedUi(): void {
    const collapsed = this.unitChartsCollapsed;
    this.unitChartsGrid.classList.toggle('hidden', collapsed);
    this.unitChartsToggleBtn.setAttribute('aria-expanded', String(!collapsed));
    this.unitChartsToggleIcon.textContent = collapsed ? '+' : '−';
    const label = collapsed
      ? 'Déplier les graphiques par unité'
      : 'Replier les graphiques par unité';
    this.unitChartsToggleBtn.title = label;
    this.unitChartsToggleBtn.setAttribute('aria-label', label);
  }

  private applyUnitChartCollapsedUi(entry: UnitChartEntry): void {
    const collapsed = this.collapsedUnitCharts.has(entry.group.id);
    entry.body.classList.toggle('hidden', collapsed);
    entry.toggleBtn.setAttribute('aria-expanded', String(!collapsed));
    entry.toggleIcon.textContent = collapsed ? '+' : '−';
    const action = collapsed ? 'Déplier' : 'Replier';
    const label = `${action} le graphique ${entry.group.label}`;
    entry.toggleBtn.title = label;
    entry.toggleBtn.setAttribute('aria-label', label);
  }

  private toggleUnitChartEntry(entry: UnitChartEntry): void {
    const id = entry.group.id;
    if (this.collapsedUnitCharts.has(id)) this.collapsedUnitCharts.delete(id);
    else this.collapsedUnitCharts.add(id);
    this.applyUnitChartCollapsedUi(entry);
    if (!this.collapsedUnitCharts.has(id)) {
      requestAnimationFrame(() => entry.chart.resize());
    }
  }

  private toggleUnitCharts(): void {
    this.unitChartsCollapsed = !this.unitChartsCollapsed;
    saveUnitChartsCollapsed(this.unitChartsCollapsed);
    this.applyUnitChartsCollapsedUi();
    if (!this.unitChartsCollapsed) {
      for (const entry of this.unitCharts.values()) entry.chart.resize();
    }
  }

  private applyUnitChartState(
    entry: UnitChartEntry,
    group: UnitCurveGroup,
    applyData: boolean,
    initialize = false,
  ): void {
    const series = this.series;
    if (!series) return;
    const previousKeys = new Set(entry.group.parameterKeys);
    for (const key of group.parameterKeys) {
      if (!previousKeys.has(key)) entry.selectedKeys.add(key);
    }
    for (const key of [...entry.selectedKeys]) {
      if (!group.parameterKeys.includes(key)) entry.selectedKeys.delete(key);
    }
    entry.group = group;
    const chart = entry.chart;
    if (applyData) {
      chart.setData(this.chartSeries ?? series);
      chart.setComputedData(this.computedParameters);
    }
    chart.setParameterFilter(new Set(group.parameterKeys));
    this.renderUnitChartCurves(entry);
    if (initialize) {
      chart.setDomain(this.domain.start, this.domain.end);
      chart.setViewport(this.viewport);
      chart.setPlayhead(this.masterSec);
    }
    entry.titleEl.innerHTML =
      group.unit === ''
        ? `<span class="unit-chart-unit">${escapeHtml(group.label)}</span>`
        : `Unité <span class="unit-chart-unit">${escapeHtml(group.label)}</span>`;
    this.applyUnitChartSelection(entry);
    this.applyUnitChartCollapsedUi(entry);
  }

  private renderUnitChartCurves(entry: UnitChartEntry): void {
    const fragment = document.createDocumentFragment();
    const allLabel = document.createElement('label');
    allLabel.className = 'unit-chart-curve unit-chart-curve-all';
    allLabel.title = 'Tout sélectionner / désélectionner les courbes';
    const allInput = document.createElement('input');
    allInput.type = 'checkbox';
    allInput.dataset.unitCurveAll = '1';
    const allCode = document.createElement('span');
    allCode.textContent = 'Tout';
    allLabel.append(allInput, allCode);
    fragment.appendChild(allLabel);
    for (const key of entry.group.parameterKeys) {
      const label = document.createElement('label');
      label.className = 'unit-chart-curve';
      label.title = `${key} — clic droit pour masquer`;
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.dataset.unitCurveKey = key;
      input.checked = entry.selectedKeys.has(key);
      const code = document.createElement('span');
      code.textContent = key;
      label.append(input, code);
      fragment.appendChild(label);
    }
    entry.curvesEl.replaceChildren(fragment);
  }

  private applyUnitChartSelection(entry: UnitChartEntry): void {
    entry.chart.setVisibleCurves(new Set<string>(), entry.selectedKeys);
    const total = entry.group.curveCount;
    const selected = entry.group.parameterKeys.filter((key) =>
      entry.selectedKeys.has(key),
    ).length;
    const totalLabel = total > 1 ? `${total} courbes` : `${total} courbe`;
    entry.countEl.textContent =
      selected === total ? totalLabel : `${selected}/${totalLabel}`;
    const allInput = entry.curvesEl.querySelector<HTMLInputElement>('[data-unit-curve-all]');
    if (allInput) {
      allInput.checked = total > 0 && selected === total;
      allInput.indeterminate = selected > 0 && selected < total;
    }
  }

  private deselectRawCurve(parameterKey: string): void {
    if (!this.rawKeys.delete(parameterKey)) return;
    this.persistCurveSelection(parameterKey);
    this.refreshChipStates();
    this.refreshChartVisibility();
  }

  private deselectUnitChartCurve(entry: UnitChartEntry, parameterKey: string): void {
    if (!entry.selectedKeys.delete(parameterKey)) return;
    for (const box of entry.curvesEl.querySelectorAll<HTMLInputElement>(
      '[data-unit-curve-key]',
    )) {
      if (box.dataset.unitCurveKey === parameterKey) box.checked = false;
    }
    this.applyUnitChartSelection(entry);
  }

  private createUnitChartEntry(group: UnitCurveGroup): UnitChartEntry {
    const card = document.createElement('div');
    card.className = 'unit-chart-card';
    card.dataset.unitGroup = group.id;
    const head = document.createElement('div');
    head.className = 'unit-chart-head';
    const headMain = document.createElement('div');
    headMain.className = 'unit-chart-head-main';
    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'unit-chart-toggle';
    toggleBtn.dataset.unitCollapse = group.id;
    toggleBtn.setAttribute('aria-expanded', 'true');
    toggleBtn.title = `Replier le graphique ${group.label}`;
    toggleBtn.setAttribute('aria-label', `Replier le graphique ${group.label}`);
    const toggleIcon = document.createElement('span');
    toggleIcon.className = 'unit-chart-collapse-icon';
    toggleIcon.setAttribute('aria-hidden', 'true');
    toggleIcon.textContent = '−';
    toggleBtn.appendChild(toggleIcon);
    const title = document.createElement('div');
    title.className = 'unit-chart-title';
    const count = document.createElement('span');
    count.className = 'unit-chart-count';
    headMain.append(toggleBtn, title);
    head.append(headMain, count);
    const body = document.createElement('div');
    body.className = 'unit-chart-body';
    const wrap = document.createElement('div');
    wrap.className = 'unit-chart-wrap';
    const curves = document.createElement('div');
    curves.className = 'unit-chart-curves';
    body.append(wrap, curves);
    card.append(head, body);
    this.unitChartsGrid.appendChild(card);
    let chartEntry: UnitChartEntry | undefined;
    const chart = new TimeSeriesChart(wrap, {
      onSeek: (rel) => this.handleChartSeek(rel),
      onViewportChange: (viewport) => this.setViewport(viewport),
      onResetViewport: () => this.resetViewport(),
      onHover: (rel, source) => this.syncOtherChartsHover(rel, source),
      onCurveRightClick: (key) => {
        if (chartEntry) this.deselectUnitChartCurve(chartEntry, key);
      },
    });
    const entry: UnitChartEntry = {
      group,
      card,
      wrap,
      curvesEl: curves,
      body,
      titleEl: title,
      countEl: count,
      toggleBtn,
      toggleIcon,
      chart,
      selectedKeys: new Set(group.parameterKeys),
    };
    chartEntry = entry;
    this.applyUnitChartState(entry, group, true, true);
    return entry;
  }

  private refreshUnitCharts(applyData: boolean): void {
    const series = this.series;
    const chartParameters = this.chartSeries?.parameters ?? series?.parameters ?? [];
    const groups = series
      ? groupVisibleCurvesByUnit({
          parameters: chartParameters,
          calcKeys: this.calcKeys,
          computedByKey: this.computedParameters,
          units: this.units,
        })
      : [];
    const show = groups.length >= MIN_UNIT_CHART_GROUPS;
    this.unitChartsPanel.classList.toggle('hidden', !show);
    if (!show) {
      this.clearUnitCharts();
      return;
    }
    this.applyUnitChartsCollapsedUi();
    const activeIds = new Set(groups.map((group) => group.id));
    for (const [id, entry] of [...this.unitCharts]) {
      if (activeIds.has(id)) continue;
      entry.chart.destroy();
      entry.card.remove();
      this.unitCharts.delete(id);
    }
    const cards: HTMLElement[] = [];
    for (const group of groups) {
      let entry = this.unitCharts.get(group.id);
      if (!entry) {
        entry = this.createUnitChartEntry(group);
        this.unitCharts.set(group.id, entry);
      } else {
        this.applyUnitChartState(entry, group, applyData);
      }
      cards.push(entry.card);
    }
    cards.forEach((card, index) => {
      const current = this.unitChartsGrid.children[index] ?? null;
      if (current !== card) this.unitChartsGrid.insertBefore(card, current);
    });
  }

  private fillFilterOptions(
    key: ColumnFilterKey,
    entries: Array<[string, string]>,
  ): void {
    const previous = this.columnFilters[key];
    const allowed = new Set(entries.map(([value]) => value));
    for (const value of [...previous]) {
      if (!allowed.has(value)) previous.delete(value);
    }
    this.filterOptions[key] = entries;
    const button = this.filterButtons.get(key);
    if (button) button.disabled = entries.length === 0;
    if (this.filterPopoverKey === key) this.closeFilterPopover();
    this.refreshFilterButton(key);
  }

  private refreshFilterButton(key: ColumnFilterKey): void {
    const button = this.filterButtons.get(key);
    if (!button) return;
    const entries = this.filterOptions[key];
    const selected = this.columnFilters[key];
    const labelByValue = new Map(entries);
    const selectedLabels = [...selected].map((value) => labelByValue.get(value) ?? value);
    button.classList.toggle('active', selectedLabels.length > 0);
    button.parentElement?.classList.toggle('filtered', selectedLabels.length > 0);
    button.title =
      `${FILTER_TITLES[key]} : ` +
      (selectedLabels.length === 0 ? 'toutes les valeurs' : selectedLabels.join(', '));
    button.setAttribute(
      'aria-label',
      `${FILTER_TITLES[key]} — ${selectedLabels.length === 0 ? 'toutes les valeurs' : selectedLabels.join(', ')}`,
    );
  }

  private visibleFilterOptionInputs(): HTMLInputElement[] {
    return Array.from(
      this.filterPopoverListEl.querySelectorAll<HTMLElement>('.filter-option'),
    )
      .filter((option) => !option.classList.contains('hidden'))
      .map((option) => option.querySelector<HTMLInputElement>('[data-filter-option]'))
      .filter((input): input is HTMLInputElement => input != null);
  }

  private updateSelectAllState(): void {
    const visible = this.visibleFilterOptionInputs();
    const checked = visible.filter((input) => input.checked).length;
    this.filterSelectAllInput.checked = visible.length > 0 && checked === visible.length;
    this.filterSelectAllInput.indeterminate = checked > 0 && checked < visible.length;
  }

  private openFilterPopover(key: ColumnFilterKey, anchor: HTMLElement): void {
    const entries = this.filterOptions[key];
    if (!entries || entries.length === 0) return;
    if (this.filterPopoverKey != null) this.closeFilterPopover();
    this.filterPopoverKey = key;
    this.filterPopoverTitleEl.textContent = `${FILTER_TITLES[key]} (${entries.length})`;
    this.filterPopoverSearchInput.value = '';
    this.filterPopoverSearchWrap.classList.toggle('hidden', entries.length <= 6);
    const selected = this.columnFilters[key];
    this.filterPopoverListEl.replaceChildren();
    const fragment = document.createDocumentFragment();
    for (const [value, label] of entries) {
      const option = document.createElement('label');
      option.className = 'filter-option';
      option.dataset.search = `${label} ${value}`.toLowerCase();
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.dataset.filterOption = '';
      input.value = value;
      input.checked = selected.has(value);
      const text = document.createElement('span');
      text.textContent = label;
      option.append(input, text);
      fragment.appendChild(option);
    }
    this.filterPopoverListEl.appendChild(fragment);
    this.updateSelectAllState();
    this.filterPopoverEl.classList.remove('hidden');
    const rect = anchor.getBoundingClientRect();
    const popRect = this.filterPopoverEl.getBoundingClientRect();
    let left = rect.left;
    if (left + popRect.width > window.innerWidth - 8) {
      left = window.innerWidth - popRect.width - 8;
    }
    let top = rect.bottom + 4;
    if (top + popRect.height > window.innerHeight - 8) {
      top = rect.top - popRect.height - 4;
    }
    this.filterPopoverEl.style.left = `${Math.max(8, left)}px`;
    this.filterPopoverEl.style.top = `${Math.max(8, top)}px`;
    if (!this.filterPopoverSearchWrap.classList.contains('hidden')) {
      this.filterPopoverSearchInput.focus();
    }
  }

  private applyFilterPopover(): void {
    const key = this.filterPopoverKey;
    if (!key) return;
    const selected = new Set(
      Array.from(
        this.filterPopoverListEl.querySelectorAll<HTMLInputElement>('[data-filter-option]:checked'),
        (input) => input.value,
      ),
    );
    this.columnFilters[key] = selected;
    this.refreshFilterButton(key);
    this.updateFilters();
    this.closeFilterPopover();
  }

  private closeFilterPopover(): void {
    if (this.filterPopoverKey == null) return;
    this.filterPopoverKey = null;
    this.filterPopoverEl.classList.add('hidden');
  }

  private readonly onDocumentPointerDown = (event: PointerEvent): void => {
    if (this.filterPopoverKey == null) return;
    const target = event.target as HTMLElement | null;
    if (!target) return;
    if (target.closest('[data-filter-popover], [data-filter-button]')) return;
    this.closeFilterPopover();
  };

  private buildFilterOptions(): void {
    const series = this.series;
    if (!series) return;
    const rows = series.rows;
    const sortedUnique = (values: string[]): string[] =>
      [...new Set(values)].sort((a, b) => a.localeCompare(b, 'fr', { numeric: true, sensitivity: 'base' }));

    this.fillFilterOptions(
      'ecu',
      sortedUnique(rows.map((row) => row.ecu))
        .filter((value) => value !== '')
        .map((value) => [value, value]),
    );
    this.fillFilterOptions(
      'did',
      sortedUnique(rows.map((row) => row.did))
        .filter((value) => value !== '')
        .map((value) => [value, value]),
    );
    this.fillFilterOptions(
      'parameterKey',
      series.parameters.map((parameter) => [
        parameter.key,
        `${parameter.name} (${parameter.ecu}/${parameter.did})`,
      ]),
    );

    const rawValues = [...new Set(rows.map((row) => row.rawValue))];
    rawValues.sort((a, b) => {
      if (a === '') return 1;
      if (b === '') return -1;
      const na = Number(a);
      const nb = Number(b);
      if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
      return a.localeCompare(b, 'fr', { numeric: true });
    });
    this.fillFilterOptions(
      'rawValue',
      rawValues.map((value) => [value === '' ? EMPTY_FILTER : value, value === '' ? '—' : value]),
    );

    const compareHex = (a: string, b: string): number => {
      if (a === '') return 1;
      if (b === '') return -1;
      try {
        const ba = BigInt(`0x${a.slice(2)}`);
        const bb = BigInt(`0x${b.slice(2)}`);
        return ba < bb ? -1 : ba > bb ? 1 : 0;
      } catch {
        return a.localeCompare(b, 'fr', { numeric: true });
      }
    };
    const hexValues = [...new Set(rows.map((row) => decimalToHex(row.rawValue)))].sort(compareHex);
    this.fillFilterOptions(
      'hex',
      hexValues.map((value) => [value === '' ? EMPTY_FILTER : value, value === '' ? '—' : value]),
    );

    this.rebuildComputedFilterOptions();
    this.rebuildUnitFilterOptions();
  }

  private rebuildUnitFilterOptions(): void {
    const series = this.series;
    if (!series) return;
    const values = new Map<string, string>();
    for (const parameter of series.parameters) {
      const unit = (this.units.get(parameter.key) ?? '').trim();
      const value = unit === '' ? EMPTY_FILTER : unit;
      if (!values.has(value)) values.set(value, unit === '' ? '—' : unit);
    }
    const entries = [...values.entries()].sort((a, b) => {
      if (a[0] === EMPTY_FILTER) return 1;
      if (b[0] === EMPTY_FILTER) return -1;
      return a[1].localeCompare(b[1], 'fr', { numeric: true, sensitivity: 'base' });
    });
    this.fillFilterOptions('unit', entries);
  }

  private rebuildComputedFilterOptions(): void {
    const series = this.series;
    if (!series) return;
    const hasAnyFormula = series.parameters.some(
      (parameter) => (this.formulas.get(parameter.key) ?? '').trim() !== '',
    );
    if (!hasAnyFormula) {
      this.fillFilterOptions('computed', []);
      return;
    }
    const values = new Map<string, string>();
    for (const row of series.rows) {
      const text = this.computeCell(this.formulas.get(row.parameterKey) ?? '', row).text;
      const value = text === '' ? EMPTY_FILTER : text;
      if (!values.has(value)) values.set(value, text === '' ? '—' : text);
    }
    const entries = [...values.entries()].sort((a, b) => {
      if (a[0] === EMPTY_FILTER) return 1;
      if (b[0] === EMPTY_FILTER) return -1;
      const na = Number(a[0].replace(',', '.'));
      const nb = Number(b[0].replace(',', '.'));
      if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
      return a[1].localeCompare(b[1], 'fr', { numeric: true });
    });
    this.fillFilterOptions('computed', entries);
  }

  private updateStats(): void {
    const series = this.series;
    if (!series) return;
    const durationSec = series.durationMs / 1000;
    this.statFileName.textContent = series.fileName;
    this.statFileName.title = series.fileName;
    this.statFileSize.textContent =
      series.fileSize != null ? formatFileSize(series.fileSize) : '—';
    this.statRows.textContent = String(series.rows.length);
    this.statParams.textContent = String(series.parameters.length);
    const rate = durationSec > 0 ? series.rows.length / durationSec : 0;
    this.statRate.textContent = `${rate.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} /s`;
    this.statDuration.textContent = formatClock(durationSec);
    const track = this.player.track;
    this.statAudioName.textContent = track ? track.name : 'Aucun audio';
    this.statAudioName.title = track ? track.name : '';
    this.statAudioSize.textContent = track ? formatFileSize(track.size) : '—';
    this.statAudio.textContent = track ? formatClock(track.duration) : '—';
  }

  private renderWarnings(warnings: string[]): void {
    if (warnings.length === 0) {
      this.warningsEl.classList.add('hidden');
      this.warningsEl.replaceChildren();
      return;
    }
    this.warningsEl.classList.remove('hidden');
    this.warningsEl.innerHTML = warnings.map((warning) => `<div>${escapeHtml(warning)}</div>`).join('');
  }

  private updateAudioHeader(): void {
    const hasAudio = !!this.player.track;
    this.playBtn.disabled = false;
    this.transcribeBtn.disabled = !hasAudio || this.transcribing;
    this.audioPanel.classList.toggle('hidden', !hasAudio);
    this.playbackHintEl.classList.toggle('hidden', hasAudio);
    this.audioStatsBlock.classList.toggle('hidden', !hasAudio);
    this.datasetRow.classList.toggle('has-audio', hasAudio);
    if (!hasAudio && !this.timelinePlaying) this.playBtn.classList.remove('playing');
    this.updateSyncPanels();
  }

  private updateSyncPanels(): void {
    const hasAudio = !!this.player.track;
    const hasGpx = this.gpx != null;
    this.syncPanel.classList.toggle('hidden', !(hasAudio || hasGpx));
    this.audioSyncSection.classList.toggle('hidden', !hasAudio);
    this.gpsSyncSection.classList.toggle('hidden', !hasGpx);
    this.exportSyncBtn.disabled = !(hasAudio || hasGpx);
  }

  private setAnalysisSectionCollapsed(
    kind: AnalysisSectionKind,
    collapsed: boolean,
  ): void {
    const isTranscript = kind === 'transcript';
    const button = isTranscript ? this.transcriptToggleBtn : this.interpretationToggleBtn;
    const body = isTranscript ? this.transcriptBody : this.interpretationBody;
    body.classList.toggle('hidden', collapsed);
    button.setAttribute('aria-expanded', String(!collapsed));
    const icon = button.querySelector<HTMLElement>('.analysis-collapse-icon');
    if (icon) icon.textContent = collapsed ? '+' : '−';
    const sectionLabel = isTranscript ? 'Transcription' : 'Interprétation';
    const action = collapsed ? 'Déplier' : 'Replier';
    button.title = `${action} la section ${sectionLabel}`;
    button.setAttribute('aria-label', button.title);
  }

  private toggleAnalysisSection(kind: AnalysisSectionKind): void {
    const body = kind === 'transcript' ? this.transcriptBody : this.interpretationBody;
    this.setAnalysisSectionCollapsed(kind, !body.classList.contains('hidden'));
  }

  private setSyncSectionCollapsed(kind: 'audio' | 'gps', collapsed: boolean): void {
    const section = kind === 'audio' ? this.audioSyncSection : this.gpsSyncSection;
    const button = section.querySelector<HTMLButtonElement>('.analysis-collapse-toggle');
    const body = section.querySelector<HTMLElement>('.analysis-section-body');
    if (!button || !body) return;
    body.classList.toggle('hidden', collapsed);
    button.setAttribute('aria-expanded', String(!collapsed));
    const icon = button.querySelector<HTMLElement>('.analysis-collapse-icon');
    if (icon) icon.textContent = collapsed ? '+' : '−';
    const label = kind === 'audio' ? 'Synchro Data – Audio' : 'Synchro Data – GPS';
    const action = collapsed ? 'Déplier' : 'Replier';
    button.title = `${action} ${label}`;
    button.setAttribute('aria-label', `${action} ${label}`);
  }

  private toggleSyncSection(kind: 'audio' | 'gps'): void {
    const section = kind === 'audio' ? this.audioSyncSection : this.gpsSyncSection;
    const body = section.querySelector<HTMLElement>('.analysis-section-body');
    if (!body) return;
    this.setSyncSectionCollapsed(kind, !body.classList.contains('hidden'));
  }

  private resizeInterpretation(): void {
    const element = this.interpretationEl;
    element.style.height = 'auto';
    element.style.height = `${Math.max(120, element.scrollHeight)}px`;
  }

  private resetInterpretation(): void {
    this.currentInterpretation = '';
    this.interpretationEl.value = '';
    this.interpretationEl.style.height = '';
    this.interpretationWrap.classList.add('hidden');
    this.interpretationStatusEl.textContent = '';
    this.interpretationStatusEl.classList.add('hidden');
    this.interpretationSynthesisEl.classList.add('hidden');
    this.interpretationSynthesisEl.replaceChildren();
    this.exportInterpretationBtn.disabled = true;
  }

  private seekFromInterpretationClick(event: MouseEvent): void {
    const element = this.interpretationEl;
    const style = getComputedStyle(element);
    const lineHeight = Number.parseFloat(style.lineHeight) || 17;
    const paddingTop = Number.parseFloat(style.paddingTop) || 0;
    const rect = element.getBoundingClientRect();
    const offsetY = event.clientY - rect.top + element.scrollTop - paddingTop;
    const lineIndex = Math.max(0, Math.floor(offsetY / lineHeight));
    const line = element.value.split('\n')[lineIndex] ?? '';
    const match =
      /^\s*(?:[-·]\s*)?(\d{2}):(\d{2})(?:\.(\d{1,3}))?/.exec(line) ??
      /\b(\d{2}):(\d{2})\.(\d{3})\b/.exec(line);
    if (!match) return;
    const minutes = Number(match[1]);
    const seconds = Number(match[2]);
    const millis = match[3] ? Number(match[3].padEnd(3, '0')) : 0;
    const timeSec = minutes * 60 + seconds + millis / 1000;
    if (Number.isFinite(timeSec)) this.seekToMaster(timeSec);
  }

  private renderInterpretationSynthesis(result: InterpretationResult): void {
    const container = this.interpretationSynthesisEl;
    container.replaceChildren();
    const high = result.matches.filter((match) => match.confidence === 'high').length;
    const medium = result.matches.filter((match) => match.confidence === 'medium').length;
    const low = result.matches.filter((match) => match.confidence === 'low').length;
    const unmatched = result.tableRows.filter(
      (row) => !row.matched && !row.negated,
    ).length;

    const summary = document.createElement('div');
    summary.className = 'interp-summary';
    const chip = (text: string, className: string): HTMLElement => {
      const span = document.createElement('span');
      span.className = `interp-chip ${className}`;
      span.textContent = text;
      return span;
    };
    summary.append(
      chip(`${result.matches.length} association(s)`, 'neutral'),
      chip(`${high} confiance élevée`, 'high'),
      chip(`${medium} moyenne`, 'medium'),
      chip(`${low} faible`, 'low'),
    );
    if (unmatched > 0) summary.append(chip(`${unmatched} non associée(s)`, 'warn'));
    if (result.unexplainedTransitions.length > 0) {
      summary.append(
        chip(`${result.unexplainedTransitions.length} changement(s) sans annonce`, 'warn'),
      );
    }
    container.append(summary);

    const list = document.createElement('div');
    list.className = 'interp-list';
    const confidenceBadge = (confidence: MatchConfidence | null): string =>
      confidence === 'high'
        ? 'élevée'
        : confidence === 'medium'
          ? 'moyenne'
          : confidence === 'low'
            ? 'faible'
            : 'à vérifier';

    for (const row of result.tableRows) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'interp-row';
      button.dataset.interpretationTime = String(row.actionTimeSec);
      if (row.negated) button.classList.add('negated');
      else if (!row.matched) button.classList.add('unmatched');
      else button.classList.add(`confidence-${row.confidence ?? 'low'}`);
      const time = document.createElement('span');
      time.className = 'interp-row-time mono';
      time.textContent = formatClock(row.actionTimeSec);
      const action = document.createElement('span');
      action.className = 'interp-row-action';
      action.textContent = row.actionLabel;
      const body = document.createElement('span');
      body.className = 'interp-row-body';
      const text = document.createElement('span');
      text.className = 'interp-row-text';
      text.textContent = row.segmentText;
      const detail = document.createElement('span');
      detail.className = 'interp-row-detail';
      if (row.negated) {
        detail.textContent = 'Négation détectée — écartée';
      } else if (row.matched && row.reactionTimeSec != null) {
        const delta = row.deltaSec != null ? ` · ${row.deltaSec >= 0 ? '+' : ''}${row.deltaSec.toFixed(2).replace('.', ',')} s` : '';
        detail.textContent = `→ ${formatClock(row.reactionTimeSec)} ${row.parameterLabel} · ${confidenceBadge(row.confidence)}${delta}`;
      } else {
        detail.textContent = 'Aucune transition correspondante — à vérifier';
      }
      if (row.gpsContext) {
        const gps = document.createElement('span');
        gps.className = 'interp-row-gps';
        gps.textContent = row.gpsContext;
        body.append(text, detail, gps);
      } else {
        body.append(text, detail);
      }
      button.append(time, action, body);
      list.append(button);
    }

    for (const transition of result.unexplainedTransitions) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'interp-row unmatched';
      button.dataset.interpretationTime = String(transition.timeSec);
      const time = document.createElement('span');
      time.className = 'interp-row-time mono';
      time.textContent = formatClock(transition.timeSec);
      const action = document.createElement('span');
      action.className = 'interp-row-action warn';
      action.textContent = 'NON EXPLIQUÉ';
      const body = document.createElement('span');
      body.className = 'interp-row-body';
      const text = document.createElement('span');
      text.className = 'interp-row-text';
      text.textContent = `${transition.parameterLabel} : ${transition.from} → ${transition.to}`;
      const detail = document.createElement('span');
      detail.className = 'interp-row-detail';
      detail.textContent = 'Changement sans annonce du transcript — à vérifier';
      body.append(text, detail);
      button.append(time, action, body);
      list.append(button);
    }

    if (list.childElementCount > 0) container.append(list);
    container.classList.remove('hidden');
  }

  private resetTranscript(): void {
    const hadTranscript = this.currentTranscript.length > 0;
    this.currentTranscript = [];
    this.transcriptTimeEls = [];
    this.transcriptRowEls = [];
    this.activeTranscriptIndex = -1;
    this.transcriptSearchWrap.classList.add('hidden');
    this.transcriptSearchInput.value = '';
    this.transcriptSearchCountEl.textContent = '';
    this.transcriptEl.replaceChildren();
    this.transcriptEl.classList.add('hidden');
    this.exportTranscriptBtn.disabled = true;
    if (hadTranscript) this.resetInterpretation();
    this.hideTranscriptProgress();
    this.transcriptStatusEl.classList.remove('error');
    this.transcriptStatusEl.textContent = this.player.track
      ? 'Transcription locale avec Whisper (le modèle est téléchargé une seule fois puis mis en cache).'
      : 'Chargez un fichier audio pour lancer la transcription.';
  }

  setInterpretationFile(fileName: string, content: string): boolean {
    const text = content.replace(/^\uFEFF/, '').trim();
    if (!text) return false;
    this.currentInterpretation = text;
    this.interpretationEl.value = text;
    this.interpretationSynthesisEl.classList.add('hidden');
    this.interpretationSynthesisEl.replaceChildren();
    this.interpretationWrap.classList.remove('hidden');
    this.interpretationStatusEl.textContent = '';
    this.interpretationStatusEl.classList.add('hidden');
    this.exportInterpretationBtn.disabled = false;
    this.interpretationEl.title = `${fileName} — cliquez sur une ligne horodatée pour positionner la lecture et la carte GPS`;
    this.setAnalysisSectionCollapsed('interpretation', false);
    this.resizeInterpretation();
    return true;
  }

  setTranscriptFile(fileName: string, content: string): boolean {
    const segments = parseTranscriptText(content);
    if (segments.length === 0) return false;
    this.renderTranscriptSegments(segments);
    this.hideTranscriptProgress();
    this.transcriptStatusEl.classList.remove('error');
    this.transcriptStatusEl.textContent = `Transcript importé : ${fileName} · ${segments.length} séquence(s).`;
    return true;
  }

  private renderTranscriptSegments(segments: TranscriptSegment[]): void {
    this.resetInterpretation();
    this.currentTranscript = segments.map((segment) => ({ ...segment }));
    this.transcriptTimeEls = [];
    this.transcriptRowEls = [];
    this.activeTranscriptIndex = -1;
    this.transcriptSearchInput.value = '';
    this.transcriptSearchCountEl.textContent = '';
    const fragment = document.createDocumentFragment();
    segments.forEach((segment, index) => {
      const row = document.createElement('div');
      row.className = 'transcript-segment';
      row.dataset.segmentIndex = String(index);
      const time = document.createElement('button');
      time.type = 'button';
      time.className = 'transcript-time mono';
      time.textContent = this.transcriptTimeLabel(segment.startSec);
      time.title = 'Aller à cette séquence';
      this.transcriptTimeEls.push(time);
      this.transcriptRowEls.push(row);
      const text = document.createElement('textarea');
      text.className = 'transcript-text';
      text.rows = 1;
      text.spellcheck = false;
      text.value = segment.text;
      text.setAttribute('aria-label', `Séquence à ${time.textContent}`);
      const resize = () => {
        text.style.height = 'auto';
        text.style.height = `${text.scrollHeight}px`;
      };
      text.addEventListener('input', () => {
        resize();
        if (this.currentTranscript[index]) this.currentTranscript[index].text = text.value;
        this.filterTranscriptSearch();
        this.resetInterpretation();
      });
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'transcript-delete';
      remove.innerHTML = ICONS.close;
      remove.title = 'Supprimer cette séquence';
      remove.setAttribute('aria-label', `Supprimer la séquence à ${time.textContent}`);
      row.append(time, text, remove);
      fragment.appendChild(row);
      requestAnimationFrame(resize);
    });
    this.transcriptEl.replaceChildren(fragment);
    this.transcriptEl.classList.remove('hidden');
    this.transcriptSearchWrap.classList.remove('hidden');
    this.exportTranscriptBtn.disabled = segments.length === 0;
    this.setAnalysisSectionCollapsed('transcript', false);
    this.updateActiveTranscriptSegment();
  }

  private deleteTranscriptSegment(row: HTMLElement): void {
    const index = this.transcriptRowEls.indexOf(row);
    if (index < 0) return;
    this.currentTranscript.splice(index, 1);
    this.transcriptRowEls.splice(index, 1);
    this.transcriptTimeEls.splice(index, 1);
    row.remove();
    this.transcriptRowEls.forEach((remaining, position) => {
      remaining.dataset.segmentIndex = String(position);
    });
    this.activeTranscriptIndex = -1;
    this.resetInterpretation();
    this.updateActiveTranscriptSegment();
    this.filterTranscriptSearch();
    this.exportTranscriptBtn.disabled = this.currentTranscript.length === 0;
    if (this.currentTranscript.length === 0) {
      this.transcriptEl.classList.add('hidden');
      this.transcriptSearchWrap.classList.add('hidden');
      this.transcriptSearchInput.value = '';
      this.transcriptSearchCountEl.textContent = '';
    }
  }

  private filterTranscriptSearch(): void {
    const query = this.transcriptSearchInput.value.trim().toLowerCase();
    let visible = 0;
    this.transcriptRowEls.forEach((row, index) => {
      const segment = this.currentTranscript[index];
      if (!segment) return;
      const text = row.querySelector<HTMLTextAreaElement>('.transcript-text')?.value ?? segment.text;
      const matches = !query || text.toLowerCase().includes(query);
      row.classList.toggle('hidden', !matches);
      if (matches) visible++;
    });
    this.transcriptSearchCountEl.textContent = query
      ? `${visible} / ${this.currentTranscript.length}`
      : '';
    if (query && visible === 0) {
      this.transcriptSearchCountEl.textContent = 'Aucune séquence';
    }
  }

  private updateActiveTranscriptSegment(): void {
    if (this.currentTranscript.length === 0) return;
    const starts = this.currentTranscript.map((segment) =>
      this.player.track ? segment.startSec - this.offsetSec : segment.startSec,
    );
    let active = -1;
    for (let index = 0; index < starts.length; index++) {
      if (starts[index] <= this.masterSec + 0.05) active = index;
    }
    if (active === this.activeTranscriptIndex) return;
    this.activeTranscriptIndex = active;
    this.transcriptRowEls.forEach((row, index) => {
      row.classList.toggle('active', index === active);
    });
  }

  private seekTranscriptSegment(index: number): void {
    const segment = this.currentTranscript[index];
    if (!segment) return;
    const rel = this.player.track ? segment.startSec - this.offsetSec : segment.startSec;
    this.seekToMaster(rel);
  }

  private collectTranscriptLines(): string[] {
    return [...this.transcriptEl.querySelectorAll<HTMLElement>('.transcript-segment')]
      .map((row) => {
        const time = row.querySelector<HTMLElement>('.transcript-time')?.textContent?.trim() ?? '';
        const text = row.querySelector<HTMLTextAreaElement>('.transcript-text')?.value.trim() ?? '';
        if (!text) return '';
        return time ? `${time} — ${text}` : text;
      })
      .filter((line) => line.length > 0);
  }

  private async runAnalysis(): Promise<void> {
    if (!this.series || this.transcribing) return;
    const button = this.analyseBtn;
    const previousLabel = button.textContent ?? 'Analyser';
    button.disabled = true;
    button.textContent = 'Analyse…';
    if (this.player.track) this.setAnalysisSectionCollapsed('transcript', false);
    this.setAnalysisSectionCollapsed('interpretation', false);
    try {
      if (this.player.track) {
        try {
          await this.transcribeAudio();
        } catch (error) {
          const message = error instanceof Error ? error.message : 'échec de la transcription.';
          this.callbacks.onToast(`Transcription : ${message}`, 'error');
        }
      }
      if (this.destroyed) return;
      this.interpretTest(false, true);
      this.callbacks.onToast('Analyse terminée : transcription et interprétation.', 'success');
    } finally {
      button.textContent = previousLabel;
      button.disabled = !this.series;
    }
  }

  private interpretTest(notify = true, scroll = false): void {
    const series = this.series;
    if (!series) {
      this.callbacks.onToast('Aucune donnée à interpréter.', 'error');
      return;
    }
    const started = performance.now();
    const vehicle = loadVehicleSettings();
    const ecus = vehicle.ecuFileContent ? parseEcus(vehicle.ecuFileContent) : [];
    const formulas = Object.fromEntries(this.formulas);
    const units = Object.fromEntries(this.units);
    const result = buildInterpretation(series, this.transcriptForAnalysis(), {
      vehicle,
      ecus,
      formulas,
      units,
      gps: this.gpx
        ? { fileName: this.gpx.name, track: this.gpx.track, offsetSec: this.gpxOffsetSec }
        : null,
      audioOffsetSec: this.player.track ? this.offsetSec : undefined,
      objectDictionary: loadCustomObjectDictionary(),
    });
    const elapsed = (performance.now() - started) / 1000;
    const durationLabel = this.formatOperationDuration(elapsed);
    this.currentInterpretation = result.text;
    this.interpretationEl.value = result.text;
    this.renderInterpretationSynthesis(result);
    this.interpretationWrap.classList.remove('hidden');
    this.interpretationStatusEl.textContent = `Interprétation terminée · ${durationLabel}.`;
    this.interpretationStatusEl.classList.remove('hidden');
    this.exportInterpretationBtn.disabled = false;
    this.setAnalysisSectionCollapsed('interpretation', false);
    this.resizeInterpretation();
    if (notify) this.callbacks.onToast(`Interprétation générée · ${durationLabel}.`, 'success');
    if (scroll) {
      requestAnimationFrame(() => {
        this.interpretationWrap.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
    }
  }

  private openPdfDialog(): void {
    if (!this.series) return;
    const inputs = [
      ...this.pdfDialogEl.querySelectorAll<HTMLInputElement>('[data-pdf-option]'),
    ];
    const hasGps = this.gpx != null;
    const hasTranscript = this.currentTranscript.length > 0;
    for (const input of inputs) {
      const option = input.dataset.pdfOption;
      const disabled =
        (option === 'gps' && !hasGps) ||
        (option === 'transcript' && !hasTranscript);
      input.disabled = disabled;
      input.checked = !disabled;
      const card = input.closest<HTMLElement>('.pdf-option');
      card?.classList.toggle('disabled', disabled);
      const hint = card?.querySelector<HTMLElement>('small');
      if (hint) {
        const base = hint.dataset.pdfHint ?? hint.textContent ?? '';
        hint.dataset.pdfHint = base;
        if (option === 'gps' && !hasGps) hint.textContent = 'Aucun fichier GPX chargé';
        else if (option === 'transcript' && !hasTranscript) {
          hint.textContent = 'Aucun transcript chargé';
        } else {
          hint.textContent = base;
        }
      }
    }
    const note = this.pdfDialogEl.querySelector<HTMLElement>('[data-pdf-options-note]');
    if (note) {
      note.textContent =
        'Les sections Véhicule, Fichiers analysés et Calculateurs concernés sont toujours incluses. ' +
        'Les options sans contenu disponible sont désactivées.';
    }
    this.pdfDialogEl.classList.remove('hidden');
    const firstEnabled = inputs.find((input) => !input.disabled);
    const confirm = this.pdfDialogEl.querySelector<HTMLButtonElement>(
      '[data-pdf-dialog-confirm]',
    );
    (firstEnabled ?? confirm)?.focus();
  }

  private closePdfDialog(): void {
    this.pdfDialogEl.classList.add('hidden');
  }

  private confirmPdfDialog(): void {
    const sections: PdfReportSections = {
      gps: false,
      transcript: false,
      interpretation: false,
      measures: false,
      charts: false,
    };
    for (const input of this.pdfDialogEl.querySelectorAll<HTMLInputElement>(
      '[data-pdf-option]',
    )) {
      const key = input.dataset.pdfOption as keyof PdfReportSections | undefined;
      if (key && key in sections) sections[key] = input.checked;
    }
    this.closePdfDialog();
    void this.exportPdfReport(sections);
  }

  private async exportPdfReport(sections: PdfReportSections): Promise<void> {
    const series = this.series;
    if (!series) return;
    const fileName = `${series.fileName.replace(/\.csv$/i, '')}_Rapport.pdf`;
    // Ouvre le sélecteur natif avant les étapes asynchrones pour conserver le geste utilisateur.
    const destinationPromise = requestSaveDestination(fileName);
    const button = this.exportPdfBtn;
    const previousLabel = button.textContent ?? 'PDF';
    button.disabled = true;
    button.textContent = 'PDF…';
    try {
      let destination: SaveDestination | null = null;
      if (destinationPromise) {
        try {
          destination = await destinationPromise;
        } catch (error) {
          const message = error instanceof Error ? error.message : 'Sélecteur indisponible.';
          this.callbacks.onToast(`Rapport PDF : ${message}`, 'error');
          return;
        }
        if (!destination) return;
      }
      const vehicle = loadVehicleSettings();
      const ecus = vehicle.ecuFileContent ? parseEcus(vehicle.ecuFileContent) : [];
      const formulas = Object.fromEntries(this.formulas);
      const units = Object.fromEntries(this.units);
      const interpretation = buildInterpretation(series, this.transcriptForAnalysis(), {
        vehicle,
        ecus,
        formulas,
        units,
        gps: this.gpx
          ? { fileName: this.gpx.name, track: this.gpx.track, offsetSec: this.gpxOffsetSec }
          : null,
        audioOffsetSec: this.player.track ? this.offsetSec : undefined,
        objectDictionary: loadCustomObjectDictionary(),
      });
      const interpretationText = this.currentInterpretation.trim()
        ? this.currentInterpretation
        : interpretation.text;
      const transcript = this.currentTranscript.map((segment) => ({
        time: this.transcriptTimeLabel(segment.startSec),
        text: segment.text,
      }));
      const track = this.player.track;
      let audio: { name: string; durationSec: number; peaks: Float32Array | null } | null = null;
      if (track) {
        let peaks = this.audioPeaks;
        if (!peaks) {
          try {
            const decoded = await decodeAudioPeaks(track.file);
            peaks = decoded.peaks;
          } catch {
            peaks = null;
          }
        }
        audio = {
          name: track.name,
          durationSec: this.player.duration || track.duration,
          peaks,
        };
      }
      const gpsMapPng =
        this.gpx && this.gpsMap ? await this.gpsMap.capturePng() : null;
      const bytes = await buildPdfReport({
        series,
        interpretation,
        interpretationText,
        transcript,
        vehicle,
        ecus,
        formulas,
        units,
        rawKeys: new Set(this.rawKeys),
        calcKeys: new Set(this.calcKeys),
        audio,
        sections,
        gpx: this.gpx
          ? { fileName: this.gpx.name, track: this.gpx.track, mapPng: gpsMapPng }
          : null,
      });
      const result = destination
        ? await destination.write(bytes)
        : await saveBytesWithPicker({
            fileName,
            bytes,
            description: 'Rapport PDF',
            accept: { 'application/pdf': ['.pdf'] },
            mimeType: 'application/pdf',
          });
      if (!result) return;
      this.callbacks.onToast(
        result.direct
          ? `Rapport PDF enregistré : ${result.name}`
          : `Rapport PDF : ${result.name}.`,
        'success',
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Échec de la génération.';
      this.callbacks.onToast(`Rapport PDF : ${message}`, 'error');
    } finally {
      button.textContent = previousLabel;
      button.disabled = !this.series;
    }
  }

  private async exportInterpretation(): Promise<void> {
    const series = this.series;
    if (!series || !this.currentInterpretation.trim()) {
      this.callbacks.onToast('Aucune interprétation à exporter.', 'error');
      return;
    }
    const fileName = `${series.fileName.replace(/\.csv$/i, '')}_Interpretation.txt`;
    try {
      const result = await saveTextWithPicker({
        fileName,
        content: `${this.currentInterpretation}\n`,
        description: "Rapport d'analyse",
        accept: { 'text/plain': ['.txt'] },
        mimeType: 'text/plain;charset=utf-8',
      });
      if (!result) return;
      this.callbacks.onToast(
        result.direct
          ? `Interprétation enregistrée : ${result.name}`
          : `Interprétation exportée : ${result.name}.`,
        'success',
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : "Échec de l'enregistrement.";
      this.callbacks.onToast(`Export interprétation : ${message}`, 'error');
    }
  }

  private async exportTranscript(): Promise<void> {
    const series = this.series;
    if (!series) return;
    const lines = this.collectTranscriptLines();
    if (lines.length === 0) {
      this.callbacks.onToast('Aucun transcript à exporter.', 'error');
      return;
    }
    const sourceName = this.player.track?.name || series.fileName;
    const fileName = `${sourceName.replace(/\.[^.]+$/, '')}_Transcription.txt`;
    const content = `${lines.join('\n')}\n`;
    try {
      const result = await saveTextWithPicker({
        fileName,
        content,
        description: 'Texte',
        accept: { 'text/plain': ['.txt'] },
        mimeType: 'text/plain;charset=utf-8',
      });
      if (!result) return;
      this.callbacks.onToast(
        result.direct
          ? `Transcription enregistrée : ${result.name}`
          : `Transcription exportée : ${result.name}.`,
        'success',
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : "Échec de l'enregistrement.";
      this.callbacks.onToast(`Export transcription : ${message}`, 'error');
    }
  }

  private setTranscriptProgress(
    percent: number | null,
    options: { transcribeStartMs?: number } = {},
  ): void {
    const progress = this.transcriptProgressEl;
    progress.classList.remove('hidden');
    if (percent == null || !Number.isFinite(percent)) {
      progress.classList.add('indeterminate');
      progress.removeAttribute('aria-valuenow');
      progress.setAttribute('aria-valuetext', 'En cours');
      this.transcriptProgressBarEl.style.width = '';
      this.transcriptProgressLabelEl.textContent = '…';
      return;
    }
    const clamped = clamp(Math.round(percent), 0, 100);
    progress.classList.remove('indeterminate');
    progress.setAttribute('aria-valuenow', String(clamped));
    progress.setAttribute('aria-valuetext', `${clamped} %`);
    this.transcriptProgressBarEl.style.width = `${clamped}%`;
    let etaText = '';
    if (
      options.transcribeStartMs != null &&
      clamped >= 3 &&
      clamped < 100
    ) {
      const elapsedSec = Math.max(0, (performance.now() - options.transcribeStartMs) / 1000);
      const remainingSec = (elapsedSec * (100 - clamped)) / clamped;
      if (Number.isFinite(remainingSec) && remainingSec >= 0.5) {
        etaText =
          remainingSec >= 60
            ? ` · ~${Math.ceil(remainingSec / 60)} min`
            : ` · ~${Math.ceil(remainingSec)} s`;
      }
    }
    this.transcriptProgressLabelEl.textContent = `${clamped} %${etaText}`;
  }

  private hideTranscriptProgress(): void {
    this.transcriptProgressEl.classList.add('hidden');
    this.transcriptProgressEl.classList.remove('indeterminate');
    this.transcriptProgressBarEl.style.width = '0%';
    this.transcriptProgressLabelEl.textContent = '0 %';
  }

  private formatOperationDuration(seconds: number): string {
    if (!Number.isFinite(seconds) || seconds < 0) return '—';
    if (seconds < 60) {
      return `${seconds.toFixed(1).replace('.', ',')} s`;
    }
    const total = Math.round(seconds);
    const minutes = Math.floor(total / 60);
    const rest = total % 60;
    return `${minutes} min ${rest.toString().padStart(2, '0')} s`;
  }

  private async transcribeAudio(): Promise<void> {
    const track = this.player.track;
    if (!track || this.transcribing) return;
    const token = this.audioToken;
    const transcriptionStarted = performance.now();
    this.transcribing = true;
    this.transcribeBtn.disabled = true;
    this.transcribeBtn.textContent = 'Transcription…';
    this.transcriptEl.replaceChildren();
    this.transcriptEl.classList.add('hidden');
    this.exportTranscriptBtn.disabled = true;
    this.transcriptStatusEl.classList.remove('error');
    this.transcriptStatusEl.textContent = 'Préparation de l’audio — décodage…';
    this.setTranscriptProgress(null);
    let transcribeStartMs: number | undefined;
    const prepareStarted = performance.now();
    let prepareTimer: number | null = null;
    const stopPrepareTimer = (): void => {
      if (prepareTimer != null) {
        window.clearInterval(prepareTimer);
        prepareTimer = null;
      }
    };
    prepareTimer = window.setInterval(() => {
      if (token !== this.audioToken || this.destroyed) return;
      if (this.transcriptStatusEl.textContent?.startsWith('Préparation de l’audio — décodage')) {
        const elapsed = Math.floor((performance.now() - prepareStarted) / 1000);
        this.transcriptStatusEl.textContent = `Préparation de l’audio — décodage… ${elapsed} s`;
      }
    }, 500);
    try {
      const audio = await decodeAudioForTranscription(track.file, (prepare) => {
        if (token !== this.audioToken || this.destroyed) return;
        if (prepare.phase === 'decode') {
          this.transcriptStatusEl.textContent = 'Préparation de l’audio — décodage…';
          this.setTranscriptProgress(null);
        } else {
          const seconds =
            prepare.percent != null && prepare.durationSec != null
              ? ` · ${Math.floor(prepare.durationSec)} s d’audio`
              : '';
          this.transcriptStatusEl.textContent = `Préparation de l’audio${seconds}`;
          this.setTranscriptProgress(prepare.percent ?? null);
        }
      });
      stopPrepareTimer();
      if (token !== this.audioToken || this.destroyed) return;
      const result = await transcribeAudio(
        audio,
        'french',
        this.transcribeModelSelect.value,
        (progress) => {
          if (token !== this.audioToken || this.destroyed) return;
          this.transcriptStatusEl.textContent = progress.label;
          if (progress.kind === 'transcribe') {
            transcribeStartMs ??= performance.now();
            this.setTranscriptProgress(progress.progress ?? null, { transcribeStartMs });
          } else if (progress.kind === 'model') {
            this.setTranscriptProgress(progress.progress ?? null);
          } else {
            if (progress.label.startsWith('Transcription en cours')) {
              transcribeStartMs ??= performance.now();
            }
            this.setTranscriptProgress(null);
          }
        },
      );
      if (token !== this.audioToken || this.destroyed) return;
      this.hideTranscriptProgress();
      const fallbackText = result.text.replace(/\s+/g, ' ').trim();
      const segments =
        result.segments.length > 0
          ? result.segments
          : fallbackText
            ? [{ startSec: 0, endSec: null, text: fallbackText }]
            : [];
      const elapsed = (performance.now() - transcriptionStarted) / 1000;
      const durationLabel = this.formatOperationDuration(elapsed);
      if (segments.length > 0) {
        this.renderTranscriptSegments(segments);
        this.transcriptStatusEl.textContent = `Transcription terminée · ${segments.length} séquence(s) · ${durationLabel}.`;
      } else {
        this.transcriptStatusEl.textContent = `Aucune parole détectée dans cet audio · ${durationLabel}.`;
      }
    } catch (error) {
      stopPrepareTimer();
      if (token !== this.audioToken || this.destroyed) return;
      this.hideTranscriptProgress();
      const message = error instanceof Error ? error.message : 'Échec de la transcription.';
      this.transcriptStatusEl.classList.add('error');
      this.transcriptStatusEl.textContent = `Erreur : ${message}`;
      this.callbacks.onToast(`Transcription : ${message}`, 'error');
    } finally {
      stopPrepareTimer();
      if (!this.destroyed) {
        if (token === this.audioToken) {
          this.transcribing = false;
          this.transcribeBtn.textContent = 'Transcrire';
          this.transcribeBtn.disabled = !this.player.track;
          this.hideTranscriptProgress();
        } else {
          this.transcribing = false;
          this.transcribeBtn.textContent = 'Transcrire';
          this.transcribeBtn.disabled = !this.player.track;
        }
      }
    }
  }

  private updateSyncUi(): void {
    const hasAudio = !!this.player.track;
    for (const control of this.syncControls) control.disabled = !hasAudio;
    if (document.activeElement !== this.offsetInput) {
      this.offsetInput.value = hasAudio ? String(Math.round(this.offsetSec * 1000)) : '0';
    }
    if (!hasAudio) {
      this.syncHintEl.textContent = '';
    } else if (this.selectedRowIndex == null) {
      this.syncHintEl.textContent =
        'Ajustez l’offset audio avec les boutons ou la saisie directe. ' +
        'L’offset est mémorisé automatiquement pour ce couple CSV + audio.';
    } else {
      const row = this.series?.rows[this.selectedRowIndex];
      const rel = row ? (row.timestampMs - (this.series?.startMs ?? 0)) / 1000 : 0;
      this.syncHintEl.textContent =
        `Ligne #${this.selectedRowIndex + 1} sélectionnée (${formatRelative(rel)}). ` +
        'Ajustez l’offset audio si nécessaire ; il est mémorisé automatiquement pour ce couple CSV + audio.';
    }
  }

  private updateTimeLabels(): void {
    const track = this.player.track;
    if (track) {
      const audioSec = this.player.currentTime;
      this.setText(
        this.timeAudioEl,
        `${formatClock(audioSec)} / ${formatClock(this.player.duration || track.duration)}`,
      );
    } else {
      this.setText(this.timeAudioEl, '—');
    }
  }

  private updatePlayButton(): void {
    const playing = this.isPlaying();
    // Ne pas réécrire le contenu du bouton à chaque frame : remplacer le SVG
    // entre pointerdown et pointerup ferait perdre le clic sur l'icône.
    if (playing === this.lastPlayingState) return;
    this.lastPlayingState = playing;
    this.playBtn.innerHTML = playing ? ICONS.pause : ICONS.play;
    this.playBtn.classList.toggle('playing', playing);
    this.playBtn.title = playing ? 'Pause (Espace)' : 'Lecture (Espace)';
  }

  private syncFromPlayer(): void {
    if (this.destroyed) return;
    const series = this.series;
    if (!series) return;
    const durationSec = series.durationMs / 1000;
    this.masterSec = clamp(this.masterSec, 0, durationSec);
    const track = this.player.track;
    if (track) {
      const audioSec = clamp(
        this.masterSec + this.offsetSec,
        0,
        this.player.duration || track.duration,
      );
      this.waveform.setPlayhead(audioSec);
    } else {
      this.waveform.setPlayhead(null);
    }
    this.chart.setPlayhead(this.masterSec);
    for (const entry of this.unitCharts.values()) entry.chart.setPlayhead(this.masterSec);
    this.updateTimeLabels();
    this.syncGpsPosition();
    this.updateCurrentRow(this.masterSec);
    this.updateActiveTranscriptSegment();
    this.updatePlayButton();
  }

  private updateCurrentRow(relSec: number): void {
    const series = this.series;
    if (!series) return;
    const targetMs = series.startMs + relSec * 1000;
    let nextIndex: number | null = null;
    if (targetMs >= series.startMs) {
      const index = lastIndexAtOrBefore(this.rowTimes, targetMs);
      if (index >= 0) nextIndex = index;
    }
    if (nextIndex === this.currentRowIndex) return;
    this.currentRowIndex = nextIndex;
    this.renderVirtualRows();
    if (nextIndex != null && this.followInput.checked && this.active && this.isPlaying()) {
      const position = this.filteredPosition.get(nextIndex);
      if (position != null) this.scrollToRowPosition(position);
    }
  }

  private handlePlayerEvent(): void {
    if (this.destroyed) return;
    if (this.timelinePlaying && this.active) {
      this.ensureLoop();
    } else {
      this.syncFromPlayer();
    }
  }

  private ensureLoop(): void {
    if (this.rafId != null) return;
    this.lastTickTs = performance.now();
    const tick = () => {
      this.rafId = null;
      if (this.destroyed) return;
      if (!this.timelinePlaying || !this.active) {
        this.syncFromPlayer();
        return;
      }
      const now = performance.now();
      const deltaSec = Math.max(0, (now - this.lastTickTs) / 1000);
      this.lastTickTs = now;
      const durationSec = (this.series?.durationMs ?? 0) / 1000;
      this.masterSec = Math.min(
        durationSec,
        this.masterSec + deltaSec * (Number(this.rateSelect.value) || 1),
      );
      const track = this.player.track;
      if (track) {
        const audioDuration = this.player.duration || track.duration;
        const target = clamp(this.masterSec + this.offsetSec, 0, audioDuration);
        if (!this.player.paused && Math.abs(this.player.currentTime - target) > 0.35) {
          this.player.seek(target);
        }
      }
      if (this.masterSec >= durationSec) {
        this.timelinePlaying = false;
        this.player.pause();
        this.syncFromPlayer();
        return;
      }
      this.syncFromPlayer();
      if (this.timelinePlaying && this.active) {
        this.rafId = requestAnimationFrame(tick);
      }
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private handleChartSeek(relSec: number): void {
    this.seekToMaster(relSec);
  }

  private selectRow(index: number, seek = true): void {
    const series = this.series;
    if (!series) return;
    const row = series.rows[index];
    if (!row) return;
    this.selectedRowIndex = index;
    const rel = (row.timestampMs - series.startMs) / 1000;
    if (seek) this.seekToMaster(rel);
    this.renderVirtualRows();
    this.updateSyncUi();
  }

  private rowMatchesSearch(row: SeriesRow, needle: string): boolean {
    const series = this.series;
    if (!series || needle === '') return true;
    const rel = (row.timestampMs - series.startMs) / 1000;
    const hex = decimalToHex(row.rawValue);
    const formula = this.formulas.get(row.parameterKey) ?? '';
    const computed = this.computeCell(formula, row).text;
    const unit = this.units.get(row.parameterKey) ?? '';
    const haystack = [
      formatRelative(rel),
      formatTimestampLocal(row.timestampMs),
      row.ecu,
      row.ecuName,
      row.did,
      row.parameterName,
      hex,
      row.rawValue,
      formula,
      computed,
      unit,
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(needle);
  }

  private updateFilters(): void {
    const series = this.series;
    if (!series) return;
    const filters = this.columnFilters;
    const search = this.seriesSearchQuery;
    this.filteredRows = series.rows.filter((row) => {
      if (filters.ecu.size > 0 && !filters.ecu.has(row.ecu)) return false;
      if (filters.did.size > 0 && !filters.did.has(row.did)) return false;
      if (filters.parameterKey.size > 0 && !filters.parameterKey.has(row.parameterKey)) return false;
      if (filters.rawValue.size > 0) {
        const value = row.rawValue === '' ? EMPTY_FILTER : row.rawValue;
        if (!filters.rawValue.has(value)) return false;
      }
      if (filters.hex.size > 0) {
        const hex = decimalToHex(row.rawValue);
        const value = hex === '' ? EMPTY_FILTER : hex;
        if (!filters.hex.has(value)) return false;
      }
      if (filters.computed.size > 0) {
        const text = this.computeCell(this.formulas.get(row.parameterKey) ?? '', row).text;
        const value = text === '' ? EMPTY_FILTER : text;
        if (!filters.computed.has(value)) return false;
      }
      if (filters.unit.size > 0) {
        const unit = (this.units.get(row.parameterKey) ?? '').trim();
        const value = unit === '' ? EMPTY_FILTER : unit;
        if (!filters.unit.has(value)) return false;
      }
      if (search !== '' && !this.rowMatchesSearch(row, search)) return false;
      return true;
    });
    this.renderActiveFilters();
    const hasActiveFilters = this.hasActiveColumnFilters();
    this.exportFilteredBtn.disabled =
      !hasActiveFilters || this.filteredRows.length === 0;
    this.exportFilteredBtn.title = hasActiveFilters
      ? `Exporter les ${this.filteredRows.length} mesure(s) affichée(s) après filtres`
      : 'Aucun filtre actif';
    this.updateVisibleTableRows(true);
    // Les filtres du tableau s'appliquent aussi aux graphiques. On ne
    // reconstruit les séries que si des filtres sont ou étaient actifs.
    if (hasActiveFilters || this.chartFiltersActive) {
      this.chartFiltersActive = hasActiveFilters;
      this.applyChartData();
    } else {
      this.chartFiltersActive = false;
    }
  }

  private clearAllFilters(): void {
    if (!this.hasActiveColumnFilters()) return;
    this.seriesSearchInput.value = '';
    this.seriesSearchQuery = '';
    for (const key of Object.keys(this.columnFilters) as ColumnFilterKey[]) {
      this.columnFilters[key].clear();
      this.refreshFilterButton(key);
    }
    if (this.filterPopoverKey != null) this.closeFilterPopover();
    this.updateFilters();
  }

  private renderActiveFilters(): void {
    const chips: HTMLElement[] = [];
    for (const key of Object.keys(this.columnFilters) as ColumnFilterKey[]) {
      const selected = this.columnFilters[key];
      if (selected.size === 0) continue;
      const labelByValue = new Map(this.filterOptions[key]);
      const labels = [...selected].map((value) => labelByValue.get(value) ?? value);
      const display =
        labels.length <= 3
          ? labels.join(', ')
          : `${labels.slice(0, 3).join(', ')} +${labels.length - 3}`;
      const chip = document.createElement('span');
      chip.className = 'active-filter-chip';
      const text = document.createElement('span');
      text.textContent = `${FILTER_TITLES[key]} : ${display}`;
      text.title = `${FILTER_TITLES[key]} : ${labels.join(', ')}`;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'active-filter-remove';
      remove.textContent = '×';
      remove.title = 'Retirer ce filtre';
      remove.dataset.clearFilter = key;
      remove.setAttribute('aria-label', `Retirer le filtre ${FILTER_TITLES[key]}`);
      chip.append(text, remove);
      chips.push(chip);
    }
    if (chips.length === 0) {
      this.activeFiltersEl.classList.add('hidden');
      this.activeFiltersEl.replaceChildren();
      return;
    }
    this.activeFiltersEl.classList.remove('hidden');
    const clearAll = document.createElement('button');
    clearAll.type = 'button';
    clearAll.className = 'btn small active-filters-clear';
    clearAll.dataset.action = 'clear-all-filters';
    clearAll.title = 'Retirer tous les filtres du tableau et des graphiques';
    clearAll.textContent = 'Retirer tous les filtres';
    const scope = document.createElement('span');
    scope.className = 'active-filters-scope';
    scope.textContent = 'Filtres appliqués au tableau et aux courbes des graphiques';
    this.activeFiltersEl.replaceChildren(...chips, clearAll, scope);
  }

  private computeCell(
    formulaText: string,
    row: SeriesRow,
  ): { text: string; error: boolean; title: string } {
    if (formulaText.trim() === '') return { text: '', error: false, title: '' };
    const result = evaluateFormula(formulaText, {
      raw: row.value,
      hex: row.value,
      dataHex: row.dataHex,
    });
    if (!result.ok) return { text: 'Erreur', error: true, title: result.error };
    if (result.value == null) {
      return { text: '—', error: false, title: 'Valeur brute absente pour cette ligne' };
    }
    return { text: formatComputedValue(result.value), error: false, title: '' };
  }

  private applyComputedCell(cell: HTMLElement, formulaText: string, row: SeriesRow): void {
    const computed = this.computeCell(formulaText, row);
    cell.textContent = computed.text;
    cell.classList.toggle('error', computed.error);
    cell.title = computed.title;
  }

  private handleFormulaInput(input: HTMLInputElement): void {
    const series = this.series;
    const parameterKey = input.dataset.formulaKey;
    if (!series || !parameterKey) return;
    const formula = input.value;
    const wasComputed = this.calcKeys.has(parameterKey);
    this.formulas.set(parameterKey, formula);
    const editedRowIndex = Number(input.dataset.rowIndex);
    const editedRow = series.rows[editedRowIndex];
    const probe = editedRow
      ? evaluateFormula(formula, {
          raw: editedRow.value,
          hex: editedRow.value,
          dataHex: editedRow.dataHex,
        })
      : null;
    const syntaxError = probe != null && !probe.ok;
    const errorMessage = probe != null && !probe.ok ? probe.error : '';
    for (const rowEl of this.tableRows.querySelectorAll<HTMLElement>('.table-row.virtual')) {
      if (rowEl.dataset.formulaKey !== parameterKey) continue;
      const rowIndex = Number(rowEl.dataset.rowIndex);
      const row = series.rows[rowIndex];
      if (!row) continue;
      const otherInput = rowEl.querySelector<HTMLInputElement>('.formula-input');
      if (otherInput) {
        if (otherInput !== input) otherInput.value = formula;
        otherInput.classList.toggle('invalid', syntaxError);
        otherInput.title = syntaxError ? errorMessage : '';
      }
      const cell = rowEl.querySelector<HTMLElement>('.computed-cell');
      if (cell) this.applyComputedCell(cell, formula, row);
    }
    this.refreshChipStates();
    if (wasComputed || this.calcKeys.has(parameterKey)) {
      if (this.chartDataTimer != null) window.clearTimeout(this.chartDataTimer);
      this.chartDataTimer = window.setTimeout(() => {
        this.chartDataTimer = null;
        this.applyChartData();
      }, 150);
    }
    if (this.filterTimer != null) window.clearTimeout(this.filterTimer);
    this.filterTimer = window.setTimeout(() => {
      this.filterTimer = null;
      const hadComputedFilter = this.columnFilters.computed.size > 0;
      this.rebuildComputedFilterOptions();
      if (hadComputedFilter || this.columnFilters.computed.size > 0) this.updateFilters();
    }, 200);
    this.scheduleFormulaSave(parameterKey, formula);
  }

  private handleUnitInput(input: HTMLInputElement): void {
    const series = this.series;
    const parameterKey = input.dataset.unitKey;
    if (!series || !parameterKey) return;
    const value = input.value;
    this.units.set(parameterKey, value);
    for (const rowEl of this.tableRows.querySelectorAll<HTMLElement>('.table-row.virtual')) {
      if (rowEl.dataset.formulaKey !== parameterKey) continue;
      const otherInput = rowEl.querySelector<HTMLInputElement>('.unit-input');
      if (otherInput && otherInput !== input) otherInput.value = value;
    }
    if (this.chartDataTimer != null) window.clearTimeout(this.chartDataTimer);
    this.chartDataTimer = window.setTimeout(() => {
      this.chartDataTimer = null;
      this.applyChartData();
    }, 150);
    this.rebuildUnitFilterOptions();
    if (this.columnFilters.unit.size > 0) this.updateFilters();
    this.scheduleUnitSave(parameterKey, value);
  }

  private scheduleUnitSave(parameterKey: string, value: string): void {
    const existing = this.unitSaveTimers.get(parameterKey);
    if (existing != null) window.clearTimeout(existing);
    const timer = window.setTimeout(() => {
      this.unitSaveTimers.delete(parameterKey);
      const storage = getStorage();
      if (!storage) return;
      try {
        storage.setItem(unitStorageKey(parameterKey), value);
      } catch {
        // Stockage indisponible : l'unité reste en mémoire.
      }
    }, 250);
    this.unitSaveTimers.set(parameterKey, timer);
  }

  private showFormulaTooltip(anchor: HTMLElement): void {
    this.formulaTooltipEl.innerHTML = FORMULA_HELP_HTML;
    this.formulaTooltipEl.classList.remove('hidden');
    const rect = anchor.getBoundingClientRect();
    const tipRect = this.formulaTooltipEl.getBoundingClientRect();
    let top = rect.bottom + 8;
    if (top + tipRect.height > window.innerHeight - 8) {
      top = rect.top - tipRect.height - 8;
    }
    let left = rect.left;
    if (left + tipRect.width > window.innerWidth - 8) {
      left = window.innerWidth - tipRect.width - 8;
    }
    left = Math.max(8, left);
    top = Math.max(8, top);
    this.formulaTooltipEl.style.left = `${left}px`;
    this.formulaTooltipEl.style.top = `${top}px`;
  }

  private hideFormulaTooltip(): void {
    this.formulaTooltipEl.classList.add('hidden');
  }

  private scheduleFormulaSave(parameterKey: string, value: string): void {
    const existing = this.formulaSaveTimers.get(parameterKey);
    if (existing != null) window.clearTimeout(existing);
    const timer = window.setTimeout(() => {
      this.formulaSaveTimers.delete(parameterKey);
      const storage = getStorage();
      if (!storage) return;
      try {
        storage.setItem(formulaStorageKey(parameterKey), value);
      } catch {
        // Stockage indisponible : la formule reste en mémoire.
      }
    }, 250);
    this.formulaSaveTimers.set(parameterKey, timer);
  }

  private renderVirtualRows(): void {
    const series = this.series;
    if (!series || this.destroyed) return;
    const activeElement = document.activeElement;
    let restoreFocus: {
      className: string;
      rowIndex: string;
      start: number | null;
      end: number | null;
    } | null = null;
    if (
      activeElement instanceof HTMLInputElement &&
      (activeElement.classList.contains('formula-input') ||
        activeElement.classList.contains('unit-input')) &&
      this.tableRows.contains(activeElement)
    ) {
      restoreFocus = {
        className: activeElement.classList.contains('formula-input')
          ? 'formula-input'
          : 'unit-input',
        rowIndex: activeElement.dataset.rowIndex ?? '',
        start: activeElement.selectionStart,
        end: activeElement.selectionEnd,
      };
    }
    const headerHeight = this.tableHeader.offsetHeight || TABLE_HEADER_FALLBACK;
    const scrollTop = Math.max(0, this.tableScroll.scrollTop - headerHeight);
    const viewHeight = this.tableScroll.clientHeight || 380;
    const start = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - 4);
    const end = Math.min(
      this.visibleTableRows.length,
      Math.ceil((scrollTop + viewHeight) / ROW_HEIGHT) + 4,
    );
    const fragment = document.createDocumentFragment();
    for (let position = start; position < end; position++) {
      const row = this.visibleTableRows[position];
      const rel = (row.timestampMs - series.startMs) / 1000;
      const div = document.createElement('div');
      div.className =
        'table-row virtual' +
        (row.index === this.selectedRowIndex ? ' selected' : '') +
        (row.index === this.currentRowIndex ? ' current' : '');
      div.style.transform = `translateY(${position * ROW_HEIGHT}px)`;
      div.dataset.rowIndex = String(row.index);
      div.dataset.formulaKey = row.parameterKey;
      const hex = decimalToHex(row.rawValue);
      const formula = this.formulas.get(row.parameterKey) ?? '';
      const computed = this.computeCell(formula, row);
      const unit = this.units.get(row.parameterKey) ?? '';
      const checked = this.selectedForDelete.has(row.index) ? ' checked' : '';
      const cellHtml = [
        `<div class="cell mono">${escapeHtml(formatRelative(rel))}</div>`,
        `<div class="cell mono">${escapeHtml(formatTimestampLocal(row.timestampMs))}</div>`,
        `<div class="cell mono">${escapeHtml(row.ecu)}</div>`,
        `<div class="cell ellipsis" title="${escapeHtml(row.ecuName)}">${escapeHtml(row.ecuName || '—')}</div>`,
        `<div class="cell mono">${escapeHtml(row.did)}</div>`,
        `<div class="cell ellipsis" title="${escapeHtml(row.parameterName)}">${escapeHtml(row.parameterName || '—')}</div>`,
        `<div class="cell mono" title="${escapeHtml(hex)}">${escapeHtml(hex || '—')}</div>`,
        `<div class="cell mono right" title="${escapeHtml(row.rawValue)}">${escapeHtml(row.rawValue || '—')}</div>`,
        `<div class="cell formula-cell"><input type="text" class="formula-input${computed.error ? ' invalid' : ''}" value="${escapeHtml(formula)}" placeholder="ex. raw * 0.01" list="formula-presets" data-formula-key="${escapeHtml(row.parameterKey)}" data-row-index="${row.index}" title="${computed.error ? escapeHtml(computed.title) : ''}" aria-label="Formule pour ce couple ECU/DID" spellcheck="false" autocomplete="off" /></div>`,
        `<div class="cell mono right computed-cell${computed.error ? ' error' : ''}"${computed.title ? ` title="${escapeHtml(computed.title)}"` : ''}>${escapeHtml(computed.text)}</div>`,
        `<div class="cell unit-cell"><input type="text" class="unit-input" value="${escapeHtml(unit)}" placeholder="ex. %" data-unit-key="${escapeHtml(row.parameterKey)}" data-row-index="${row.index}" title="Unité associée à ce couple ECU/DID" spellcheck="false" autocomplete="off" /></div>`,
      ];
      const orderedCells = this.seriesColumnOrder
        .map((column) => {
          const html = cellHtml[column];
          return this.hiddenSeriesColumns.has(column)
            ? html.replace(/^<div class="cell/, '<div class="cell column-hidden')
            : html;
        })
        .join('');
      div.innerHTML =
        `<div class="cell select-cell"><input type="checkbox" class="row-select-input" data-row-index="${row.index}"${checked} aria-label="Sélectionner la ligne ${row.index + 1}" /></div>` +
        orderedCells;
      fragment.appendChild(div);
    }
    this.tableRows.replaceChildren(fragment);
    if (restoreFocus) {
      const input = this.tableRows.querySelector<HTMLInputElement>(
        `.${restoreFocus.className}[data-row-index="${restoreFocus.rowIndex}"]`,
      );
      if (input) {
        input.focus({ preventScroll: true });
        if (restoreFocus.start != null && restoreFocus.end != null) {
          try {
            input.setSelectionRange(restoreFocus.start, restoreFocus.end);
          } catch {
            // Ignoré.
          }
        }
      }
    }
  }

  private enterSelectionForRow(index: number): void {
    this.selectionMode = true;
    this.selectedForDelete.add(index);
    this.applySeriesColumnWidths();
    this.renderVirtualRows();
    this.updateSelectionUi();
  }

  private updateSelectionUi(): void {
    const count = this.selectedForDelete.size;
    this.deleteSelectedBtn.classList.toggle('hidden', count === 0);
    this.deleteSelectedBtn.textContent = count > 0 ? `Supprimer (${count})` : 'Supprimer';
    const cancelSelectionBtn = this.container.querySelector<HTMLButtonElement>(
      '[data-action="cancel-selection"]',
    );
    cancelSelectionBtn?.classList.toggle('hidden', !this.selectionMode);
    const selectAll = this.tableHeader.querySelector<HTMLInputElement>('.select-all-input');
    if (selectAll) {
      const visible = this.visibleTableRows;
      const selectedVisible = visible.filter((row) => this.selectedForDelete.has(row.index)).length;
      selectAll.checked = visible.length > 0 && selectedVisible === visible.length;
      selectAll.indeterminate = selectedVisible > 0 && selectedVisible < visible.length;
    }
  }

  private exitSelectionMode(): void {
    this.selectionMode = false;
    this.selectedForDelete.clear();
    this.applySeriesColumnWidths();
    this.renderVirtualRows();
    this.updateSelectionUi();
  }

  private openDeleteSelectionDialog(): void {
    const series = this.series;
    if (!series) return;
    const indexes = [...this.selectedForDelete]
      .filter((index) => index >= 0 && index < series.rows.length)
      .sort((a, b) => a - b);
    if (indexes.length === 0) return;
    this.pendingDeleteIndexes = indexes;
    const onlyRow = series.rows.length <= 1 || indexes.length >= series.rows.length;
    const dialogTitle = this.dialogEl.querySelector<HTMLElement>('#delete-dialog-title');
    if (dialogTitle) {
      dialogTitle.textContent =
        indexes.length === 1 ? 'Supprimer la ligne' : `Supprimer ${indexes.length} lignes`;
    }
    let fields: Array<[string, string]> = [];
    if (indexes.length === 1) {
      const row = series.rows[indexes[0]];
      const hex = decimalToHex(row.rawValue);
      const formula = this.formulas.get(row.parameterKey) ?? '';
      const computed = this.computeCell(formula, row);
      const unit = (this.units.get(row.parameterKey) ?? '').trim();
      const computedText = computed.text ? `${computed.text}${unit ? ` ${unit}` : ''}` : '—';
      const rel = (row.timestampMs - series.startMs) / 1000;
      fields = [
        ['Ligne', `#${row.index + 1}`],
        ['Temps relatif', formatRelative(rel)],
        ['Horodatage', formatTimestampLocal(row.timestampMs)],
        ['ECU (0x)', row.ecu],
        ['Nom ECU', row.ecuName || '—'],
        ['DID (0x)', row.did],
        ['Nom DID', row.parameterName || '—'],
        ['Data brute (0x)', hex || '—'],
        ['Data brute (0d)', row.rawValue || '—'],
        ['Data calculé', computedText],
      ];
    } else {
      fields = [
        ['Mesures sélectionnées', String(indexes.length)],
        ['Première ligne', `#${indexes[0] + 1}`],
        ['Dernière ligne', `#${indexes[indexes.length - 1] + 1}`],
      ];
    }
    this.dialogBodyEl.innerHTML =
      '<div class="dialog-grid">' +
      fields
        .map(
          ([label, value]) =>
            `<div class="detail-item"><span class="detail-label">${escapeHtml(label)}</span>` +
            `<span class="detail-value mono">${escapeHtml(value)}</span></div>`,
        )
        .join('') +
      '</div>' +
      (onlyRow
        ? '<div class="dialog-note">Impossible de supprimer toutes les mesures de la capture.</div>'
        : `<div class="dialog-note">La suppression retire ${indexes.length === 1 ? 'cette mesure' : `ces ${indexes.length} mesures`} du tableau, du graphique et des calculs (les fichiers importés ne sont pas modifiés).</div>`);
    this.dialogConfirmBtn.disabled = onlyRow;
    this.dialogConfirmBtn.textContent = onlyRow
      ? 'Suppression impossible'
      : indexes.length === 1
        ? 'Supprimer la ligne'
        : `Supprimer ${indexes.length} lignes`;
    this.dialogEl.classList.remove('hidden');
    this.dialogCancelBtn.focus();
  }

  private closeDeleteDialog(): void {
    this.pendingDeleteIndexes = null;
    this.dialogEl.classList.add('hidden');
  }

  private confirmDeleteRows(): void {
    const indexes = this.pendingDeleteIndexes;
    this.closeDeleteDialog();
    if (indexes && indexes.length > 0) this.deleteRows(indexes);
  }

  private deleteRows(indexes: number[]): void {
    const series = this.series;
    if (!series) return;
    const oldDomain = this.domain;
    const wasFull =
      Math.abs(this.viewport.start - oldDomain.start) < 1e-6 &&
      Math.abs(this.viewport.end - oldDomain.end) < 1e-6;
    const updated = removeSeriesRows(series, indexes);
    if (updated === series) {
      this.callbacks.onToast('Suppression impossible pour cette sélection.', 'error');
      return;
    }
    const deletedCount = series.rows.length - updated.rows.length;
    this.series = updated;
    this.rowTimes = updated.rows.map((row) => row.timestampMs);
    this.selectedRowIndex = null;
    this.currentRowIndex = null;
    this.selectionMode = false;
    this.selectedForDelete.clear();
    this.applySeriesColumnWidths();
    this.buildChips();
    this.buildFilterOptions();
    this.domain = this.computeDomain();
    if (wasFull) {
      this.viewport = { ...this.domain };
    } else {
      this.viewport = clampViewport(this.viewport, this.domain.start, this.domain.end);
    }
    this.applyViewport();
    this.applyChartData();
    this.updateStats();
    this.updateFilters();
    this.updateSelectionUi();
    this.updateSyncUi();
    this.syncFromPlayer();
    this.callbacks.onToast(
      `${deletedCount} mesure(s) supprimée(s) de l'affichage (${updated.rows.length} mesures restantes).`,
      'info',
    );
  }

  private scrollToRowPosition(position: number): void {
    const headerHeight = this.tableHeader.offsetHeight || TABLE_HEADER_FALLBACK;
    const rowTop = headerHeight + position * ROW_HEIGHT;
    const viewTop = this.tableScroll.scrollTop;
    const viewBottom = viewTop + this.tableScroll.clientHeight;
    if (rowTop < viewTop + headerHeight) {
      this.tableScroll.scrollTop = Math.max(0, rowTop - headerHeight);
    } else if (rowTop + ROW_HEIGHT > viewBottom) {
      this.tableScroll.scrollTop = rowTop + ROW_HEIGHT - this.tableScroll.clientHeight;
    }
  }

  onActivate(): void {
    this.active = true;
    this.chart.resize();
    for (const entry of this.unitCharts.values()) entry.chart.resize();
    this.waveform.resize();
    this.gpsMap?.resize();
    this.renderVirtualRows();
    this.syncFromPlayer();
    if (this.isPlaying()) this.ensureLoop();
  }

  onDeactivate(): void {
    this.active = false;
    this.timelinePlaying = false;
    if (!this.player.paused) this.player.pause();
    if (this.rafId != null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  refreshTheme(): void {
    this.chart.refreshTheme();
    for (const entry of this.unitCharts.values()) entry.chart.refreshTheme();
    this.waveform.refreshTheme();
    this.gpsMap?.refreshTheme();
  }

  destroy(): void {
    this.destroyed = true;
    this.timelinePlaying = false;
    this.audioToken++;
    if (this.rafId != null) cancelAnimationFrame(this.rafId);
    if (this.scrollRaf != null) cancelAnimationFrame(this.scrollRaf);
    if (this.filterTimer != null) window.clearTimeout(this.filterTimer);
    if (this.chartDataTimer != null) window.clearTimeout(this.chartDataTimer);
    for (const timer of this.formulaSaveTimers.values()) window.clearTimeout(timer);
    this.formulaSaveTimers.clear();
    for (const timer of this.unitSaveTimers.values()) window.clearTimeout(timer);
    this.unitSaveTimers.clear();
    document.removeEventListener('pointerdown', this.onDocumentPointerDown);
    window.removeEventListener('keydown', this.onKeyDown);
    this.unsubscribePlayer();
    this.player.pause();
    this.player.unload();
    this.clearUnitCharts();
    this.chart.destroy();
    this.waveform.destroy();
    this.gpsMap?.destroy();
    this.gpsMap = null;
    this.container.replaceChildren();
  }
}
