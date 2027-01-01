import { AudioPlayer } from '../audio/audioPlayer';
import { detectCsvKind, dragHasFiles, isAudioFileName } from '../lib/detect';
import { formatFileSize, formatOffsetMs } from '../lib/format';
import { parseGpx } from '../lib/gpx';
import { isInterpretationReport } from '../lib/interpretation';
import {
  loadObjectDictionaryText,
  saveCustomObjectDictionaryText,
} from '../lib/interpretationSettings';
import { serializeEcus } from '../lib/ecuExport';
import {
  loadStoredTranscribeModel,
  onTranscribeModelChange,
  saveStoredTranscribeModel,
} from '../lib/transcriptionSettings';
import { CspImport } from './cspImport';
import { InputGenerator } from './inputGenerator';
import { LibraryEditor } from './libraryEditor';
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

const DEMO_FILES: Array<{ name: string; type: string }> = [
  { name: '20261230-203828_Simple.csv', type: 'text/csv' },
  { name: '20261229-175116_OBDCaptureSeries.csv', type: 'text/csv' },
  { name: '20261229-175116_OBDCaptureSeries.m4a', type: 'audio/mp4' },
];

function isCsvCandidate(file: File): boolean {
  return /\.csv$/i.test(file.name) || file.type.includes('csv');
}

function isJsonCandidate(file: File): boolean {
  return /\.json$/i.test(file.name) || file.type === 'application/json' || file.type.endsWith('+json');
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
  private readonly libraryEditor: LibraryEditor;
  private readonly toolsTranscribeSelect: HTMLSelectElement;
  private readonly genInput: HTMLInputElement;
  private readonly inputGenerator: InputGenerator;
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
  private busyDepth = 0;
  private dragDepth = 0;

  constructor(root: HTMLElement) {
    this.root = root;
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
    this.toolsTranscribeSelect = query(root, '[data-tools-transcribe-model]');
    this.genInput = query(root, '[data-gen-input]');
    this.inputGenerator = new InputGenerator({
      onToast: (message, kind) => this.toast(message, kind),
      getEcus: () =>
        this.settings.ecuFileContent ? parseEcus(this.settings.ecuFileContent) : [],
    });
    this.toolsTranscribeSelect.value = loadStoredTranscribeModel();
    this.populateSettingsForm();
    this.cspImport = new CspImport(root, {
      onToast: (message, kind, duration) => this.toast(message, kind, duration),
      onLibraryChanged: () => {
        this.seriesView?.reloadFormulaLibrary();
        this.logView?.reloadFormulaLibrary();
      },
    });
    this.libraryEditor = new LibraryEditor(root, {
      onToast: (message, kind, duration) => this.toast(message, kind, duration),
      onLibraryChanged: () => {
        this.seriesView?.reloadFormulaLibrary();
        this.logView?.reloadFormulaLibrary();
      },
      onOpenCsp: (name, content, pids) => this.cspImport.open(name, content, pids),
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
          void this.libraryEditor.exportFormulaLibrary();
          break;
        case 'choose-library-file':
          this.libraryEditor.chooseLibraryFile();
          break;
        case 'open-library-file':
          this.libraryEditor.openSelectedFile();
          break;
        case 'import-library':
          this.libraryEditor.importDidFile();
          break;
        case 'pick-gen-file':
          this.genInput.click();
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
    document.addEventListener('pointerdown', (event) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;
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
    window.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && this.libraryEditor.closeFilterPopoverIfOpen()) {
        return;
      }
      if (event.key === 'Escape' && this.cspImport.closeFilterPopoverIfOpen()) {
        return;
      }
      if (event.key === 'Escape' && this.libraryEditor.closeIfOpen()) {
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
          !this.libraryEditor.isOpen() &&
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
