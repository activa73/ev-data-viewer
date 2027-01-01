import { AudioPlayer } from '../audio/audioPlayer';
import { detectCsvKind, dragHasFiles, isAudioFileName } from '../lib/detect';
import { saveTextWithPicker } from '../lib/fileSave';
import { formatFileSize, formatOffsetMs } from '../lib/format';
import { parseGpx } from '../lib/gpx';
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
import { serializeEcus } from '../lib/ecuExport';
import {
  loadStoredTranscribeModel,
  onTranscribeModelChange,
  saveStoredTranscribeModel,
} from '../lib/transcriptionSettings';
import { CspImport } from './cspImport';
import { InputGenerator } from './inputGenerator';
import { EcuViewer } from './ecuViewer';
import { parseCsvOffThread } from '../lib/parseClient';
import { parseSyncSidecar, type SyncSidecar } from '../lib/sync';
import type { LogData, SeriesData } from '../lib/types';
import {
  loadVehicleSettings,
  parseEcus,
  sanitizeEcuContent,
  saveVehicleSettings,
  type VehicleSettings,
} from '../lib/vehicleSettings';
import { ICONS, escapeHtml, query } from './dom';
import { renderAppTemplate } from './appTemplate';
import { LogView } from './logView';
import { SeriesView, type GpxFileData } from './seriesView';

type Tab = 'series' | 'log';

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
  private readonly cspImport: CspImport;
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
    root.innerHTML = renderAppTemplate();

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
    this.cspImport = new CspImport(root, {
      onToast: (message, kind, duration) => this.toast(message, kind, duration),
      onLibraryChanged: () => {
        this.seriesView?.reloadFormulaLibrary();
        this.logView?.reloadFormulaLibrary();
      },
    });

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
        case 'close-library':
          this.closeLibraryEditor();
          break;
        case 'library-add':
          this.addLibraryEntry();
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
      if (event.key === 'Escape' && this.cspImport.closeFilterPopoverIfOpen()) {
        return;
      }
      if (event.key === 'Escape' && !this.libraryOverlay.classList.contains('hidden')) {
        this.closeLibraryEditor();
        return;
      }
      if (event.key === 'Escape' && this.cspImport.closeIfOpen()) {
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
          !this.cspImport.isOpen()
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
    void this.cspImport.open(file.name, file.content, file.kind === 'csv');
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
      await this.cspImport.open(file.name, content, kind === 'csv');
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
