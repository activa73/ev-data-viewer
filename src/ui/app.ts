import { AudioPlayer } from '../audio/audioPlayer';
import { detectCsvKind, dragHasFiles, isAudioFileName } from '../lib/detect';
import { saveTextWithPicker } from '../lib/fileSave';
import { formatFileSize, formatOffsetMs } from '../lib/format';
import { parseGpx } from '../lib/gpx';
import {
  buildCspLibraryFormulas,
  buildCspLibraryUnits,
  cspUnitLabel,
  parseCspFile,
  type CspEntry,
  type CspFormulaChoice,
} from '../lib/csp';
import {
  deleteFormulaLibraryEntry,
  FORMULA_KEY_PREFIX,
  normalizeLibraryKey,
  readFormulaLibrary,
  saveFormulaLibraryEntry,
  splitLibraryKey,
  UNIT_KEY_PREFIX,
  type FormulaLibraryEntry,
} from '../lib/formulaLibrary';
import { isInterpretationReport } from '../lib/interpretation';
import {
  loadObjectDictionaryText,
  saveCustomObjectDictionaryText,
} from '../lib/interpretationSettings';
import { isEcuDidKey } from '../lib/libraryKeys';
import { parsePidsCsvFile } from '../lib/pidsCsv';
import { serializeEcus } from '../lib/ecuExport';
import {
  loadStoredTranscribeModel,
  onTranscribeModelChange,
  saveStoredTranscribeModel,
} from '../lib/transcriptionSettings';
import { InputGenerator } from './inputGenerator';
import { EcuViewer } from './ecuViewer';
import { parseCsvOffThread } from '../lib/parseClient';
import { parseSyncSidecar, type SyncSidecar } from '../lib/sync';
import type { LogData, SeriesData } from '../lib/types';
import {
  ECUS_FILE_ACCEPT,
  loadVehicleSettings,
  parseEcus,
  sanitizeEcuContent,
  saveVehicleSettings,
  VEHICLE_BATTERIES,
  VEHICLE_COUNTRIES,
  VEHICLE_MODELS,
  VEHICLE_TRIMS,
  VEHICLE_VERSIONS,
  type VehicleSettings,
} from '../lib/vehicleSettings';
import { ICONS, escapeHtml, query } from './dom';
import { LogView } from './logView';
import { SeriesView, type GpxFileData } from './seriesView';

type Tab = 'series' | 'log';

function optionList(values: readonly string[]): string {
  return (
    '<option value="">—</option>' +
    values
      .map(
        (value) =>
          `<option value="${escapeHtml(value)}">${escapeHtml(value)}</option>`,
      )
      .join('')
  );
}

const LIBRARY_FILE_KEY = 'ev-data-viewer.library-file-v1';

type LibraryFilterKey = 'ecu' | 'did' | 'formula' | 'unit';

const LIBRARY_FILTER_KEYS: LibraryFilterKey[] = ['ecu', 'did', 'formula', 'unit'];

const LIBRARY_FILTER_TITLES: Record<LibraryFilterKey, string> = {
  ecu: 'ECU',
  did: 'DID',
  formula: 'Formule',
  unit: 'Unité',
};

const LIBRARY_EMPTY_FILTER = '__empty__';

function emptyLibraryFilters(): Record<LibraryFilterKey, Set<string>> {
  return {
    ecu: new Set<string>(),
    did: new Set<string>(),
    formula: new Set<string>(),
    unit: new Set<string>(),
  };
}

function emptyLibraryFilterOptions(): Record<LibraryFilterKey, Array<[string, string]>> {
  return {
    ecu: [],
    did: [],
    formula: [],
    unit: [],
  };
}

type CspFilterKey =
  | 'key'
  | 'name'
  | 'command'
  | 'baseFormula'
  | 'convertedFormula'
  | 'existing'
  | 'unit'
  | 'status';

const CSP_FILTER_KEYS: CspFilterKey[] = [
  'key',
  'name',
  'command',
  'baseFormula',
  'convertedFormula',
  'existing',
  'unit',
  'status',
];

const CSP_FILTER_TITLES: Record<CspFilterKey, string> = {
  key: 'ECU-DID',
  name: 'Paramètre',
  command: 'Commande',
  baseFormula: 'Formule CSP',
  convertedFormula: 'Formule convertie',
  existing: 'Formule actuelle',
  unit: 'Unité',
  status: 'Statut',
};

const CSP_EMPTY_FILTER = '__empty__';

function emptyCspFilters(): Record<CspFilterKey, Set<string>> {
  return {
    key: new Set<string>(),
    name: new Set<string>(),
    command: new Set<string>(),
    baseFormula: new Set<string>(),
    convertedFormula: new Set<string>(),
    existing: new Set<string>(),
    unit: new Set<string>(),
    status: new Set<string>(),
  };
}

function emptyCspFilterOptions(): Record<CspFilterKey, Array<[string, string]>> {
  return {
    key: [],
    name: [],
    command: [],
    baseFormula: [],
    convertedFormula: [],
    existing: [],
    unit: [],
    status: [],
  };
}

const DEMO_FILES: Array<{ name: string; type: string }> = [
  { name: '20261230-203828_Simple.csv', type: 'text/csv' },
  { name: '20261229-175116_OBDCaptureSeries.csv', type: 'text/csv' },
  { name: '20261229-175116_OBDCaptureSeries.m4a', type: 'audio/mp4' },
];

function purgeLegacyLibraryKeys(): void {
  try {
    const stale: string[] = [];
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index);
      if (!key) continue;
      const prefix = key.startsWith(FORMULA_KEY_PREFIX)
        ? FORMULA_KEY_PREFIX
        : key.startsWith(UNIT_KEY_PREFIX)
          ? UNIT_KEY_PREFIX
          : null;
      if (!prefix) continue;
      if (!isEcuDidKey(key.slice(prefix.length))) stale.push(key);
    }
    for (const key of stale) localStorage.removeItem(key);
  } catch {
    // stockage indisponible
  }
}

function isCsvCandidate(file: File): boolean {
  return /\.csv$/i.test(file.name) || file.type.includes('csv');
}

function isJsonCandidate(file: File): boolean {
  return /\.json$/i.test(file.name) || file.type === 'application/json' || file.type.endsWith('+json');
}

function isCspCandidate(file: File): boolean {
  return /\.csp$/i.test(file.name);
}

function isPidsCsvCandidate(file: File): boolean {
  return /\.csv$/i.test(file.name) || file.type === 'text/csv';
}

function isTranscriptCandidate(file: File): boolean {
  return /\.txt$/i.test(file.name) && !/\.csv\.txt$/i.test(file.name);
}

function isGpxCandidate(file: File): boolean {
  return /\.gpx$/i.test(file.name) || file.type === 'application/gpx+xml';
}

function describeReadError(error: unknown): string {
  const name =
    error && typeof error === 'object' && 'name' in error
      ? String((error as { name?: unknown }).name ?? '')
      : '';
  if (name === 'NotFoundError' || name === 'NotReadableError') {
    return (
      'fichier inaccessible après glisser-déposer (navigateur sandboxé type Brave Flatpak ' +
      "sans accès à ce dossier) — utilisez le bouton Importer ou autorisez l'accès aux fichiers."
    );
  }
  return error instanceof Error ? error.message : 'erreur de lecture';
}



export class App {
  private readonly root: HTMLElement;
  private readonly player = new AudioPlayer();
  private readonly seriesMount: HTMLElement;
  private readonly logMount: HTMLElement;
  private readonly emptyEl: HTMLElement;
  private readonly fileBar: HTMLElement;
  private readonly tabsEl: HTMLElement;
  private readonly tabButtons: HTMLButtonElement[];
  private readonly dropOverlay: HTMLElement;
  private readonly toastsEl: HTMLElement;
  private readonly busyOverlay: HTMLElement;
  private readonly busyText: HTMLElement;
  private readonly themeBtn: HTMLButtonElement;
  private readonly fileInput: HTMLInputElement;
  private readonly defaultAccept: string;
  private readonly settingsOverlay: HTMLElement;
  private readonly toolsOverlay: HTMLElement;
  private readonly helpOverlay: HTMLElement;
  private readonly cspOverlay: HTMLElement;
  private readonly cspTableBody: HTMLElement;
  private readonly cspSummary: HTMLElement;
  private readonly cspExportBtn: HTMLButtonElement;
  private readonly cspActiveFilters: HTMLElement;
  private readonly cspFilterPopover: HTMLElement;
  private readonly cspFilterPopoverTitle: HTMLElement;
  private readonly cspFilterSearchWrap: HTMLElement;
  private readonly cspFilterSearchInput: HTMLInputElement;
  private readonly cspFilterSelectAll: HTMLInputElement;
  private readonly cspFilterList: HTMLElement;
  private readonly cspPresenceFilter: HTMLSelectElement;
  private readonly settingsInputs: Record<
    string,
    HTMLInputElement | HTMLSelectElement
  >;
  private readonly ecuFileInput: HTMLInputElement;
  private readonly ecuFileLink: HTMLButtonElement;
  private readonly ecuFileViewerSection: HTMLElement;
  private readonly ecuFileViewerTitle: HTMLElement;
  private readonly ecuViewer: EcuViewer;
  private readonly changeEcuFileBtn: HTMLButtonElement;
  private readonly libraryInput: HTMLInputElement;
  private readonly libraryDidInput: HTMLInputElement;
  private readonly libraryFileLink: HTMLButtonElement;
  private readonly libraryOverlay: HTMLElement;
  private readonly libraryTbody: HTMLElement;
  private readonly librarySummary: HTMLElement;
  private readonly libraryActiveFilters: HTMLElement;
  private readonly librarySearchInput: HTMLInputElement;
  private readonly libraryNewEcuInput: HTMLInputElement;
  private readonly libraryNewDidInput: HTMLInputElement;
  private readonly libraryNewFormulaInput: HTMLInputElement;
  private readonly libraryNewUnitInput: HTMLInputElement;
  private readonly toolsTranscribeSelect: HTMLSelectElement;
  private readonly genInput: HTMLInputElement;
  private readonly inputGenerator: InputGenerator;
  private readonly libraryFilterPopover: HTMLElement;
  private readonly libraryFilterPopoverTitle: HTMLElement;
  private readonly libraryFilterSearchWrap: HTMLElement;
  private readonly libraryFilterSearchInput: HTMLInputElement;
  private readonly libraryFilterSelectAll: HTMLInputElement;
  private readonly libraryFilterList: HTMLElement;
  private settings: VehicleSettings = loadVehicleSettings();

  private series: SeriesData | null = null;
  private log: LogData | null = null;
  private audioFile: File | null = null;
  private gpxFile: GpxFileData | null = null;
  private seriesView: SeriesView | null = null;
  private logView: LogView | null = null;
  private activeTab: Tab | null = null;
  private lastAppliedTab: Tab | null = null;
  private pendingSync: SyncSidecar | null = null;
  private pendingTranscript: { fileName: string; content: string } | null = null;
  private pendingInterpretation: { fileName: string; content: string } | null = null;
  private cspEntries: CspEntry[] = [];
  private readonly cspSelected = new Set<number>();
  private readonly cspUnits = new Map<number, string>();
  private readonly cspExistingFormulas = new Map<string, string>();
  private readonly cspChoices = new Map<number, CspFormulaChoice>();
  private cspFilters: Record<CspFilterKey, Set<string>> = emptyCspFilters();
  private cspFilterOptions: Record<CspFilterKey, Array<[string, string]>> =
    emptyCspFilterOptions();
  private cspFilterPopoverKey: CspFilterKey | null = null;
  private cspPresenceMode: 'all' | 'existing' | 'missing' = 'all';
  private libraryEntries: FormulaLibraryEntry[] = [];
  private libraryFilters: Record<LibraryFilterKey, Set<string>> = emptyLibraryFilters();
  private libraryFilterOptions: Record<LibraryFilterKey, Array<[string, string]>> =
    emptyLibraryFilterOptions();
  private libraryFilterPopoverKey: LibraryFilterKey | null = null;
  private libraryRefreshTimer: number | null = null;
  private libraryFile: { name: string; kind: 'json' | 'csp' | 'csv'; content: string } | null = null;
  private libraryStorageWarned = false;
  private busyDepth = 0;
  private dragDepth = 0;

  constructor(root: HTMLElement) {
    this.root = root;
    purgeLegacyLibraryKeys();
    root.innerHTML = `
      <header class="app-header">
        <div class="brand">
          <div class="brand-mark" aria-hidden="true">
            <svg viewBox="0 0 32 32" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 21 L10 11 L15 17 L20 8 L28 21"/></svg>
          </div>
          <div class="brand-text">
            <div class="brand-title">EV Data Viewer</div>
            <div class="brand-sub">Captures OBD · CSV, audio &amp; GPX synchronisés</div>
          </div>
        </div>
        <div class="header-actions">
          <button type="button" class="btn" data-action="demo" title="Charger les fichiers d'exemple inclus">Exemple</button>
          <button type="button" class="btn" data-action="tools" title="Formules, unités et dictionnaire d’objets">Outils</button>
          <button type="button" class="btn" data-action="settings" title="Paramètres du véhicule et des calculateurs">Paramètres</button>
          <button type="button" class="btn primary" data-action="import">${ICONS.upload}<span>Importer</span></button>
          <button type="button" class="btn icon-only" data-action="help" title="Aide et raccourcis clavier" aria-label="Aide et raccourcis clavier">?</button>
          <button type="button" class="btn icon-only" data-action="theme" title="Changer de thème"></button>
        </div>
      </header>
      <div class="file-bar hidden" data-file-bar></div>
      <nav class="tabs hidden" data-tabs aria-label="Vues">
        <button type="button" class="tab" data-tab="log">Capture simple <span class="badge-count" data-tab-count="log"></span></button>
        <button type="button" class="tab" data-tab="series">Capture continue <span class="badge-count" data-tab-count="series"></span></button>
      </nav>
      <main class="main">
        <section class="empty-state" data-empty>
          <div class="empty-hero">
            <h1>Lisez vos captures OBD EV Data</h1>
            <p>Captures simples, séries continues, audio et trace GPS (GPX) associés — analysés et synchronisés localement dans votre navigateur.</p>
            <div class="dropzone" data-dropzone>
              <div class="dropzone-icon" aria-hidden="true">${ICONS.upload}</div>
              <div class="dropzone-text">
                <strong>Glissez-déposez vos fichiers ici</strong>
                <span>CSV capture simple · CSV série continu · audio M4A / MP3 / WAV · GPX 1.1 · synchro .sync.json</span>
              </div>
              <button type="button" class="btn primary" data-action="import-empty">Choisir des fichiers</button>
            </div>
            <div class="empty-actions">
              <button type="button" class="btn ghost" data-action="demo-empty">Ou charger l'exemple inclus (continu + journal + audio)</button>
            </div>
            <div class="format-cards">
              <div class="format-card">
                <h3>Capture simple</h3>
                <code>…_OBDCapture.csv</code>
                <p>Connexions, requêtes UDS 0x22, résultats, NRC, durées et trames envoyées / reçues, avec filtres et synthèse.</p>
              </div>
              <div class="format-card">
                <h3>Capture continue</h3>
                <code>…_OBDCaptureSeries.csv</code> + <code>…_OBDCaptureAudio.m4a</code> + <code>…_OBDCaptureSeries.gpx</code> + <code>…_OBDCaptureSeries.sync.json</code>
                <p>Séries temporelles par paramètre (ECU + DID), trames, graphique zoomable et tableau virtuel, avec onde sonore, trace GPS (départ, arrivée et position synchronisée), lecture synchronisée et calage manuel (offset / ancrage). Le fichier .sync.json exporté par « Export Synchronisation » se dépose avec le CSV, l'audio et le GPX pour restaurer automatiquement les offsets audio et GPS.</p>
              </div>
            </div>
            <p class="privacy-note">🔒 Aucun fichier n'est envoyé sur Internet — tout est traité localement dans le navigateur.</p>
          </div>
        </section>
        <div class="view-host">
          <div class="view hidden" data-view="series"></div>
          <div class="view hidden" data-view="log"></div>
        </div>
      </main>
      <input type="file" hidden multiple data-file-input accept=".csv,.json,.txt,.gpx,.m4a,.mp3,.wav,.ogg,.aac,.flac,.opus,text/csv,text/plain,application/json,application/gpx+xml,audio/*" />
      <div class="drop-overlay hidden" data-drop-overlay><div class="drop-card">Déposez vos fichiers CSV, audio, GPX, synchro (.sync.json) et transcript (.txt)<small>Si le dépôt échoue (Brave Flatpak), utilisez le bouton Importer</small></div></div>
      <div class="toasts" data-toasts></div>
      <div class="busy-overlay hidden" data-busy><div class="busy-card"><div class="spinner"></div><span data-busy-text>Analyse des fichiers…</span></div></div>
      <div class="settings-overlay hidden" data-settings-overlay>
        <div class="settings-dialog" role="dialog" aria-modal="true" aria-labelledby="settings-title">
          <div class="panel-head settings-head">
            <h3 id="settings-title">Paramètres</h3>
            <button type="button" class="btn small icon-btn" data-action="close-settings" title="Fermer" aria-label="Fermer">${ICONS.close}</button>
          </div>
          <div class="settings-body" data-settings-body>
            <section class="settings-section" data-settings-main>
              <h4>Paramètres véhicule</h4>
              <div class="settings-group-title">Voiture</div>
              <div class="settings-grid">
                <label class="settings-field">Année
                  <input type="text" data-setting="year" placeholder="2025" autocomplete="off" inputmode="numeric" maxlength="4" pattern="[0-9]{4}" title="Année sur 4 chiffres" />
                </label>
                <label class="settings-field">Modèle
                  <select data-setting="model">${optionList(VEHICLE_MODELS)}</select>
                </label>
                <label class="settings-field">Finition
                  <select data-setting="trim">${optionList(VEHICLE_TRIMS)}</select>
                </label>
                <label class="settings-field">Version
                  <select data-setting="version">${optionList(VEHICLE_VERSIONS)}</select>
                </label>
                <label class="settings-field">Batterie
                  <select data-setting="battery">${optionList(VEHICLE_BATTERIES)}</select>
                </label>
                <label class="settings-field">Pays
                  <select data-setting="country">${optionList(VEHICLE_COUNTRIES)}</select>
                </label>
              </div>
              <label class="settings-field">Nom du dongle OBD2
                <input type="text" data-setting="dongle" placeholder="Vgate vLinker MC" autocomplete="off" />
              </label>
              <div class="settings-actions">
                <span class="settings-saved" data-settings-saved>Enregistré localement</span>
                <button type="button" class="btn small primary" data-action="close-settings">Fermer</button>
              </div>
            </section>
          </div>
        </div>
      </div>
      <div class="settings-overlay tools-overlay hidden" data-tools-overlay>
        <div class="settings-dialog tools-dialog" role="dialog" aria-modal="true" aria-labelledby="tools-title">
          <div class="panel-head settings-head">
            <h3 id="tools-title">Outils</h3>
            <button type="button" class="btn small icon-btn" data-action="close-tools" title="Fermer" aria-label="Fermer">${ICONS.close}</button>
          </div>
          <div class="settings-body">
            <div data-tools-main>
            <section class="settings-section">
              <h4>Transcription</h4>
              <label class="settings-field">Qualité du modèle Whisper
                <select data-tools-transcribe-model aria-label="Qualité du modèle de transcription">
                  <option value="Xenova/whisper-tiny">Rapide (tiny)</option>
                  <option value="Xenova/whisper-base">Équilibré (base)</option>
                  <option value="Xenova/whisper-small">Précis (small)</option>
                </select>
              </label>
              <span class="settings-hint">Réglage global repris par la section Transcription de la capture continue.</span>
            </section>
            <section class="settings-section">
              <h4>Interprétation</h4>
              <div class="settings-field settings-field-wide">
                <span class="settings-label">Dictionnaire d’objets pour l’interprétation</span>
                <textarea class="settings-textarea" data-object-dictionary rows="4" spellcheck="false" placeholder="warning, clignotant = feux de détresse&#10;clim, climatisation = compresseur"></textarea>
                <span class="settings-hint">Une entrée par ligne : termes entendus dans le transcript = mots-clés attendus dans le libellé du paramètre OBD (séparés par des virgules). Complète le dictionnaire intégré.</span>
              </div>
            </section>
            <section class="settings-section">
              <h4>Unités</h4>
              <div class="settings-field settings-field-wide">
                <span class="settings-label">Bibliothèque de formules et unités</span>
                <div class="ecu-file-row">
                  <input type="file" hidden accept=".json,application/json" data-library-input />
                  <input type="file" hidden accept=".csp,.csv,application/json,text/csv" data-library-did-input />
                  <button type="button" class="btn small" data-action="choose-library-file">Choisir un fichier Unités</button>
                  <button type="button" class="link-btn hidden" data-action="open-library-file"></button>
                  <button type="button" class="btn small" data-action="import-library">Importer les unités depuis un fichier DID</button>
                </div>
                <span class="settings-hint">Choisissez un fichier de bibliothèque (.json) : son nom s’affiche et reste cliquable pour rouvrir le tableau des formules et unités. Le bouton « Importer les unités depuis un fichier DID » accepte un fichier Car Scanner (.csp) ou une liste de PID CSV (type pids-29bit.csv).</span>
              </div>
            </section>
            <section class="settings-section">
              <h4>Calculateur (ECU)</h4>
              <div class="settings-field settings-field-wide">
                <span class="settings-label">Fichier des calculateurs</span>
                <div class="ecu-file-row">
                  <input type="file" hidden accept="${ECUS_FILE_ACCEPT}" data-ecu-file-input />
                  <button type="button" class="link-btn" data-action="pick-ecu-file">Ouvrir un fichier .txt…</button>
                  <button type="button" class="btn small hidden" data-action="change-ecu-file">Choisir un fichier ECU</button>
                  <button type="button" class="link-btn hidden" data-action="view-ecu-file"></button>
                </div>
                <span class="settings-hint">Extrait des calculateurs généré par OBD Scanner (nom, adresse/CAN, bus, fournisseur, version logicielle, référence pièce).</span>
              </div>
            </section>
            <section class="settings-section">
              <h4>Générateur de fichier d’input</h4>
              <div class="settings-field settings-field-wide">
                <span class="settings-label">Fichier primaire (type pids-29bit.csv)</span>
                <div class="ecu-file-row">
                  <input type="file" hidden accept=".csv,text/csv" data-gen-input />
                  <button type="button" class="btn small" data-action="pick-gen-file">Choisir un fichier DID</button>
                </div>
                <span class="settings-hint">Le fichier s’ouvre dans un tableau filtrable colonne par colonne ; vous pouvez ensuite exporter uniquement les lignes filtrées, au même format que le fichier primaire, vers l’emplacement de votre choix.</span>
              </div>
            </section>
            <div class="settings-actions">
              <button type="button" class="btn small primary" data-action="close-tools">Fermer</button>
            </div>
            </div>
            <section class="settings-section hidden" data-ecu-viewer-section>
              <div class="ecu-viewer-head">
                <h4 data-ecu-viewer-title>Calculateurs</h4>
                <div class="ecu-viewer-actions">
                  <button type="button" class="btn small" data-ecu-add-row>Ajouter une ligne</button>
                  <button type="button" class="btn small" data-ecu-clear-filters disabled>Effacer les filtres</button>
                  <button type="button" class="btn small" data-ecu-export>Exporter (.txt)</button>
                  <button type="button" class="btn small" data-action="close-ecu-viewer">Retour</button>
                </div>
              </div>
              <div class="ecu-table-wrap">
                <table class="ecu-table">
                  <thead data-ecu-table-head></thead>
                  <tbody data-ecu-table-body></tbody>
                </table>
              </div>
              <div class="settings-hint" data-ecu-count></div>
            </section>
          </div>
        </div>
      </div>
      <div class="modal-overlay hidden" data-help-overlay>
        <div class="modal-card help-card" role="dialog" aria-modal="true" aria-labelledby="help-title">
          <div class="modal-head">
            <h3 id="help-title">Aide et raccourcis</h3>
            <button type="button" class="btn icon-btn" data-action="close-help" title="Fermer" aria-label="Fermer">${ICONS.close}</button>
          </div>
          <div class="modal-body help-body">
            <section class="help-section">
              <h4>Lecture et temps relatif</h4>
              <ul class="help-list">
                <li><strong>Espace</strong> : lecture / pause (même sans audio)</li>
                <li><strong>← / →</strong> : reculer / avancer de 1 s (Maj : 5 s, Alt : 0,05 s)</li>
                <li><strong>, / .</strong> : offset audio −50 ms / +50 ms</li>
                <li>Le temps relatif des mesures est maître ; l’audio suit avec l’offset.</li>
              </ul>
            </section>
            <section class="help-section">
              <h4>Graphique et onde</h4>
              <ul class="help-list">
                <li><strong>Molette</strong> : zoom ; <strong>glisser</strong> : déplacer la vue ; <strong>double-clic</strong> : vue complète</li>
                <li><strong>Glisser le curseur bleu ou noir</strong> : déplacer le temps relatif (audio asservi)</li>
                <li><strong>Clic</strong> : positionner la lecture / le temps relatif</li>
              </ul>
            </section>
            <section class="help-section">
              <h4>Tableaux de mesures</h4>
              <ul class="help-list">
                <li><strong>Double-clic sur une ligne</strong> : active les cases à cocher pour supprimer une ou plusieurs lignes</li>
                <li><strong>Échap</strong> ou <strong>Annuler</strong> : quitter le mode sélection</li>
                <li><strong>▾ dans un en-tête</strong> : filtre type Excel (recherche, cases, tout sélectionner)</li>
                <li><strong>Glisser le bord d’une colonne</strong> : ajuster sa largeur ; double-clic : réinitialiser</li>
                <li>Les suppressions n’altèrent jamais les fichiers importés.</li>
              </ul>
            </section>
            <section class="help-section">
              <h4>GPS (GPX 1.1)</h4>
              <ul class="help-list">
                <li><strong>Importer</strong> : fichier GPX nommé comme le CSV (<code>…_Continue.gpx</code>) ; le bloc GPS affiche le trajet, le départ (drapeau vert) et l’arrivée (damier).</li>
                <li>Le point GPS suit le temps relatif des mesures et de l’audio ; <strong>cliquer sur le trajet</strong> positionne la lecture.</li>
                <li><strong>Fond de carte</strong> : tuiles routières OpenStreetMap automatiques (nécessite Internet) ; si les tuiles sont indisponibles, repli automatique sur le quadrillage local.</li>
                <li><strong>Offset</strong> : ajuster le calage GPS dans le panneau Synchronisation (mémorisé pour le couple CSV + GPX).</li>
                <li><strong>Export Synchronisation</strong> : enregistre un fichier <code>.sync.json</code> contenant les calages audio et GPS.</li>
              </ul>
            </section>
            <section class="help-section">
              <h4>Analyse</h4>
              <ul class="help-list">
                <li><strong>Analyser</strong> : transcription audio puis interprétation</li>
                <li><strong>Clic sur une séquence du transcript</strong> : aller à son temps relatif</li>
                <li>Les volets Transcription et Interprétation sont repliés par défaut et s’ouvrent à la génération.</li>
                <li><strong>Rapport PDF</strong> : choisir les sections incluses (GPS, transcription, interprétation, mesures, graphiques) ; véhicule, fichiers analysés et calculateurs concernés restent toujours inclus.</li>
                <li>Le transcript et l’interprétation sont éditables ; exports en .txt / PDF.</li>
              </ul>
            </section>
          </div>
          <div class="modal-actions">
            <button type="button" class="btn small primary" data-action="close-help">Fermer</button>
          </div>
        </div>
      </div>
      <div class="modal-overlay csp-overlay hidden" data-csp-overlay>
        <div class="modal-card csp-card" role="dialog" aria-modal="true" aria-labelledby="csp-title">
          <div class="modal-head">
            <h3 id="csp-title">Importer une liste de formules (.csp ou .csv)</h3>
            <button type="button" class="btn icon-btn" data-action="close-csp" title="Fermer" aria-label="Fermer">${ICONS.close}</button>
          </div>
          <div class="csp-toolbar">
            <div class="csp-toolbar-info">
              <span data-csp-summary></span>
              <span class="csp-hint">Cochez les lignes à exporter ; pour une formule déjà présente, choisissez de la garder ou de la remplacer.</span>
            </div>
            <div class="csp-toolbar-actions">
              <label class="csp-presence-filter" title="Filtrer les lignes selon leur présence dans la bibliothèque">
                <span>Déjà dans la bibliothèque</span>
                <select data-csp-presence-filter>
                  <option value="all">Toutes</option>
                  <option value="existing">Déjà présentes</option>
                  <option value="missing">Pas encore présentes</option>
                </select>
              </label>
              <button type="button" class="btn small" data-action="csp-select-all">Tout sélectionner</button>
              <button type="button" class="btn small" data-action="csp-select-none">Tout désélectionner</button>
              <button type="button" class="btn small primary" data-action="csp-export" data-csp-export disabled>Exporter</button>
            </div>
          </div>
          <div class="active-filters hidden" data-csp-active-filters></div>
          <div class="csp-table-wrap">
            <table class="csp-table">
              <thead>
                <tr>
                  <th><div class="csp-th-inner"><span class="table-header-label">ECU-DID</span><button type="button" class="header-filter-btn" data-csp-filter-button="key" title="Filtrer par ECU-DID" aria-label="Filtrer par ECU-DID">▾</button></div></th>
                  <th><div class="csp-th-inner"><span class="table-header-label">Paramètre</span><button type="button" class="header-filter-btn" data-csp-filter-button="name" title="Filtrer par paramètre" aria-label="Filtrer par paramètre">▾</button></div></th>
                  <th><div class="csp-th-inner"><span class="table-header-label">Commande</span><button type="button" class="header-filter-btn" data-csp-filter-button="command" title="Filtrer par commande" aria-label="Filtrer par commande">▾</button></div></th>
                  <th><div class="csp-th-inner"><span class="table-header-label">Formule CSP</span><button type="button" class="header-filter-btn" data-csp-filter-button="baseFormula" title="Filtrer par formule CSP" aria-label="Filtrer par formule CSP">▾</button></div></th>
                  <th><div class="csp-th-inner"><span class="table-header-label">Formule convertie</span><button type="button" class="header-filter-btn" data-csp-filter-button="convertedFormula" title="Filtrer par formule convertie" aria-label="Filtrer par formule convertie">▾</button></div></th>
                  <th><div class="csp-th-inner"><span class="table-header-label">Formule actuelle</span><button type="button" class="header-filter-btn" data-csp-filter-button="existing" title="Filtrer par formule actuelle" aria-label="Filtrer par formule actuelle">▾</button></div></th>
                  <th><div class="csp-th-inner"><span class="table-header-label">Unité</span><button type="button" class="header-filter-btn" data-csp-filter-button="unit" title="Filtrer par unité" aria-label="Filtrer par unité">▾</button></div></th>
                  <th><div class="csp-th-inner"><span class="table-header-label">Statut</span><button type="button" class="header-filter-btn" data-csp-filter-button="status" title="Filtrer par statut" aria-label="Filtrer par statut">▾</button></div></th>
                  <th class="csp-check-col">Exporter vers la bibliothèque</th>
                </tr>
              </thead>
              <tbody data-csp-tbody></tbody>
            </table>
          </div>
          <div class="modal-actions csp-actions">
            <span class="csp-foot-note">Les formules déjà présentes restent inchangées par défaut ; choisissez « Remplacer par la convertie » pour les mettre à jour. Les unités saisies sont exportées avec les formules (les champs vides sont ignorés). En cas de doublon ECU-DID, la dernière ligne cochée est retenue.</span>
            <button type="button" class="btn small" data-action="close-csp">Fermer</button>
          </div>
        </div>
      </div>
      <div class="filter-popover csp-filter-popover hidden" data-csp-filter-popover>
        <div class="filter-popover-head">
          <span class="filter-popover-title" data-csp-popover-title></span>
          <button type="button" class="btn small icon-btn" data-csp-popover-close title="Fermer" aria-label="Fermer">${ICONS.close}</button>
        </div>
        <div class="filter-popover-search" data-csp-popover-search-wrap><input type="search" data-csp-popover-search placeholder="Rechercher une valeur…" /></div>
        <label class="filter-option filter-select-all"><input type="checkbox" data-csp-filter-select-all /><span>Tout sélectionner</span></label>
        <div class="filter-popover-list" data-csp-popover-list></div>
        <div class="filter-popover-foot">
          <button type="button" class="btn small" data-csp-popover-clear>Effacer</button>
          <span class="filter-popover-spacer"></span>
          <button type="button" class="btn small" data-csp-popover-cancel>Annuler</button>
          <button type="button" class="btn small primary" data-csp-popover-ok>OK</button>
        </div>
      </div>
      <div class="modal-overlay library-overlay hidden" data-library-overlay>
        <div class="modal-card library-card" role="dialog" aria-modal="true" aria-labelledby="library-title">
          <div class="modal-head">
            <h3 id="library-title">Formules et unités</h3>
            <button type="button" class="btn icon-btn" data-action="close-library" title="Fermer" aria-label="Fermer">${ICONS.close}</button>
          </div>
          <div class="library-toolbar">
            <div class="library-toolbar-info">
              <span data-library-summary></span>
              <span class="csp-hint">Modifiez une formule ou une unité : l’enregistrement et l’application aux tableaux et graphiques ouverts sont immédiats.</span>
            </div>
            <div class="library-toolbar-actions">
              <button type="button" class="btn small" data-action="export-library">Exporter la bibliothèque</button>
              <div class="library-search">
                <input type="search" data-library-search placeholder="Rechercher ECU, DID, formule, unité…" aria-label="Rechercher dans la bibliothèque" />
              </div>
            </div>
          </div>
          <div class="library-add-row">
            <input type="text" data-library-new-ecu placeholder="ECU (ex. DA)" aria-label="ECU" autocomplete="off" spellcheck="false" />
            <input type="text" data-library-new-did placeholder="DID (ex. 02D2)" aria-label="DID" autocomplete="off" spellcheck="false" />
            <input type="text" data-library-new-formula placeholder="Formule (ex. (raw - 300) * 0.01)" aria-label="Formule" autocomplete="off" spellcheck="false" />
            <input type="text" data-library-new-unit placeholder="Unité (ex. km/h)" aria-label="Unité" autocomplete="off" />
            <button type="button" class="btn small primary" data-action="library-add">Ajouter</button>
          </div>
          <div class="active-filters hidden" data-library-active-filters></div>
          <div class="library-table-wrap">
            <table class="library-table">
              <thead>
                <tr>
                  <th><div class="csp-th-inner"><span class="table-header-label">ECU</span><button type="button" class="header-filter-btn" data-library-filter-button="ecu" title="Filtrer par ECU" aria-label="Filtrer par ECU">▾</button></div></th>
                  <th><div class="csp-th-inner"><span class="table-header-label">DID</span><button type="button" class="header-filter-btn" data-library-filter-button="did" title="Filtrer par DID" aria-label="Filtrer par DID">▾</button></div></th>
                  <th><div class="csp-th-inner"><span class="table-header-label">Formule</span><button type="button" class="header-filter-btn" data-library-filter-button="formula" title="Filtrer par formule" aria-label="Filtrer par formule">▾</button></div></th>
                  <th><div class="csp-th-inner"><span class="table-header-label">Unité</span><button type="button" class="header-filter-btn" data-library-filter-button="unit" title="Filtrer par unité" aria-label="Filtrer par unité">▾</button></div></th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody data-library-tbody></tbody>
            </table>
          </div>
          <div class="modal-actions library-actions">
            <span class="csp-foot-note">Les modifications sont appliquées en direct aux captures ouvertes et conservées localement. Utilisez « Exporter la bibliothèque » ci-dessus pour sauvegarder un fichier JSON.</span>
            <button type="button" class="btn small primary" data-action="close-library">Fermer</button>
          </div>
        </div>
      </div>
      <div class="filter-popover library-filter-popover hidden" data-library-filter-popover>
        <div class="filter-popover-head">
          <span class="filter-popover-title" data-library-popover-title></span>
          <button type="button" class="btn small icon-btn" data-library-popover-close title="Fermer" aria-label="Fermer">${ICONS.close}</button>
        </div>
        <div class="filter-popover-search" data-library-popover-search-wrap><input type="search" data-library-popover-search placeholder="Rechercher une valeur…" /></div>
        <label class="filter-option filter-select-all"><input type="checkbox" data-library-filter-select-all /><span>Tout sélectionner</span></label>
        <div class="filter-popover-list" data-library-popover-list></div>
        <div class="filter-popover-foot">
          <button type="button" class="btn small" data-library-popover-clear>Effacer</button>
          <span class="filter-popover-spacer"></span>
          <button type="button" class="btn small" data-library-popover-cancel>Annuler</button>
          <button type="button" class="btn small primary" data-library-popover-ok>OK</button>
        </div>
      </div>
    `;

    this.seriesMount = query(root, '[data-view="series"]');
    this.logMount = query(root, '[data-view="log"]');
    this.emptyEl = query(root, '[data-empty]');
    this.fileBar = query(root, '[data-file-bar]');
    this.tabsEl = query(root, '[data-tabs]');
    this.tabButtons = [...root.querySelectorAll<HTMLButtonElement>('[data-tab]')];
    this.dropOverlay = query(root, '[data-drop-overlay]');
    this.toastsEl = query(root, '[data-toasts]');
    this.busyOverlay = query(root, '[data-busy]');
    this.busyText = query(root, '[data-busy-text]');
    this.themeBtn = query(root, '[data-action="theme"]');
    this.fileInput = query(root, '[data-file-input]');
    this.defaultAccept = this.fileInput.accept;
    this.settingsOverlay = query(root, '[data-settings-overlay]');
    this.toolsOverlay = query(root, '[data-tools-overlay]');
    this.helpOverlay = query(root, '[data-help-overlay]');
    this.cspOverlay = query(root, '[data-csp-overlay]');
    this.cspTableBody = query(root, '[data-csp-tbody]');
    this.cspSummary = query(root, '[data-csp-summary]');
    this.cspExportBtn = query(root, '[data-csp-export]');
    this.cspActiveFilters = query(root, '[data-csp-active-filters]');
    this.cspFilterPopover = query(root, '[data-csp-filter-popover]');
    this.cspFilterPopoverTitle = query(root, '[data-csp-popover-title]');
    this.cspFilterSearchWrap = query(root, '[data-csp-popover-search-wrap]');
    this.cspFilterSearchInput = query(root, '[data-csp-popover-search]');
    this.cspFilterSelectAll = query(root, '[data-csp-filter-select-all]');
    this.cspFilterList = query(root, '[data-csp-popover-list]');
    this.cspPresenceFilter = query(root, '[data-csp-presence-filter]');
    this.settingsInputs = Object.fromEntries(
      [
        ...root.querySelectorAll<HTMLInputElement | HTMLSelectElement>(
          '[data-setting]',
        ),
      ].map((input) => [input.dataset.setting ?? '', input]),
    );
    this.ecuFileInput = query(root, '[data-ecu-file-input]');
    this.ecuFileLink = query(root, '[data-action="view-ecu-file"]');
    this.ecuFileViewerSection = query(root, '[data-ecu-viewer-section]');
    this.ecuFileViewerTitle = query(root, '[data-ecu-viewer-title]');
    this.ecuViewer = new EcuViewer(this.ecuFileViewerSection, {
      onToast: (message, kind) => this.toast(message, kind),
      onEntriesChange: (entries) => {
        this.settings = {
          ...this.settings,
          ecuFileContent: serializeEcus(entries),
        };
        saveVehicleSettings(this.settings);
        this.updateEcuFileUi();
      },
    });
    this.changeEcuFileBtn = query(root, '[data-action="change-ecu-file"]');
    this.libraryInput = query(root, '[data-library-input]');
    this.libraryDidInput = query(root, '[data-library-did-input]');
    this.libraryFileLink = query(root, '[data-action="open-library-file"]');
    this.libraryOverlay = query(root, '[data-library-overlay]');
    this.libraryTbody = query(root, '[data-library-tbody]');
    this.librarySummary = query(root, '[data-library-summary]');
    this.libraryActiveFilters = query(root, '[data-library-active-filters]');
    this.librarySearchInput = query(root, '[data-library-search]');
    this.libraryNewEcuInput = query(root, '[data-library-new-ecu]');
    this.libraryNewDidInput = query(root, '[data-library-new-did]');
    this.libraryNewFormulaInput = query(root, '[data-library-new-formula]');
    this.libraryNewUnitInput = query(root, '[data-library-new-unit]');
    this.toolsTranscribeSelect = query(root, '[data-tools-transcribe-model]');
    this.genInput = query(root, '[data-gen-input]');
    this.inputGenerator = new InputGenerator({
      onToast: (message, kind) => this.toast(message, kind),
      getEcus: () =>
        this.settings.ecuFileContent ? parseEcus(this.settings.ecuFileContent) : [],
    });
    this.libraryFilterPopover = query(root, '[data-library-filter-popover]');
    this.libraryFilterPopoverTitle = query(root, '[data-library-popover-title]');
    this.libraryFilterSearchWrap = query(root, '[data-library-popover-search-wrap]');
    this.libraryFilterSearchInput = query(root, '[data-library-popover-search]');
    this.libraryFilterSelectAll = query(root, '[data-library-filter-select-all]');
    this.libraryFilterList = query(root, '[data-library-popover-list]');
    this.toolsTranscribeSelect.value = loadStoredTranscribeModel();
    this.loadStoredLibraryFile();
    this.updateLibraryFileUi();
    this.populateSettingsForm();

    this.bindEvents();
    this.updateThemeButton();
    this.updateUi();
  }

  private bindEvents(): void {
    this.root.addEventListener('click', (event) => {
      const target = (event.target as HTMLElement).closest<HTMLElement>('[data-action]');
      if (!target) return;
      switch (target.dataset.action) {
        case 'import':
        case 'import-empty':
          this.pickFiles(this.defaultAccept);
          break;
        case 'demo':
        case 'demo-empty':
          void this.loadDemo();
          break;
        case 'theme':
          this.toggleTheme();
          break;
        case 'settings':
          this.openSettings();
          break;
        case 'tools':
          this.openTools();
          break;
        case 'close-tools':
          this.closeTools();
          break;
        case 'help':
          this.openHelp();
          break;
        case 'close-help':
          this.closeHelp();
          break;
        case 'close-settings':
          this.closeSettings();
          break;
        case 'pick-ecu-file':
        case 'change-ecu-file':
          this.ecuFileInput.click();
          break;
        case 'view-ecu-file':
          this.openEcuViewer();
          break;
        case 'close-ecu-viewer':
          this.closeEcuViewer();
          break;
        case 'export-library':
          void this.exportFormulaLibrary();
          break;
        case 'choose-library-file':
          this.libraryInput.click();
          break;
        case 'open-library-file':
          this.openSelectedLibraryFile();
          break;
        case 'import-library':
          this.libraryDidInput.click();
          break;
        case 'pick-gen-file':
          this.genInput.click();
          break;
        case 'open-library':
          this.openLibraryEditor();
          break;
        case 'close-library':
          this.closeLibraryEditor();
          break;
        case 'library-add':
          this.addLibraryEntry();
          break;
        case 'close-csp':
          this.closeCspModal();
          break;
        case 'csp-export':
          this.exportCspToLibrary();
          break;
        case 'csp-select-all':
          this.setCspSelection(true);
          break;
        case 'csp-select-none':
          this.setCspSelection(false);
          break;
        default:
          break;
      }
    });

    this.settingsOverlay.addEventListener('click', (event) => {
      if (event.target === this.settingsOverlay) this.closeSettings();
    });
    this.toolsOverlay.addEventListener('click', (event) => {
      if (event.target === this.toolsOverlay) this.closeTools();
    });
    this.toolsOverlay.addEventListener('input', (event) => {
      const input = event.target;
      if (input instanceof HTMLTextAreaElement && input.dataset.objectDictionary != null) {
        saveCustomObjectDictionaryText(input.value);
      }
    });
    this.helpOverlay.addEventListener('click', (event) => {
      if (event.target === this.helpOverlay) this.closeHelp();
    });
    this.cspOverlay.addEventListener('click', (event) => {
      if (event.target === this.cspOverlay) this.closeCspModal();
    });
    this.libraryOverlay.addEventListener('click', (event) => {
      if (event.target === this.libraryOverlay) {
        this.closeLibraryEditor();
        return;
      }
      const target = event.target as HTMLElement;
      const filterButton = target.closest<HTMLButtonElement>('[data-library-filter-button]');
      if (filterButton && !filterButton.disabled) {
        const key = filterButton.dataset.libraryFilterButton as LibraryFilterKey | undefined;
        if (!key) return;
        if (this.libraryFilterPopoverKey === key) this.closeLibraryFilterPopover();
        else this.openLibraryFilterPopover(key, filterButton);
        return;
      }
      const clearFilter = target.closest<HTMLElement>('[data-library-clear-filter]');
      if (clearFilter) {
        const key = clearFilter.dataset.libraryClearFilter as LibraryFilterKey | undefined;
        if (!key || !(key in this.libraryFilters)) return;
        this.libraryFilters[key].clear();
        if (this.libraryFilterPopoverKey === key) this.closeLibraryFilterPopover();
        this.refreshLibraryFilterButton(key);
        this.applyLibraryFilters();
        return;
      }
      const remove = target.closest<HTMLButtonElement>('[data-library-delete]');
      if (remove) {
        const key = remove.dataset.libraryDelete;
        if (key) this.deleteLibraryEntry(key);
      }
    });
    this.libraryOverlay.addEventListener('input', (event) => {
      const input = event.target as HTMLInputElement;
      if (input === this.librarySearchInput) {
        this.applyLibraryFilters();
        return;
      }
      if (input.matches('[data-library-formula], [data-library-unit]')) {
        this.handleLibraryCellInput(input);
      }
    });
    this.libraryOverlay.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return;
      const input = event.target as HTMLElement;
      if (
        input.matches(
          '[data-library-new-ecu], [data-library-new-did], [data-library-new-formula], [data-library-new-unit]',
        )
      ) {
        event.preventDefault();
        this.addLibraryEntry();
      }
    });
    this.cspOverlay.addEventListener('change', (event) => {
      const presence = (event.target as HTMLElement).closest<HTMLSelectElement>(
        '[data-csp-presence-filter]',
      );
      if (presence) {
        const mode =
          presence.value === 'existing' || presence.value === 'missing'
            ? presence.value
            : 'all';
        this.cspPresenceMode = mode;
        this.applyCspFilters();
        return;
      }
      const input = (event.target as HTMLElement).closest<HTMLInputElement>('[data-csp-check]');
      if (!input) return;
      const entryIndex = Number(input.dataset.cspCheck);
      if (!Number.isInteger(entryIndex)) return;
      if (input.checked) this.cspSelected.add(entryIndex);
      else this.cspSelected.delete(entryIndex);
      this.updateCspSelectionUi();
    });
    this.cspOverlay.addEventListener('input', (event) => {
      const input = (event.target as HTMLElement).closest<HTMLInputElement>('[data-csp-unit]');
      if (!input) return;
      const entryIndex = Number(input.dataset.cspUnit);
      if (!Number.isInteger(entryIndex)) return;
      this.cspUnits.set(entryIndex, input.value);
    });
    this.cspOverlay.addEventListener('change', (event) => {
      const select = (event.target as HTMLElement).closest<HTMLSelectElement>('[data-csp-choice]');
      if (!select) return;
      const entryIndex = Number(select.dataset.cspChoice);
      if (!Number.isInteger(entryIndex)) return;
      const choice: CspFormulaChoice = select.value === 'replace' ? 'replace' : 'keep';
      this.cspChoices.set(entryIndex, choice);
      if (choice === 'replace') {
        const entry = this.cspEntries.find((item) => item.index === entryIndex);
        if (entry?.exportable) {
          this.cspSelected.add(entryIndex);
          const checkbox = this.cspTableBody.querySelector<HTMLInputElement>(
            `[data-csp-check="${entryIndex}"]`,
          );
          if (checkbox) checkbox.checked = true;
          this.updateCspSelectionUi();
        }
      }
    });
    this.cspOverlay.addEventListener('click', (event) => {
      const button = (event.target as HTMLElement).closest<HTMLButtonElement>(
        '[data-csp-filter-button]',
      );
      if (!button || button.disabled) return;
      const key = button.dataset.cspFilterButton as CspFilterKey | undefined;
      if (!key) return;
      if (this.cspFilterPopoverKey === key) this.closeCspFilterPopover();
      else this.openCspFilterPopover(key, button);
    });
    this.cspActiveFilters.addEventListener('click', (event) => {
      const button = (event.target as HTMLElement).closest<HTMLElement>('[data-csp-clear-filter]');
      if (!button) return;
      const key = button.dataset.cspClearFilter as CspFilterKey | undefined;
      if (!key || !(key in this.cspFilters)) return;
      this.cspFilters[key].clear();
      if (this.cspFilterPopoverKey === key) this.closeCspFilterPopover();
      this.refreshCspFilterButton(key);
      this.applyCspFilters();
    });
    this.cspFilterPopover.addEventListener('click', (event) => {
      const target = event.target as HTMLElement;
      if (target.closest('[data-csp-popover-close], [data-csp-popover-cancel]')) {
        this.closeCspFilterPopover();
        return;
      }
      if (target.closest('[data-csp-popover-clear]')) {
        const key = this.cspFilterPopoverKey;
        if (!key) return;
        this.cspFilters[key].clear();
        this.refreshCspFilterButton(key);
        this.applyCspFilters();
        this.closeCspFilterPopover();
        return;
      }
      if (target.closest('[data-csp-popover-ok]')) this.applyCspFilterPopover();
    });
    this.cspFilterPopover.addEventListener('change', (event) => {
      const target = event.target as HTMLInputElement;
      if (target === this.cspFilterSelectAll) {
        for (const option of this.visibleCspFilterInputs()) option.checked = target.checked;
        this.updateCspSelectAllState();
        return;
      }
      if (!target.matches('[data-csp-filter-option]')) return;
      this.updateCspSelectAllState();
    });
    this.cspFilterSearchInput.addEventListener('input', () => {
      const needle = this.cspFilterSearchInput.value.trim().toLowerCase();
      for (const option of this.cspFilterList.querySelectorAll<HTMLElement>('.filter-option')) {
        const haystack = option.dataset.search ?? '';
        option.classList.toggle('hidden', needle !== '' && !haystack.includes(needle));
      }
      this.updateCspSelectAllState();
    });
    this.libraryFilterPopover.addEventListener('click', (event) => {
      const target = event.target as HTMLElement;
      if (target.closest('[data-library-popover-close], [data-library-popover-cancel]')) {
        this.closeLibraryFilterPopover();
        return;
      }
      if (target.closest('[data-library-popover-clear]')) {
        const key = this.libraryFilterPopoverKey;
        if (!key) return;
        this.libraryFilters[key].clear();
        this.refreshLibraryFilterButton(key);
        this.applyLibraryFilters();
        this.closeLibraryFilterPopover();
        return;
      }
      if (target.closest('[data-library-popover-ok]')) this.applyLibraryFilterPopover();
    });
    this.libraryFilterPopover.addEventListener('change', (event) => {
      const target = event.target as HTMLInputElement;
      if (target === this.libraryFilterSelectAll) {
        for (const option of this.visibleLibraryFilterInputs()) option.checked = target.checked;
        this.updateLibrarySelectAllState();
        return;
      }
      if (!target.matches('[data-library-filter-option]')) return;
      this.updateLibrarySelectAllState();
    });
    this.libraryFilterSearchInput.addEventListener('input', () => {
      const needle = this.libraryFilterSearchInput.value.trim().toLowerCase();
      for (const option of this.libraryFilterList.querySelectorAll<HTMLElement>('.filter-option')) {
        const haystack = option.dataset.search ?? '';
        option.classList.toggle('hidden', needle !== '' && !haystack.includes(needle));
      }
      this.updateLibrarySelectAllState();
    });
    document.addEventListener('pointerdown', (event) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;
      if (
        this.cspFilterPopoverKey != null &&
        !target.closest('[data-csp-filter-popover], [data-csp-filter-button]')
      ) {
        this.closeCspFilterPopover();
      }
      if (
        this.libraryFilterPopoverKey != null &&
        !target.closest('[data-library-filter-popover], [data-library-filter-button]')
      ) {
        this.closeLibraryFilterPopover();
      }
    });
    const handleSettingEvent = (event: Event): void => {
      const input = event.target as
        | HTMLInputElement
        | HTMLTextAreaElement
        | HTMLSelectElement;
      if (input instanceof HTMLTextAreaElement) {
        if (input.dataset.objectDictionary != null) {
          saveCustomObjectDictionaryText(input.value);
        }
        return;
      }
      if (input instanceof HTMLInputElement || input instanceof HTMLSelectElement) {
        const key = input.dataset.setting as keyof VehicleSettings | undefined;
        if (!key || typeof input.value !== 'string') return;
        let value = input.value;
        if (key === 'year') {
          const digits = value.replace(/\D/g, '').slice(0, 4);
          if (digits !== value) input.value = digits;
          input.classList.toggle('invalid', digits.length > 0 && digits.length !== 4);
          value = digits.length === 4 ? digits : '';
        }
        this.settings = { ...this.settings, [key]: value };
        saveVehicleSettings(this.settings);
      }
    };
    this.settingsOverlay.addEventListener('input', handleSettingEvent);
    this.settingsOverlay.addEventListener('change', handleSettingEvent);
    this.ecuFileInput.addEventListener('change', () => {
      const file = this.ecuFileInput.files?.[0];
      this.ecuFileInput.value = '';
      if (!file) return;
      void this.loadEcuFile(file);
    });
    this.genInput.addEventListener('change', () => {
      const file = this.genInput.files?.[0];
      this.genInput.value = '';
      if (!file) return;
      void this.inputGenerator.loadFile(file);
    });
    this.toolsTranscribeSelect.addEventListener('change', () => {
      saveStoredTranscribeModel(this.toolsTranscribeSelect.value);
    });
    onTranscribeModelChange((model) => {
      if (this.toolsTranscribeSelect.value !== model) {
        this.toolsTranscribeSelect.value = model;
      }
    });
    this.libraryInput.addEventListener('change', () => {
      const file = this.libraryInput.files?.[0];
      this.libraryInput.value = '';
      if (!file) return;
      void this.importFormulaLibrary(file);
    });
    this.libraryDidInput.addEventListener('change', () => {
      const file = this.libraryDidInput.files?.[0];
      this.libraryDidInput.value = '';
      if (!file) return;
      void this.importFormulaLibrary(file);
    });
    window.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && this.libraryFilterPopoverKey != null) {
        this.closeLibraryFilterPopover();
        return;
      }
      if (event.key === 'Escape' && this.cspFilterPopoverKey != null) {
        this.closeCspFilterPopover();
        return;
      }
      if (event.key === 'Escape' && !this.libraryOverlay.classList.contains('hidden')) {
        this.closeLibraryEditor();
        return;
      }
      if (event.key === 'Escape' && !this.cspOverlay.classList.contains('hidden')) {
        this.closeCspModal();
        return;
      }
      if (event.key === 'Escape' && !this.helpOverlay.classList.contains('hidden')) {
        this.closeHelp();
        return;
      }
      if (event.key === 'Escape' && !this.toolsOverlay.classList.contains('hidden')) {
        if (!this.ecuFileViewerSection.classList.contains('hidden')) this.closeEcuViewer();
        else this.closeTools();
        return;
      }
      if (event.key !== 'Escape' || this.settingsOverlay.classList.contains('hidden')) {
        if (
          event.key === '?' &&
          this.settingsOverlay.classList.contains('hidden') &&
          this.toolsOverlay.classList.contains('hidden') &&
          this.helpOverlay.classList.contains('hidden') &&
          this.libraryOverlay.classList.contains('hidden') &&
          this.cspOverlay.classList.contains('hidden')
        ) {
          const target = event.target as HTMLElement | null;
          if (
            !target ||
            !(
              ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) ||
              target.isContentEditable
            )
          ) {
            event.preventDefault();
            this.openHelp();
          }
        }
        return;
      }
      if (!this.ecuFileViewerSection.classList.contains('hidden')) this.closeEcuViewer();
      else this.closeSettings();
    });

    this.fileBar.addEventListener('click', (event) => {
      const button = (event.target as HTMLElement).closest<HTMLElement>('[data-remove]');
      if (!button) return;
      this.removeFile(button.dataset.remove ?? '');
    });

    this.tabsEl.addEventListener('click', (event) => {
      const button = (event.target as HTMLElement).closest<HTMLElement>('[data-tab]');
      if (!button) return;
      const tab = button.dataset.tab as Tab | undefined;
      if (tab === 'series' && this.series) {
        this.activeTab = 'series';
        this.updateUi();
      } else if (tab === 'log' && this.log) {
        this.activeTab = 'log';
        this.updateUi();
      }
    });

    this.fileInput.addEventListener('change', () => {
      const files = this.fileInput.files ? [...this.fileInput.files] : [];
      this.fileInput.value = '';
      this.fileInput.accept = this.defaultAccept;
      void this.handleFiles(files);
    });

    window.addEventListener('dragenter', (event) => {
      if (!dragHasFiles(event.dataTransfer)) return;
      event.preventDefault();
      this.dragDepth++;
      this.dropOverlay.classList.remove('hidden');
    });
    window.addEventListener('dragover', (event) => {
      if (!dragHasFiles(event.dataTransfer)) return;
      event.preventDefault();
      try {
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
      } catch {
        // Certains navigateurs refusent l'écriture de dropEffect hors geste natif.
      }
    });
    window.addEventListener('dragleave', (event) => {
      if (!dragHasFiles(event.dataTransfer)) return;
      this.dragDepth = Math.max(0, this.dragDepth - 1);
      if (this.dragDepth === 0) this.dropOverlay.classList.add('hidden');
    });
    window.addEventListener('drop', (event) => {
      const dataTransfer = event.dataTransfer;
      const files = dataTransfer ? Array.from(dataTransfer.files ?? []) : [];
      if (!dataTransfer || (files.length === 0 && !dragHasFiles(dataTransfer))) return;
      event.preventDefault();
      event.stopPropagation();
      this.dragDepth = 0;
      this.dropOverlay.classList.add('hidden');
      if (files.length > 0) void this.handleFiles(files);
    });
  }

  private populateSettingsForm(): void {
    let settingsChanged = false;
    for (const [key, input] of Object.entries(this.settingsInputs)) {
      let value = this.settings[key as keyof VehicleSettings] ?? '';
      if (input instanceof HTMLSelectElement) {
        // N'affiche que les choix définis : une ancienne valeur libre
        // (ex. « Renault 5 E-Tech 26b ») est écartée de la liste.
        const exists = [...input.options].some((option) => option.value === value);
        if (!exists) {
          if (value !== '') {
            value = '';
            this.settings = {
              ...this.settings,
              [key]: '',
            };
            settingsChanged = true;
          }
        }
      }
      if (key === 'year') {
        input.classList.toggle('invalid', value.length > 0 && value.length !== 4);
      }
      input.value = value;
    }
    if (settingsChanged) saveVehicleSettings(this.settings);
    const objectDictionary = this.root.querySelector<HTMLTextAreaElement>(
      '[data-object-dictionary]',
    );
    if (objectDictionary) objectDictionary.value = loadObjectDictionaryText();
    this.updateEcuFileUi();
  }

  private updateEcuFileUi(): void {
    const hasFile = Boolean(this.settings.ecuFileName && this.settings.ecuFileContent);
    const pickBtn = this.root.querySelector<HTMLButtonElement>('[data-action="pick-ecu-file"]');
    pickBtn?.classList.toggle('hidden', hasFile);
    this.ecuFileLink.classList.toggle('hidden', !hasFile);
    this.changeEcuFileBtn.classList.toggle('hidden', !hasFile);
    this.ecuFileLink.textContent = hasFile ? this.settings.ecuFileName : '';
    if (!hasFile) this.closeEcuViewer();
  }

  private openSettings(): void {
    this.populateSettingsForm();
    this.closeEcuViewer();
    this.settingsOverlay.classList.remove('hidden');
    const firstInput = Object.values(this.settingsInputs)[0];
    firstInput?.focus();
  }

  private closeSettings(): void {
    this.closeEcuViewer();
    this.settingsOverlay.classList.add('hidden');
  }

  private openTools(): void {
    this.populateSettingsForm();
    const objectDictionary = this.root.querySelector<HTMLTextAreaElement>(
      '[data-object-dictionary]',
    );
    if (objectDictionary) objectDictionary.value = loadObjectDictionaryText();
    this.closeEcuViewer();
    this.toolsOverlay.classList.remove('hidden');
    objectDictionary?.focus();
  }

  private closeTools(): void {
    this.closeEcuViewer();
    this.toolsOverlay.classList.add('hidden');
  }

  private openHelp(): void {
    this.helpOverlay.classList.remove('hidden');
  }

  private closeHelp(): void {
    this.helpOverlay.classList.add('hidden');
  }

  private async loadEcuFile(file: File): Promise<void> {
    try {
      const content = sanitizeEcuContent(await file.text());
      if (!content.trim()) throw new Error('fichier vide.');
      this.settings = { ...this.settings, ecuFileName: file.name, ecuFileContent: content };
      saveVehicleSettings(this.settings);
      this.updateEcuFileUi();
      this.openEcuViewer();
      this.toast(`Calculateurs chargés : ${file.name}`, 'success');
    } catch (error) {
      this.toast(
        `${file.name} : ${error instanceof Error ? error.message : 'lecture impossible.'}`,
        'error',
        6500,
      );
    }
  }

  private async exportFormulaLibrary(): Promise<void> {
    purgeLegacyLibraryKeys();
    const formulas: Record<string, string> = {};
    const units: Record<string, string> = {};
    try {
      for (let index = 0; index < localStorage.length; index++) {
        const key = localStorage.key(index);
        if (!key) continue;
        if (key.startsWith(FORMULA_KEY_PREFIX)) {
          const libraryKey = key.slice(FORMULA_KEY_PREFIX.length);
          if (isEcuDidKey(libraryKey)) {
            formulas[libraryKey] = localStorage.getItem(key) ?? '';
          }
        } else if (key.startsWith(UNIT_KEY_PREFIX)) {
          const libraryKey = key.slice(UNIT_KEY_PREFIX.length);
          if (isEcuDidKey(libraryKey)) {
            units[libraryKey] = localStorage.getItem(key) ?? '';
          }
        }
      }
    } catch {
      // stockage indisponible
    }
    const count = Object.keys(formulas).length + Object.keys(units).length;
    const payload = {
      app: 'ev-data-viewer',
      type: 'formula-library',
      version: 1,
      formulas,
      units,
    };
    try {
      const result = await saveTextWithPicker({
        fileName: 'ev-data-viewer_bibliotheque.json',
        content: `${JSON.stringify(payload, null, 2)}\n`,
        description: 'Bibliothèque de formules',
        accept: { 'application/json': ['.json'] },
        mimeType: 'application/json',
      });
      if (!result) return;
      this.toast(
        result.direct
          ? `Bibliothèque enregistrée : ${result.name} (${count} entrée(s)).`
          : `Bibliothèque exportée : ${result.name} (${count} entrée(s)).`,
        'success',
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : "Échec de l'enregistrement.";
      this.toast(`Bibliothèque : ${message}`, 'error', 6500);
    }
  }

  private loadStoredLibraryFile(): void {
    try {
      const raw = localStorage.getItem(LIBRARY_FILE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as {
        name?: unknown;
        kind?: unknown;
        content?: unknown;
      } | null;
      if (!parsed || typeof parsed.name !== 'string' || typeof parsed.content !== 'string') {
        return;
      }
      if (parsed.kind !== 'json' && parsed.kind !== 'csp' && parsed.kind !== 'csv') return;
      this.libraryFile = {
        name: parsed.name,
        kind: parsed.kind,
        content: parsed.content,
      };
    } catch {
      // stockage indisponible ou valeur corrompue
    }
  }

  private saveLibraryFile(): void {
    try {
      if (this.libraryFile) {
        localStorage.setItem(LIBRARY_FILE_KEY, JSON.stringify(this.libraryFile));
      } else {
        localStorage.removeItem(LIBRARY_FILE_KEY);
      }
    } catch {
      // stockage indisponible : le fichier reste sélectionné pour la session
    }
  }

  private updateLibraryFileUi(): void {
    const file = this.libraryFile;
    this.libraryFileLink.classList.toggle('hidden', !file);
    this.libraryFileLink.textContent = file ? file.name : '';
    this.libraryFileLink.title = file ? `Ouvrir ${file.name}` : '';
  }

  private openSelectedLibraryFile(): void {
    const file = this.libraryFile;
    if (!file) return;
    if (file.kind === 'json') {
      this.openLibraryEditor();
      return;
    }
    void this.openCspPreviewContent(file.name, file.content, file.kind === 'csv');
  }

  private async importFormulaLibrary(file: File): Promise<void> {
    let content: string;
    try {
      content = await file.text();
    } catch {
      this.toast(`${file.name} : lecture impossible.`, 'error', 6500);
      return;
    }
    if (isCspCandidate(file) || isPidsCsvCandidate(file)) {
      const kind = isPidsCsvCandidate(file) ? 'csv' : 'csp';
      this.libraryFile = { name: file.name, kind, content };
      this.saveLibraryFile();
      this.updateLibraryFileUi();
      await this.openCspPreviewContent(file.name, content, kind === 'csv');
      return;
    }
    try {
      const parsed = JSON.parse(content) as {
        formulas?: unknown;
        units?: unknown;
      } | null;
      if (!parsed || typeof parsed !== 'object') {
        throw new Error('format JSON invalide.');
      }
      let count = 0;
      const apply = (value: unknown, prefix: string) => {
        if (!value || typeof value !== 'object') return;
        for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
          if (!isEcuDidKey(key)) continue;
          if (typeof entry === 'string') {
            localStorage.setItem(prefix + key, entry);
            count++;
          }
        }
      };
      apply(parsed.formulas, FORMULA_KEY_PREFIX);
      apply(parsed.units, UNIT_KEY_PREFIX);
      if (count === 0) throw new Error('aucune formule ou unité trouvée.');
      this.libraryFile = { name: file.name, kind: 'json', content };
      this.saveLibraryFile();
      this.updateLibraryFileUi();
      this.seriesView?.reloadFormulaLibrary();
      this.logView?.reloadFormulaLibrary();
      this.toast(`Bibliothèque importée : ${count} entrée(s).`, 'success');
      this.openLibraryEditor();
    } catch (error) {
      this.toast(
        `${file.name} : ${error instanceof Error ? error.message : 'bibliothèque invalide.'}`,
        'error',
        6500,
      );
    }
  }

  private async openCspPreviewContent(name: string, content: string, pids: boolean): Promise<void> {
    try {
      const entries = pids
        ? parsePidsCsvFile(content)
        : parseCspFile(content);
      this.cspEntries = entries;
      this.cspSelected.clear();
      this.cspUnits.clear();
      this.cspExistingFormulas.clear();
      this.cspChoices.clear();
      this.cspFilters = emptyCspFilters();
      this.cspPresenceMode = 'all';
      this.cspPresenceFilter.value = 'all';
      this.closeCspFilterPopover();
      const existingKeys = new Set<string>();
      for (const entry of entries) {
        let existingUnit = '';
        if (entry.key) {
          try {
            existingUnit = localStorage.getItem(`${UNIT_KEY_PREFIX}${entry.key}`) ?? '';
          } catch {
            existingUnit = '';
          }
          if (!existingKeys.has(entry.key)) {
            existingKeys.add(entry.key);
            let existingFormula = '';
            try {
              existingFormula = localStorage.getItem(`${FORMULA_KEY_PREFIX}${entry.key}`) ?? '';
            } catch {
              existingFormula = '';
            }
            if (existingFormula.trim() !== '') {
              this.cspExistingFormulas.set(entry.key, existingFormula);
            }
          }
          if (this.cspExistingFormulas.has(entry.key)) {
            this.cspChoices.set(entry.index, 'keep');
          }
        }
        const proposedUnit = entry.suggestedUnit ?? cspUnitLabel(entry.unitCode);
        this.cspUnits.set(
          entry.index,
          existingUnit.trim() !== '' ? existingUnit : proposedUnit,
        );
      }
      this.buildCspFilterOptions();
      this.renderCspTable(entries);
      this.renderCspActiveFilters();
      this.updateCspSelectionUi();
      this.cspOverlay.classList.remove('hidden');
    } catch (error) {
      this.toast(
        `${name} : ${error instanceof Error ? error.message : 'fichier de formules invalide.'}`,
        'error',
        6500,
      );
    }
  }

  private cspEntryFilterValue(entry: CspEntry, key: CspFilterKey): string {
    switch (key) {
      case 'key':
        return entry.key;
      case 'name':
        return entry.name;
      case 'command':
        return entry.command;
      case 'baseFormula':
        return entry.baseFormula;
      case 'convertedFormula':
        return entry.convertedFormula ?? '';
      case 'existing':
        return entry.key ? (this.cspExistingFormulas.get(entry.key) ?? '') : '';
      case 'unit':
        return (this.cspUnits.get(entry.index) ?? '').trim();
      case 'status':
        return entry.exportable
          ? 'Convertible'
          : (entry.conversionError ?? 'Non convertible');
    }
  }

  private matchesCspFilters(entry: CspEntry): boolean {
    if (this.cspPresenceMode !== 'all') {
      const inLibrary = entry.key !== '' && this.cspExistingFormulas.has(entry.key);
      if (this.cspPresenceMode === 'existing' && !inLibrary) return false;
      if (this.cspPresenceMode === 'missing' && inLibrary) return false;
    }
    for (const key of CSP_FILTER_KEYS) {
      const selected = this.cspFilters[key];
      if (selected.size === 0) continue;
      const raw = this.cspEntryFilterValue(entry, key);
      const value = raw === '' ? CSP_EMPTY_FILTER : raw;
      if (!selected.has(value)) return false;
    }
    return true;
  }

  private visibleCspEntries(): CspEntry[] {
    return this.cspEntries.filter((entry) => this.matchesCspFilters(entry));
  }

  private buildCspFilterOptions(): void {
    const maps: Record<CspFilterKey, Map<string, string>> = {
      key: new Map(),
      name: new Map(),
      command: new Map(),
      baseFormula: new Map(),
      convertedFormula: new Map(),
      existing: new Map(),
      unit: new Map(),
      status: new Map(),
    };
    for (const entry of this.cspEntries) {
      for (const key of CSP_FILTER_KEYS) {
        const raw = this.cspEntryFilterValue(entry, key);
        const value = raw === '' ? CSP_EMPTY_FILTER : raw;
        const label = raw === '' ? '—' : raw;
        if (!maps[key].has(value)) maps[key].set(value, label);
      }
    }
    for (const key of CSP_FILTER_KEYS) {
      const entries = [...maps[key].entries()].sort((a, b) => {
        if (a[0] === CSP_EMPTY_FILTER) return 1;
        if (b[0] === CSP_EMPTY_FILTER) return -1;
        return a[1].localeCompare(b[1], 'fr', { numeric: true, sensitivity: 'base' });
      });
      const allowed = new Set(entries.map(([value]) => value));
      for (const value of [...this.cspFilters[key]]) {
        if (!allowed.has(value)) this.cspFilters[key].delete(value);
      }
      this.cspFilterOptions[key] = entries;
      const button = this.cspOverlay.querySelector<HTMLButtonElement>(
        `[data-csp-filter-button="${key}"]`,
      );
      if (button) button.disabled = entries.length === 0;
      this.refreshCspFilterButton(key);
    }
  }

  private refreshCspFilterButton(key: CspFilterKey): void {
    const button = this.cspOverlay.querySelector<HTMLButtonElement>(
      `[data-csp-filter-button="${key}"]`,
    );
    if (!button) return;
    const labelByValue = new Map(this.cspFilterOptions[key]);
    const selectedLabels = [...this.cspFilters[key]].map(
      (value) => labelByValue.get(value) ?? value,
    );
    const active = selectedLabels.length > 0;
    button.classList.toggle('active', active);
    button.parentElement?.classList.toggle('filtered', active);
    button.title =
      `${CSP_FILTER_TITLES[key]} : ` +
      (active ? selectedLabels.join(', ') : 'toutes les valeurs');
    button.setAttribute(
      'aria-label',
      `${CSP_FILTER_TITLES[key]} — ${active ? selectedLabels.join(', ') : 'toutes les valeurs'}`,
    );
  }

  private visibleCspFilterInputs(): HTMLInputElement[] {
    return Array.from(this.cspFilterList.querySelectorAll<HTMLElement>('.filter-option'))
      .filter((option) => !option.classList.contains('hidden'))
      .map((option) => option.querySelector<HTMLInputElement>('[data-csp-filter-option]'))
      .filter((input): input is HTMLInputElement => input != null);
  }

  private updateCspSelectAllState(): void {
    const visible = this.visibleCspFilterInputs();
    const checked = visible.filter((input) => input.checked).length;
    this.cspFilterSelectAll.checked = visible.length > 0 && checked === visible.length;
    this.cspFilterSelectAll.indeterminate = checked > 0 && checked < visible.length;
  }

  private openCspFilterPopover(key: CspFilterKey, anchor: HTMLElement): void {
    const entries = this.cspFilterOptions[key];
    if (!entries || entries.length === 0) return;
    if (this.cspFilterPopoverKey != null) this.closeCspFilterPopover();
    this.cspFilterPopoverKey = key;
    this.cspFilterPopoverTitle.textContent = `${CSP_FILTER_TITLES[key]} (${entries.length})`;
    this.cspFilterSearchInput.value = '';
    this.cspFilterSearchWrap.classList.toggle('hidden', entries.length <= 6);
    const selected = this.cspFilters[key];
    this.cspFilterList.replaceChildren();
    const fragment = document.createDocumentFragment();
    for (const [value, label] of entries) {
      const option = document.createElement('label');
      option.className = 'filter-option';
      option.dataset.search = `${label} ${value}`.toLowerCase();
      option.title = label;
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.dataset.cspFilterOption = '';
      input.value = value;
      input.checked = selected.has(value);
      const text = document.createElement('span');
      text.textContent = label;
      option.append(input, text);
      fragment.appendChild(option);
    }
    this.cspFilterList.appendChild(fragment);
    this.updateCspSelectAllState();
    this.cspFilterPopover.classList.remove('hidden');
    const rect = anchor.getBoundingClientRect();
    const popRect = this.cspFilterPopover.getBoundingClientRect();
    let left = rect.left;
    if (left + popRect.width > window.innerWidth - 8) {
      left = window.innerWidth - popRect.width - 8;
    }
    let top = rect.bottom + 4;
    if (top + popRect.height > window.innerHeight - 8) {
      top = rect.top - popRect.height - 4;
    }
    this.cspFilterPopover.style.left = `${Math.max(8, left)}px`;
    this.cspFilterPopover.style.top = `${Math.max(8, top)}px`;
    if (!this.cspFilterSearchWrap.classList.contains('hidden')) {
      this.cspFilterSearchInput.focus();
    }
  }

  private applyCspFilterPopover(): void {
    const key = this.cspFilterPopoverKey;
    if (!key) return;
    const selected = new Set(
      Array.from(
        this.cspFilterList.querySelectorAll<HTMLInputElement>(
          '[data-csp-filter-option]:checked',
        ),
        (input) => input.value,
      ),
    );
    this.cspFilters[key] = selected;
    this.refreshCspFilterButton(key);
    this.applyCspFilters();
    this.closeCspFilterPopover();
  }

  private closeCspFilterPopover(): void {
    if (this.cspFilterPopoverKey == null) return;
    this.cspFilterPopoverKey = null;
    this.cspFilterPopover.classList.add('hidden');
  }

  private applyCspFilters(): void {
    const visible = this.visibleCspEntries();
    this.renderCspTable(visible);
    this.renderCspActiveFilters();
    this.updateCspSelectionUi();
  }

  private renderCspActiveFilters(): void {
    const chips: HTMLElement[] = [];
    for (const key of CSP_FILTER_KEYS) {
      const selected = this.cspFilters[key];
      if (selected.size === 0) continue;
      const labelByValue = new Map(this.cspFilterOptions[key]);
      const labels = [...selected].map((value) => labelByValue.get(value) ?? value);
      const display =
        labels.length <= 3
          ? labels.join(', ')
          : `${labels.slice(0, 3).join(', ')} +${labels.length - 3}`;
      const chip = document.createElement('span');
      chip.className = 'active-filter-chip';
      const text = document.createElement('span');
      text.textContent = `${CSP_FILTER_TITLES[key]} : ${display}`;
      text.title = `${CSP_FILTER_TITLES[key]} : ${labels.join(', ')}`;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'active-filter-remove';
      remove.textContent = '×';
      remove.title = 'Retirer ce filtre';
      remove.dataset.cspClearFilter = key;
      remove.setAttribute('aria-label', `Retirer le filtre ${CSP_FILTER_TITLES[key]}`);
      chip.append(text, remove);
      chips.push(chip);
    }
    if (chips.length === 0) {
      this.cspActiveFilters.classList.add('hidden');
      this.cspActiveFilters.replaceChildren();
      return;
    }
    this.cspActiveFilters.classList.remove('hidden');
    this.cspActiveFilters.replaceChildren(...chips);
  }

  private renderCspTable(entries: CspEntry[]): void {
    const keyCounts = new Map<string, number>();
    for (const entry of this.cspEntries) {
      if (!entry.key) continue;
      keyCounts.set(entry.key, (keyCounts.get(entry.key) ?? 0) + 1);
    }
    const fragment = document.createDocumentFragment();
    for (const entry of entries) {
      const existingFormula = entry.key ? this.cspExistingFormulas.get(entry.key) : undefined;
      const tr = document.createElement('tr');
      if (!entry.exportable) tr.classList.add('csp-row-disabled');
      if (existingFormula != null) tr.classList.add('csp-row-existing');

      const addCell = (
        className: string,
        content: string | Node,
        title?: string,
      ): HTMLTableCellElement => {
        const td = document.createElement('td');
        if (className) td.className = className;
        td.append(content);
        if (title) td.title = title;
        tr.appendChild(td);
        return td;
      };

      const keyCell = document.createElement('td');
      keyCell.className = 'csp-key-cell mono';
      const keyText = document.createElement('span');
      keyText.textContent = entry.key || '—';
      keyCell.appendChild(keyText);
      const duplicates = entry.key ? (keyCounts.get(entry.key) ?? 0) : 0;
      if (duplicates > 1) {
        const badge = document.createElement('span');
        badge.className = 'csp-badge';
        badge.textContent = `Doublon ×${duplicates}`;
        badge.title = 'Plusieurs lignes partagent cette clé ECU-DID ; la dernière ligne cochée sera retenue.';
        keyCell.appendChild(badge);
      }
      tr.appendChild(keyCell);

      const nameCell = document.createElement('td');
      const nameMain = document.createElement('div');
      nameMain.className = 'csp-cell-main';
      nameMain.textContent = entry.name;
      nameCell.appendChild(nameMain);
      if (entry.shortName && entry.shortName !== entry.name) {
        const nameSub = document.createElement('div');
        nameSub.className = 'csp-cell-sub mono';
        nameSub.textContent = entry.shortName;
        nameCell.appendChild(nameSub);
      }
      tr.appendChild(nameCell);

      const commandCell = document.createElement('td');
      commandCell.className = 'mono';
      commandCell.textContent = entry.command || '—';
      if (entry.header) commandCell.title = `HDR ${entry.header}`;
      tr.appendChild(commandCell);

      const baseCode = document.createElement('code');
      baseCode.textContent = entry.baseFormula || '—';
      addCell('csp-formula-cell', baseCode, entry.baseFormula);

      const convertedCode = document.createElement('code');
      convertedCode.textContent = entry.convertedFormula ?? '—';
      if (entry.conversionError) convertedCode.title = entry.conversionError;
      addCell('csp-formula-cell csp-converted-cell', convertedCode, entry.convertedFormula ?? '');

      const existingCell = document.createElement('td');
      existingCell.className = 'csp-existing-cell';
      if (existingFormula != null) {
        const existingCode = document.createElement('code');
        existingCode.textContent = existingFormula;
        existingCode.title = existingFormula;
        existingCell.appendChild(existingCode);
        const meta = document.createElement('div');
        meta.className = 'csp-existing-meta';
        const badge = document.createElement('span');
        badge.className = 'csp-badge csp-badge-existing';
        badge.textContent = 'Déjà dans la bibliothèque';
        meta.appendChild(badge);
        existingCell.appendChild(meta);
        const select = document.createElement('select');
        select.className = 'csp-choice-select';
        select.dataset.cspChoice = String(entry.index);
        select.disabled = !entry.exportable;
        const keepOption = document.createElement('option');
        keepOption.value = 'keep';
        keepOption.textContent = 'Garder l’actuelle';
        const replaceOption = document.createElement('option');
        replaceOption.value = 'replace';
        replaceOption.textContent = 'Remplacer par la convertie';
        select.append(keepOption, replaceOption);
        select.value = this.cspChoices.get(entry.index) ?? 'keep';
        select.setAttribute(
          'aria-label',
          `Choix de formule pour ${entry.key}${entry.name ? ` — ${entry.name}` : ''}`,
        );
        select.title =
          'Choisir si la formule actuelle est conservée ou remplacée lors de l’export';
        existingCell.appendChild(select);
      } else {
        const none = document.createElement('span');
        none.className = 'csp-no-existing';
        none.textContent = '—';
        existingCell.appendChild(none);
      }
      tr.appendChild(existingCell);

      const unitCell = document.createElement('td');
      unitCell.className = 'csp-unit-cell';
      const unitInput = document.createElement('input');
      unitInput.type = 'text';
      unitInput.className = 'csp-unit-input';
      unitInput.value = this.cspUnits.get(entry.index) ?? '';
      unitInput.placeholder = 'ex. kW';
      unitInput.dataset.cspUnit = String(entry.index);
      unitInput.disabled = !entry.exportable;
      unitInput.spellcheck = false;
      unitInput.autocomplete = 'off';
      unitInput.setAttribute(
        'aria-label',
        `Unité pour ${entry.key || entry.name}`,
      );
      const mappedUnit = entry.suggestedUnit ?? cspUnitLabel(entry.unitCode);
      unitInput.title = entry.suggestedUnit
        ? `Unité proposée depuis le fichier CSV — modifiable`
        : entry.unitCode != null
          ? mappedUnit
            ? `Unité proposée depuis le code Car Scanner UN ${entry.unitCode} — modifiable`
            : `Code Car Scanner UN ${entry.unitCode} sans correspondance connue — modifiable`
          : 'Unité associée au couple ECU-DID';
      unitCell.appendChild(unitInput);
      tr.appendChild(unitCell);

      const status = entry.exportable ? 'Convertible' : (entry.conversionError ?? 'Non convertible');
      const statusCell = addCell(
        entry.exportable ? 'csp-status-ok' : 'csp-status-error',
        status,
        status,
      );
      statusCell.classList.add('csp-status-cell');

      const checkCell = document.createElement('td');
      checkCell.className = 'csp-check-col';
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.dataset.cspCheck = String(entry.index);
      checkbox.disabled = !entry.exportable;
      checkbox.checked = this.cspSelected.has(entry.index);
      checkbox.setAttribute(
        'aria-label',
        entry.exportable
          ? `Exporter ${entry.key} — ${entry.name} vers la bibliothèque`
          : `Ligne non exportable : ${entry.name}`,
      );
      if (!entry.exportable) checkbox.title = entry.conversionError ?? 'Ligne non exportable.';
      checkCell.appendChild(checkbox);
      tr.appendChild(checkCell);

      fragment.appendChild(tr);
    }
    this.cspTableBody.replaceChildren(fragment);
  }

  private setCspSelection(select: boolean): void {
    const visible = this.visibleCspEntries();
    if (select) {
      for (const entry of visible) {
        if (entry.exportable) this.cspSelected.add(entry.index);
      }
    } else {
      for (const entry of visible) this.cspSelected.delete(entry.index);
    }
    for (const input of this.cspTableBody.querySelectorAll<HTMLInputElement>('[data-csp-check]')) {
      const entryIndex = Number(input.dataset.cspCheck);
      input.checked = this.cspSelected.has(entryIndex);
    }
    this.updateCspSelectionUi();
  }

  private updateCspSelectionUi(): void {
    const visible = this.visibleCspEntries();
    const exportable = this.cspEntries.filter((entry) => entry.exportable);
    const selected = exportable.filter((entry) => this.cspSelected.has(entry.index)).length;
    const existing = this.cspEntries.filter(
      (entry) => entry.key !== '' && this.cspExistingFormulas.has(entry.key),
    ).length;
    const filtered = visible.length !== this.cspEntries.length;
    this.cspSummary.textContent =
      (filtered
        ? `${visible.length} / ${this.cspEntries.length} entrée(s) affichée(s) · `
        : `${this.cspEntries.length} entrée(s) · `) +
      `${exportable.length} convertible(s) · ` +
      `${existing} déjà dans la bibliothèque · ${selected} sélectionnée(s)`;
    this.cspExportBtn.disabled = selected === 0;
  }

  private exportCspToLibrary(): void {
    const formulas = buildCspLibraryFormulas(
      this.cspEntries,
      this.cspSelected,
      this.cspChoices,
    );
    const units = buildCspLibraryUnits(this.cspEntries, this.cspSelected, this.cspUnits);
    const keys = Object.keys(formulas);
    if (keys.length === 0) {
      this.toast('Aucune formule sélectionnée à exporter.', 'info');
      return;
    }
    try {
      let overwritten = 0;
      for (const key of keys) {
        const storageKey = `${FORMULA_KEY_PREFIX}${key}`;
        if (localStorage.getItem(storageKey) !== null) overwritten++;
        localStorage.setItem(storageKey, formulas[key]);
      }
      let unitCount = 0;
      for (const [key, unit] of Object.entries(units)) {
        localStorage.setItem(`${UNIT_KEY_PREFIX}${key}`, unit);
        unitCount++;
      }
      this.seriesView?.reloadFormulaLibrary();
      this.logView?.reloadFormulaLibrary();
      this.closeCspModal();
      this.toast(
        `Bibliothèque mise à jour : ${keys.length} formule(s) exportée(s)` +
          (unitCount > 0 ? ` et ${unitCount} unité(s)` : '') +
          (overwritten > 0 ? ` (${overwritten} remplacée(s))` : '') +
          '.',
        'success',
      );
    } catch {
      this.toast(
        'Stockage local indisponible : impossible d’écrire dans la bibliothèque.',
        'error',
        6500,
      );
    }
  }

  private closeCspModal(): void {
    this.closeCspFilterPopover();
    this.cspOverlay.classList.add('hidden');
    this.cspEntries = [];
    this.cspSelected.clear();
    this.cspUnits.clear();
    this.cspExistingFormulas.clear();
    this.cspChoices.clear();
    this.cspFilters = emptyCspFilters();
    this.cspPresenceMode = 'all';
    this.cspPresenceFilter.value = 'all';
    this.cspFilterOptions = emptyCspFilterOptions();
    this.cspActiveFilters.classList.add('hidden');
    this.cspActiveFilters.replaceChildren();
    this.cspTableBody.replaceChildren();
  }

  private getLibraryStorage(): Storage | null {
    try {
      return window.localStorage;
    } catch {
      return null;
    }
  }

  private warnLibraryStorage(): void {
    if (this.libraryStorageWarned) return;
    this.libraryStorageWarned = true;
    this.toast(
      'Stockage local indisponible : les modifications ne pourront pas être conservées.',
      'error',
      6500,
    );
  }

  private openLibraryEditor(): void {
    this.closeLibraryFilterPopover();
    this.libraryEntries = readFormulaLibrary(this.getLibraryStorage());
    this.libraryFilters = emptyLibraryFilters();
    this.libraryFilterOptions = emptyLibraryFilterOptions();
    this.librarySearchInput.value = '';
    this.libraryNewEcuInput.value = '';
    this.libraryNewDidInput.value = '';
    this.libraryNewFormulaInput.value = '';
    this.libraryNewUnitInput.value = '';
    this.libraryStorageWarned = false;
    this.renderLibraryTable();
    this.libraryOverlay.classList.remove('hidden');
    if (this.libraryEntries.length === 0) this.libraryNewEcuInput.focus();
    else this.librarySearchInput.focus();
  }

  private closeLibraryEditor(): void {
    this.flushLibraryRefresh();
    this.closeLibraryFilterPopover();
    this.libraryOverlay.classList.add('hidden');
  }

  private scheduleLibraryRefresh(): void {
    if (this.libraryRefreshTimer != null) window.clearTimeout(this.libraryRefreshTimer);
    this.libraryRefreshTimer = window.setTimeout(() => {
      this.libraryRefreshTimer = null;
      this.seriesView?.reloadFormulaLibrary();
      this.logView?.reloadFormulaLibrary();
    }, 120);
  }

  private flushLibraryRefresh(): void {
    if (this.libraryRefreshTimer == null) return;
    window.clearTimeout(this.libraryRefreshTimer);
    this.libraryRefreshTimer = null;
    this.seriesView?.reloadFormulaLibrary();
    this.logView?.reloadFormulaLibrary();
  }

  private renderLibraryTable(): void {
    const fragment = document.createDocumentFragment();
    if (this.libraryEntries.length === 0) {
      const row = document.createElement('tr');
      row.className = 'library-empty-row';
      row.dataset.libraryEmptyRow = '';
      const cell = document.createElement('td');
      cell.colSpan = 5;
      cell.textContent =
        'Aucune formule ni unité dans la bibliothèque. Ajoutez une entrée ci-dessus ou importez un fichier .json / .csp / .csv.';
      row.appendChild(cell);
      fragment.appendChild(row);
      this.libraryTbody.replaceChildren(fragment);
      this.buildLibraryFilterOptions();
      this.applyLibraryFilters();
      return;
    }

    for (const entry of this.libraryEntries) {
      const row = document.createElement('tr');
      row.dataset.libraryKey = entry.key;
      const parts = splitLibraryKey(entry.key) ?? { ecu: entry.key, did: '' };

      const ecuCell = document.createElement('td');
      ecuCell.className = 'library-key-cell mono';
      ecuCell.textContent = parts.ecu || '—';
      ecuCell.title = parts.ecu;
      row.appendChild(ecuCell);

      const didCell = document.createElement('td');
      didCell.className = 'library-key-cell mono';
      didCell.textContent = parts.did || '—';
      didCell.title = parts.did;
      row.appendChild(didCell);

      const formulaCell = document.createElement('td');
      const formulaInput = document.createElement('input');
      formulaInput.type = 'text';
      formulaInput.className = 'library-cell-input library-formula-input mono';
      formulaInput.dataset.libraryFormula = entry.key;
      formulaInput.value = entry.formula;
      formulaInput.placeholder = '—';
      formulaInput.autocomplete = 'off';
      formulaInput.spellcheck = false;
      formulaInput.title = 'Modifier la formule';
      formulaInput.setAttribute('aria-label', `Formule ${entry.key}`);
      formulaCell.appendChild(formulaInput);
      row.appendChild(formulaCell);

      const unitCell = document.createElement('td');
      const unitInput = document.createElement('input');
      unitInput.type = 'text';
      unitInput.className = 'library-cell-input';
      unitInput.dataset.libraryUnit = entry.key;
      unitInput.value = entry.unit;
      unitInput.placeholder = '—';
      unitInput.autocomplete = 'off';
      unitInput.title = 'Modifier l’unité';
      unitInput.setAttribute('aria-label', `Unité ${entry.key}`);
      unitCell.appendChild(unitInput);
      row.appendChild(unitCell);

      const actionCell = document.createElement('td');
      const deleteButton = document.createElement('button');
      deleteButton.type = 'button';
      deleteButton.className = 'btn small danger library-delete-btn';
      deleteButton.dataset.libraryDelete = entry.key;
      deleteButton.textContent = 'Supprimer';
      deleteButton.title = `Supprimer ${entry.key} de la bibliothèque`;
      deleteButton.setAttribute('aria-label', `Supprimer ${entry.key}`);
      actionCell.appendChild(deleteButton);
      row.appendChild(actionCell);

      fragment.appendChild(row);
    }
    this.libraryTbody.replaceChildren(fragment);
    this.buildLibraryFilterOptions();
    this.applyLibraryFilters();
  }

  private libraryEntryParts(entry: FormulaLibraryEntry): { ecu: string; did: string } {
    const parts = splitLibraryKey(entry.key);
    return parts ?? { ecu: entry.key, did: '' };
  }

  private libraryEntryFilterValue(entry: FormulaLibraryEntry, key: LibraryFilterKey): string {
    if (key === 'formula') return entry.formula.trim();
    if (key === 'unit') return entry.unit.trim();
    const parts = this.libraryEntryParts(entry);
    return key === 'ecu' ? parts.ecu : parts.did;
  }

  private matchesLibraryFilters(entry: FormulaLibraryEntry): boolean {
    for (const key of LIBRARY_FILTER_KEYS) {
      const selected = this.libraryFilters[key];
      if (selected.size === 0) continue;
      const raw = this.libraryEntryFilterValue(entry, key);
      const value = raw === '' ? LIBRARY_EMPTY_FILTER : raw;
      if (!selected.has(value)) return false;
    }
    const needle = this.librarySearchInput.value.trim().toLowerCase();
    if (needle === '') return true;
    const parts = this.libraryEntryParts(entry);
    const haystack = [
      entry.key,
      parts.ecu,
      parts.did,
      entry.formula,
      entry.unit,
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(needle);
  }

  private buildLibraryFilterOptions(): void {
    const maps: Record<LibraryFilterKey, Map<string, string>> = {
      ecu: new Map(),
      did: new Map(),
      formula: new Map(),
      unit: new Map(),
    };
    for (const entry of this.libraryEntries) {
      for (const key of LIBRARY_FILTER_KEYS) {
        const raw = this.libraryEntryFilterValue(entry, key);
        const value = raw === '' ? LIBRARY_EMPTY_FILTER : raw;
        const label = raw === '' ? '—' : raw;
        if (!maps[key].has(value)) maps[key].set(value, label);
      }
    }
    for (const key of LIBRARY_FILTER_KEYS) {
      const entries = [...maps[key].entries()].sort((a, b) => {
        if (a[0] === LIBRARY_EMPTY_FILTER) return 1;
        if (b[0] === LIBRARY_EMPTY_FILTER) return -1;
        return a[1].localeCompare(b[1], 'fr', { numeric: true, sensitivity: 'base' });
      });
      const allowed = new Set(entries.map(([value]) => value));
      for (const value of [...this.libraryFilters[key]]) {
        if (!allowed.has(value)) this.libraryFilters[key].delete(value);
      }
      this.libraryFilterOptions[key] = entries;
      const button = this.libraryOverlay.querySelector<HTMLButtonElement>(
        `[data-library-filter-button="${key}"]`,
      );
      if (button) button.disabled = entries.length === 0;
      this.refreshLibraryFilterButton(key);
    }
  }

  private refreshLibraryFilterButton(key: LibraryFilterKey): void {
    const button = this.libraryOverlay.querySelector<HTMLButtonElement>(
      `[data-library-filter-button="${key}"]`,
    );
    if (!button) return;
    const labelByValue = new Map(this.libraryFilterOptions[key]);
    const selectedLabels = [...this.libraryFilters[key]].map(
      (value) => labelByValue.get(value) ?? value,
    );
    const active = selectedLabels.length > 0;
    button.classList.toggle('active', active);
    button.parentElement?.classList.toggle('filtered', active);
    button.title =
      `${LIBRARY_FILTER_TITLES[key]} : ` +
      (active ? selectedLabels.join(', ') : 'toutes les valeurs');
    button.setAttribute(
      'aria-label',
      `${LIBRARY_FILTER_TITLES[key]} — ${active ? selectedLabels.join(', ') : 'toutes les valeurs'}`,
    );
  }

  private applyLibraryFilters(): void {
    const byKey = new Map(this.libraryEntries.map((entry) => [entry.key, entry]));
    let visible = 0;
    for (const row of this.libraryTbody.querySelectorAll<HTMLTableRowElement>(
      'tr[data-library-key]',
    )) {
      const key = row.dataset.libraryKey ?? '';
      const entry = byKey.get(key);
      const show = entry ? this.matchesLibraryFilters(entry) : false;
      row.classList.toggle('hidden', !show);
      if (show) visible++;
    }
    this.updateLibraryEmptyState(visible);
    this.renderLibraryActiveFilters();
    this.updateLibrarySummary(visible);
  }

  private updateLibraryEmptyState(visible: number): void {
    if (this.libraryEntries.length === 0) return;
    let row = this.libraryTbody.querySelector<HTMLTableRowElement>(
      'tr[data-library-empty-row]',
    );
    if (visible === 0) {
      if (!row) {
        row = document.createElement('tr');
        row.className = 'library-empty-row';
        row.dataset.libraryEmptyRow = '';
        const cell = document.createElement('td');
        cell.colSpan = 5;
        row.appendChild(cell);
        this.libraryTbody.appendChild(row);
      }
      row.classList.remove('hidden');
      const cell = row.querySelector('td');
      if (cell) cell.textContent = 'Aucune entrée ne correspond aux filtres.';
    } else if (row) {
      row.remove();
    }
  }

  private updateLibrarySummary(visible = this.libraryEntries.length): void {
    const entries = this.libraryEntries;
    const formulaCount = entries.filter((entry) => entry.formula.trim() !== '').length;
    const unitCount = entries.filter((entry) => entry.unit.trim() !== '').length;
    let text = `${entries.length} entrée(s) · ${formulaCount} formule(s) · ${unitCount} unité(s)`;
    if (visible !== entries.length) text += ` · ${visible} affichée(s)`;
    this.librarySummary.textContent = text;
  }

  private renderLibraryActiveFilters(): void {
    const chips: HTMLElement[] = [];
    for (const key of LIBRARY_FILTER_KEYS) {
      const selected = this.libraryFilters[key];
      if (selected.size === 0) continue;
      const labelByValue = new Map(this.libraryFilterOptions[key]);
      const labels = [...selected].map((value) => labelByValue.get(value) ?? value);
      const display =
        labels.length <= 3
          ? labels.join(', ')
          : `${labels.slice(0, 3).join(', ')} +${labels.length - 3}`;
      const chip = document.createElement('span');
      chip.className = 'active-filter-chip';
      const text = document.createElement('span');
      text.textContent = `${LIBRARY_FILTER_TITLES[key]} : ${display}`;
      text.title = `${LIBRARY_FILTER_TITLES[key]} : ${labels.join(', ')}`;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'active-filter-remove';
      remove.textContent = '×';
      remove.title = 'Retirer ce filtre';
      remove.dataset.libraryClearFilter = key;
      remove.setAttribute('aria-label', `Retirer le filtre ${LIBRARY_FILTER_TITLES[key]}`);
      chip.append(text, remove);
      chips.push(chip);
    }
    if (chips.length === 0) {
      this.libraryActiveFilters.classList.add('hidden');
      this.libraryActiveFilters.replaceChildren();
      return;
    }
    this.libraryActiveFilters.classList.remove('hidden');
    this.libraryActiveFilters.replaceChildren(...chips);
  }

  private visibleLibraryFilterInputs(): HTMLInputElement[] {
    return Array.from(this.libraryFilterList.querySelectorAll<HTMLElement>('.filter-option'))
      .filter((option) => !option.classList.contains('hidden'))
      .map((option) => option.querySelector<HTMLInputElement>('[data-library-filter-option]'))
      .filter((input): input is HTMLInputElement => input != null);
  }

  private updateLibrarySelectAllState(): void {
    const visible = this.visibleLibraryFilterInputs();
    const checked = visible.filter((input) => input.checked).length;
    this.libraryFilterSelectAll.checked = visible.length > 0 && checked === visible.length;
    this.libraryFilterSelectAll.indeterminate = checked > 0 && checked < visible.length;
  }

  private openLibraryFilterPopover(key: LibraryFilterKey, anchor: HTMLElement): void {
    const entries = this.libraryFilterOptions[key];
    if (!entries || entries.length === 0) return;
    if (this.libraryFilterPopoverKey != null) this.closeLibraryFilterPopover();
    this.libraryFilterPopoverKey = key;
    this.libraryFilterPopoverTitle.textContent = `${LIBRARY_FILTER_TITLES[key]} (${entries.length})`;
    this.libraryFilterSearchInput.value = '';
    this.libraryFilterSearchWrap.classList.toggle('hidden', entries.length <= 6);
    const selected = this.libraryFilters[key];
    this.libraryFilterList.replaceChildren();
    const fragment = document.createDocumentFragment();
    for (const [value, label] of entries) {
      const option = document.createElement('label');
      option.className = 'filter-option';
      option.dataset.search = `${label} ${value}`.toLowerCase();
      option.title = label;
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.dataset.libraryFilterOption = '';
      input.value = value;
      input.checked = selected.has(value);
      const text = document.createElement('span');
      text.textContent = label;
      option.append(input, text);
      fragment.appendChild(option);
    }
    this.libraryFilterList.appendChild(fragment);
    this.updateLibrarySelectAllState();
    this.libraryFilterPopover.classList.remove('hidden');
    const rect = anchor.getBoundingClientRect();
    const popRect = this.libraryFilterPopover.getBoundingClientRect();
    let left = rect.left;
    if (left + popRect.width > window.innerWidth - 8) {
      left = window.innerWidth - popRect.width - 8;
    }
    let top = rect.bottom + 4;
    if (top + popRect.height > window.innerHeight - 8) {
      top = rect.top - popRect.height - 4;
    }
    this.libraryFilterPopover.style.left = `${Math.max(8, left)}px`;
    this.libraryFilterPopover.style.top = `${Math.max(8, top)}px`;
    if (!this.libraryFilterSearchWrap.classList.contains('hidden')) {
      this.libraryFilterSearchInput.focus();
    }
  }

  private applyLibraryFilterPopover(): void {
    const key = this.libraryFilterPopoverKey;
    if (!key) return;
    const selected = new Set(
      Array.from(
        this.libraryFilterList.querySelectorAll<HTMLInputElement>(
          '[data-library-filter-option]:checked',
        ),
        (input) => input.value,
      ),
    );
    this.libraryFilters[key] = selected;
    this.refreshLibraryFilterButton(key);
    this.applyLibraryFilters();
    this.closeLibraryFilterPopover();
  }

  private closeLibraryFilterPopover(): void {
    if (this.libraryFilterPopoverKey == null) return;
    this.libraryFilterPopoverKey = null;
    this.libraryFilterPopover.classList.add('hidden');
  }

  private handleLibraryCellInput(input: HTMLInputElement): void {
    const formulaKey = input.dataset.libraryFormula;
    const unitKey = input.dataset.libraryUnit;
    const key = formulaKey ?? unitKey;
    if (!key) return;
    const entry = this.libraryEntries.find((item) => item.key === key);
    if (!entry) return;
    if (formulaKey != null) entry.formula = input.value;
    else entry.unit = input.value;
    if (
      !saveFormulaLibraryEntry(this.getLibraryStorage(), key, {
        formula: entry.formula,
        unit: entry.unit,
      })
    ) {
      this.warnLibraryStorage();
    }
    this.buildLibraryFilterOptions();
    this.applyLibraryFilters();
    this.scheduleLibraryRefresh();
  }

  private addLibraryEntry(): void {
    const ecu = this.libraryNewEcuInput.value.trim();
    const did = this.libraryNewDidInput.value.trim();
    const formula = this.libraryNewFormulaInput.value;
    const unit = this.libraryNewUnitInput.value;
    if (ecu === '' || did === '') {
      this.toast('Renseignez l’ECU et le DID (ex. DA et 02D2).', 'error');
      this.libraryNewEcuInput.focus();
      return;
    }
    const key = normalizeLibraryKey(`${ecu}-${did}`);
    if (!key) {
      this.toast('Clé ECU-DID invalide : utilisez par exemple DA et 02D2.', 'error');
      return;
    }
    if (this.libraryEntries.some((entry) => entry.key === key)) {
      this.toast(`L’entrée ${key} existe déjà dans la bibliothèque.`, 'info');
      return;
    }
    if (formula.trim() === '' && unit.trim() === '') {
      this.toast('Renseignez au moins une formule ou une unité.', 'error');
      this.libraryNewFormulaInput.focus();
      return;
    }
    if (
      !saveFormulaLibraryEntry(this.getLibraryStorage(), key, {
        formula,
        unit,
      })
    ) {
      this.warnLibraryStorage();
      return;
    }
    this.libraryEntries = [
      ...this.libraryEntries,
      { key, formula, unit },
    ].sort((a, b) => a.key.localeCompare(b.key, 'fr', { numeric: true, sensitivity: 'base' }));
    this.libraryNewEcuInput.value = '';
    this.libraryNewDidInput.value = '';
    this.libraryNewFormulaInput.value = '';
    this.libraryNewUnitInput.value = '';
    this.renderLibraryTable();
    this.scheduleLibraryRefresh();
    this.toast(`Entrée ajoutée : ${key}`, 'success');
    this.libraryNewEcuInput.focus();
  }

  private deleteLibraryEntry(key: string): void {
    if (!this.libraryEntries.some((entry) => entry.key === key)) return;
    if (!deleteFormulaLibraryEntry(this.getLibraryStorage(), key)) {
      this.warnLibraryStorage();
      return;
    }
    this.libraryEntries = this.libraryEntries.filter((entry) => entry.key !== key);
    this.renderLibraryTable();
    this.scheduleLibraryRefresh();
    this.toast(`Entrée supprimée : ${key}`, 'info');
  }

  private openEcuViewer(): void {
    if (!this.settings.ecuFileContent) {
      this.toast('Aucun fichier de calculateurs chargé.', 'info');
      return;
    }
    const ecus = parseEcus(this.settings.ecuFileContent);
    this.ecuFileViewerTitle.textContent = this.settings.ecuFileName || 'Calculateurs';
    this.ecuViewer.open(ecus, this.settings.ecuFileName || '');
    this.root.querySelector<HTMLElement>('[data-tools-main]')?.classList.add('hidden');
    this.ecuFileViewerSection.classList.remove('hidden');
    this.ecuFileViewerSection
      .closest<HTMLElement>('.settings-dialog')
      ?.classList.add('ecu-open');
  }

  private closeEcuViewer(): void {
    this.ecuViewer.close();
    this.ecuFileViewerSection.classList.add('hidden');
    this.ecuFileViewerSection
      .closest<HTMLElement>('.settings-dialog')
      ?.classList.remove('ecu-open');
    this.root.querySelector<HTMLElement>('[data-tools-main]')?.classList.remove('hidden');
  }

  private getTheme(): 'dark' | 'light' {
    return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
  }

  private updateThemeButton(): void {
    const theme = this.getTheme();
    this.themeBtn.innerHTML = theme === 'dark' ? ICONS.sun : ICONS.moon;
    this.themeBtn.title = theme === 'dark' ? 'Passer en thème clair' : 'Passer en thème sombre';
    this.themeBtn.setAttribute(
      'aria-label',
      theme === 'dark' ? 'Passer en thème clair' : 'Passer en thème sombre',
    );
  }

  private toggleTheme(): void {
    const next = this.getTheme() === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try {
      window.localStorage.setItem('ev-data-viewer.theme', next);
    } catch {
      // Ignoré.
    }
    this.updateThemeButton();
    this.seriesView?.refreshTheme();
  }

  private showBusy(text: string): void {
    this.busyDepth++;
    this.busyText.textContent = text;
    this.busyOverlay.classList.remove('hidden');
  }

  private setBusyText(text: string): void {
    this.busyText.textContent = text;
  }

  private hideBusy(): void {
    this.busyDepth = Math.max(0, this.busyDepth - 1);
    if (this.busyDepth === 0) this.busyOverlay.classList.add('hidden');
  }

  private toast(message: string, kind: 'info' | 'success' | 'error' = 'info', duration = 4200): void {
    const element = document.createElement('div');
    element.className = `toast ${kind}`;
    element.textContent = message;
    element.title = 'Cliquer pour masquer';
    element.addEventListener('click', () => element.remove());
    this.toastsEl.appendChild(element);
    while (this.toastsEl.children.length > 5) {
      this.toastsEl.firstElementChild?.remove();
    }
    window.setTimeout(() => {
      element.classList.add('leaving');
      window.setTimeout(() => element.remove(), 220);
    }, duration);
  }

  private async handleFiles(files: File[]): Promise<void> {
    if (files.length === 0) return;
    // Toutes les lectures sont lancées immédiatement, avant le moindre `await` :
    // Firefox peut invalider les File issus d'un glisser-déposer après l'événement.
    const entries = files.map((file) => {
      if (isAudioFileName(file.name, file.type)) {
        return {
          file,
          kind: 'audio' as const,
          buffer: file.arrayBuffer(),
        };
      }
      if (isJsonCandidate(file)) {
        return { file, kind: 'sync' as const, text: file.text() };
      }
      if (isTranscriptCandidate(file)) {
        return { file, kind: 'transcript' as const, text: file.text() };
      }
      if (isGpxCandidate(file)) {
        return { file, kind: 'gpx' as const, text: file.text() };
      }
      if (!isCsvCandidate(file)) {
        return { file, kind: 'unsupported' as const };
      }
      return { file, kind: 'csv' as const, text: file.text() };
    });
    this.showBusy('Analyse des fichiers…');
    let added = 0;
    let pendingAudio: File | null = null;
    let pendingGpx: GpxFileData | null = null;
    let pendingSeries: SeriesData | null = null;
    let pendingLog: LogData | null = null;
    let pendingSync: SyncSidecar | null = null;
    let pendingTranscript: { fileName: string; content: string } | null = null;
    let pendingInterpretation: { fileName: string; content: string } | null = null;
    try {
      for (const entry of entries) {
        const { file } = entry;
        try {
          if (entry.kind === 'audio') {
            const buffer = await entry.buffer;
            pendingAudio = new File([buffer], file.name, {
              type: file.type,
              lastModified: file.lastModified,
            });
            added++;
            continue;
          }
          if (entry.kind === 'sync') {
            const sidecar = parseSyncSidecar(await entry.text);
            if (!sidecar) throw new Error('Fichier de synchronisation invalide.');
            pendingSync = sidecar;
            added++;
            continue;
          }
          if (entry.kind === 'transcript') {
            const content = await entry.text;
            if (isInterpretationReport(file.name, content)) {
              pendingInterpretation = { fileName: file.name, content };
            } else {
              pendingTranscript = { fileName: file.name, content };
            }
            added++;
            continue;
          }
          if (entry.kind === 'gpx') {
            const content = await entry.text;
            parseGpx(content, file.name);
            pendingGpx = { name: file.name, content, size: file.size };
            added++;
            continue;
          }
          if (entry.kind === 'unsupported') {
            throw new Error('Type de fichier non pris en charge.');
          }
          this.setBusyText(`Analyse de ${file.name}…`);
          const text = await entry.text;
          const kind = detectCsvKind(text);
          if (kind === 'unknown') {
            throw new Error('Format CSV non reconnu (en-tête inattendu).');
          }
          const parsed = await parseCsvOffThread(kind, text, file.name);
          if (parsed.kind === 'series') pendingSeries = { ...parsed, fileSize: file.size };
          else pendingLog = parsed;
          added++;
        } catch (error) {
          this.toast(`${file.name} : ${describeReadError(error)}`, 'error', 8500);
        }
      }

      if (pendingAudio) {
        this.audioFile = pendingAudio;
        if (!pendingSeries && this.seriesView) {
          await this.seriesView.setAudio(pendingAudio);
        }
      }
      if (pendingGpx) {
        this.gpxFile = pendingGpx;
        if (!pendingSeries && this.seriesView) {
          const ok = this.seriesView.setGpx(
            pendingGpx.name,
            pendingGpx.content,
            pendingGpx.size,
          );
          if (!ok) this.gpxFile = null;
        }
      }
      if (pendingLog) {
        this.setLog(pendingLog);
      }
      if (pendingSeries) {
        await this.setSeries(pendingSeries, !pendingLog);
      }
      if (pendingSync) {
        this.applySync(pendingSync, true);
      } else if (this.pendingSync) {
        this.tryApplyPendingSync();
      }
      if (pendingTranscript) {
        this.applyTranscript(pendingTranscript.fileName, pendingTranscript.content, true);
      }
      if (pendingInterpretation) {
        this.applyInterpretation(
          pendingInterpretation.fileName,
          pendingInterpretation.content,
          true,
        );
      }
      if (pendingAudio && !pendingSeries && !this.series) {
        this.updateUi();
        this.toast(
          'Audio chargé. Ajoutez un CSV continu pour le synchroniser.',
          'info',
        );
      }
      if (pendingGpx && !pendingSeries && !this.series) {
        this.updateUi();
        this.toast(
          'GPX chargé. Ajoutez un CSV continu pour le synchroniser.',
          'info',
        );
      }
      if (added > 0 && !pendingSeries && !pendingLog) {
        this.updateUi();
      }
      if (added > 0) {
        this.toast(`${added} fichier(s) chargé(s).`, 'success');
      }
    } finally {
      this.hideBusy();
    }
  }

  private applySync(sidecar: SyncSidecar, notifyWaiting: boolean): void {
    if (!this.series || !this.seriesView) {
      this.pendingSync = sidecar;
      if (notifyWaiting) {
        this.toast(
          'Synchro chargée — ajoutez le CSV continu et les fichiers audio / GPX correspondants.',
          'info',
          6000,
        );
      }
      return;
    }
    const result = this.seriesView.applySyncSidecar(sidecar);
    if (!result.ok) {
      this.pendingSync = null;
      this.toast(result.reason, 'error', 6500);
      return;
    }
    const appliedParts: string[] = [];
    if (result.appliedAudio) {
      appliedParts.push(`audio ${formatOffsetMs(result.audioOffsetSec ?? 0)}`);
    }
    if (result.appliedGps) {
      appliedParts.push(`GPS ${formatOffsetMs(result.gpsOffsetSec ?? 0)}`);
    }
    if (appliedParts.length > 0) {
      this.toast(`Synchro restaurée : ${appliedParts.join(' · ')}`, 'success');
    }
    const mismatched: string[] = [];
    if (result.mismatchedAudio) mismatched.push("l'audio");
    if (result.mismatchedGps) mismatched.push('le GPX');
    if (mismatched.length > 0) {
      this.toast(
        `Synchro : ${mismatched.join(' et ')} ne correspond${mismatched.length > 1 ? 'ent' : ''} pas au fichier chargé.`,
        'error',
        6500,
      );
    }
    const waiting: string[] = [];
    if (result.waitingForAudio) waiting.push("l'audio");
    if (result.waitingForGps) waiting.push('le GPX');
    if (waiting.length > 0) {
      this.pendingSync = sidecar;
      if (notifyWaiting) {
        this.toast(
          `Synchro chargée — ajoutez ${waiting.join(' et ')} pour terminer la restauration.`,
          'info',
          6000,
        );
      }
      return;
    }
    this.pendingSync = null;
    if (appliedParts.length === 0 && mismatched.length === 0 && notifyWaiting) {
      this.toast('Fichier de synchro sans calage audio ni GPS exploitable.', 'info', 6000);
    }
  }

  private tryApplyPendingSync(): void {
    const sidecar = this.pendingSync;
    if (!sidecar || !this.series || !this.seriesView) return;
    this.applySync(sidecar, false);
  }

  private applyTranscript(fileName: string, content: string, notify: boolean): boolean {
    if (!this.series || !this.seriesView) {
      this.pendingTranscript = { fileName, content };
      if (notify) {
        this.toast(
          'Transcript chargé — ajoutez le CSV continu correspondant pour l’afficher.',
          'info',
          6000,
        );
      }
      return true;
    }
    const ok = this.seriesView.setTranscriptFile(fileName, content);
    if (!ok) {
      this.toast(`${fileName} : transcript vide ou invalide.`, 'error', 6500);
      return false;
    }
    this.pendingTranscript = null;
    if (notify) this.toast(`Transcript importé : ${fileName}`, 'success');
    return true;
  }

  private applyInterpretation(fileName: string, content: string, notify: boolean): boolean {
    if (!this.series || !this.seriesView) {
      this.pendingInterpretation = { fileName, content };
      if (notify) {
        this.toast(
          'Interprétation chargée — ajoutez le CSV continu correspondant pour l’afficher.',
          'info',
          6000,
        );
      }
      return true;
    }
    const ok = this.seriesView.setInterpretationFile(fileName, content);
    if (!ok) {
      this.toast(`${fileName} : interprétation vide ou invalide.`, 'error', 6500);
      return false;
    }
    this.pendingInterpretation = null;
    if (notify) this.toast(`Interprétation importée : ${fileName}`, 'success');
    return true;
  }

  private async setSeries(data: SeriesData, activate = true): Promise<void> {
    this.series = data;
    if (this.seriesView) {
      this.seriesView.destroy();
      this.seriesView = null;
    }
    this.seriesView = new SeriesView(this.seriesMount, this.player, {
      onRequestData: () => this.pickFiles('.csv,text/csv'),
      onRequestAudio: () =>
        this.pickFiles('.m4a,.mp3,.wav,.ogg,.aac,.flac,.opus,audio/*'),
      onRequestGpx: () => this.pickFiles('.gpx,application/gpx+xml'),
      onToast: (message, kind) => this.toast(message, kind),
    });
    this.seriesView.setData(data);
    if (activate) {
      this.activeTab = 'series';
      this.lastAppliedTab = null;
      this.updateUi(true);
    } else {
      if (!this.activeTab) this.activeTab = 'series';
      this.updateUi();
    }
    if (this.audioFile) {
      await this.seriesView.setAudio(this.audioFile);
    }
    if (this.gpxFile) {
      const ok = this.seriesView.setGpx(
        this.gpxFile.name,
        this.gpxFile.content,
        this.gpxFile.size,
      );
      if (!ok) this.gpxFile = null;
    }
    this.tryApplyPendingSync();
    if (this.pendingTranscript) {
      const pending = this.pendingTranscript;
      this.pendingTranscript = null;
      if (!this.seriesView.setTranscriptFile(pending.fileName, pending.content)) {
        this.toast(`${pending.fileName} : transcript vide ou invalide.`, 'error', 6500);
      }
    }
    if (this.pendingInterpretation) {
      const pending = this.pendingInterpretation;
      this.pendingInterpretation = null;
      if (!this.seriesView.setInterpretationFile(pending.fileName, pending.content)) {
        this.toast(`${pending.fileName} : interprétation vide ou invalide.`, 'error', 6500);
      }
    }
  }

  private setLog(data: LogData): void {
    this.log = data;
    if (this.logView) {
      this.logView.destroy();
      this.logView = null;
    }
    this.logView = new LogView(this.logMount, {
      onToast: (message, kind) => this.toast(message, kind),
    });
    this.logView.setData(data);
    if (!this.series) this.activeTab = 'log';
    this.updateUi();
  }

  private removeFile(kind: string): void {
    if (kind === 'series') {
      this.series = null;
      this.seriesView?.destroy();
      this.seriesView = null;
      if (this.activeTab === 'series') this.activeTab = this.log ? 'log' : null;
    } else if (kind === 'log') {
      this.log = null;
      this.logView?.destroy();
      this.logView = null;
      if (this.activeTab === 'log') this.activeTab = this.series ? 'series' : null;
    } else if (kind === 'audio') {
      this.audioFile = null;
      this.seriesView?.clearAudio();
    } else if (kind === 'gpx') {
      this.gpxFile = null;
      this.seriesView?.clearGpx();
    }
    this.updateUi();
  }

  private resolveActiveTab(): Tab | null {
    if (this.activeTab === 'series' && this.series) return 'series';
    if (this.activeTab === 'log' && this.log) return 'log';
    if (this.series) return 'series';
    if (this.log) return 'log';
    return null;
  }

  private updateUi(force = false): void {
    this.renderFileBar();
    const active = this.resolveActiveTab();
    this.activeTab = active;
    const hasData = !!(this.series || this.log);
    this.emptyEl.classList.toggle('hidden', hasData);
    this.seriesMount.classList.toggle('hidden', active !== 'series');
    this.logMount.classList.toggle('hidden', active !== 'log');
    this.tabsEl.classList.toggle('hidden', !(this.series && this.log));
    for (const button of this.tabButtons) {
      const tab = button.dataset.tab as Tab;
      button.classList.toggle('active', tab === active);
    }
    const seriesCount = query<HTMLElement>(this.root, '[data-tab-count="series"]');
    const logCount = query<HTMLElement>(this.root, '[data-tab-count="log"]');
    seriesCount.textContent = this.series ? `${this.series.rows.length} mesures` : '';
    logCount.textContent = this.log ? `${this.log.rows.length} entrées` : '';

    const previous = this.lastAppliedTab;
    if (previous === 'series' && active !== 'series') this.seriesView?.onDeactivate();
    if (active === 'series' && this.seriesView && (force || previous !== 'series')) {
      this.seriesView.onActivate();
    }
    this.lastAppliedTab = active;
  }

  private renderFileBar(): void {
    const chip = (kind: string, label: string, name: string, meta: string): string =>
      `<span class="file-chip ${kind}">` +
      `<span class="kind">${escapeHtml(label)}</span>` +
      `<span class="name" title="${escapeHtml(name)}">${escapeHtml(name)}</span>` +
      `<span class="meta">${escapeHtml(meta)}</span>` +
      `<button type="button" class="remove" data-remove="${kind}" title="Retirer ce fichier" aria-label="Retirer ${escapeHtml(name)}">${ICONS.close}</button>` +
      `</span>`;
    const chips: string[] = [];
    if (this.series) {
      chips.push(
        chip(
          'series',
          'Continu',
          this.series.fileName,
          `${this.series.rows.length} mesures · ${this.series.parameters.length} param.`,
        ),
      );
    }
    if (this.log) {
      chips.push(chip('log', 'Simple', this.log.fileName, `${this.log.rows.length} entrées`));
    }
    if (this.audioFile) {
      chips.push(
        chip('audio', 'Audio', this.audioFile.name, formatFileSize(this.audioFile.size)),
      );
    }
    if (this.gpxFile) {
      chips.push(
        chip('gpx', 'GPS', this.gpxFile.name, formatFileSize(this.gpxFile.size)),
      );
    }
    if (chips.length === 0) {
      this.fileBar.classList.add('hidden');
      this.fileBar.replaceChildren();
      return;
    }
    this.fileBar.classList.remove('hidden');
    this.fileBar.innerHTML = chips.join('');
  }

  private pickFiles(accept: string): void {
    this.fileInput.accept = accept;
    this.fileInput.click();
  }

  private async loadDemo(): Promise<void> {
    if (this.busyDepth > 0) return;
    this.showBusy("Chargement de l'exemple…");
    let files: File[] | null = null;
    try {
      const loaded: File[] = [];
      for (const spec of DEMO_FILES) {
        const url = new URL(`examples/${spec.name}`, document.baseURI).href;
        const response = await fetch(url);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const blob = await response.blob();
        loaded.push(new File([blob], spec.name, { type: spec.type || blob.type }));
      }
      files = loaded;
    } catch (error) {
      this.toast(
        `Exemple indisponible (${error instanceof Error ? error.message : 'erreur'}). ` +
          'Lancez l’application via un serveur local (npm run dev ou npm run preview).',
        'error',
        7500,
      );
    } finally {
      this.hideBusy();
    }
    if (files) await this.handleFiles(files);
  }
}

export function createApp(root: HTMLElement): App {
  return new App(root);
}
