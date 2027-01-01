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
import { saveTextWithPicker } from '../lib/fileSave';
import { isCspCandidate, isPidsCsvCandidate } from '../lib/detect';
import { validateFormula } from '../lib/formula';
import { isEcuDidKey } from '../lib/libraryKeys';
import { query } from './dom';

type ToastKind = 'info' | 'success' | 'error';
type LibrarySortKey = 'ecu' | 'did' | 'formula' | 'unit';

export interface LibraryEditorCallbacks {
  onToast: (message: string, kind: ToastKind, duration?: number) => void;
  onLibraryChanged: () => void;
  onOpenCsp: (name: string, content: string, pids: boolean) => Promise<void>;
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


/** Modale « Formules et unités » : édition en direct et persistance de la bibliothèque. */
export class LibraryEditor {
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
  private readonly libraryFilterPopover: HTMLElement;
  private readonly libraryFilterPopoverTitle: HTMLElement;
  private readonly libraryFilterSearchWrap: HTMLElement;
  private readonly libraryFilterSearchInput: HTMLInputElement;
  private readonly libraryFilterSelectAll: HTMLInputElement;
  private readonly libraryFilterList: HTMLElement;
  private readonly unitsSection: HTMLElement | null;
  private readonly unitPresetsEl: HTMLDataListElement | null;
  private libraryEntries: FormulaLibraryEntry[] = [];
  private libraryFilters: Record<LibraryFilterKey, Set<string>> = emptyLibraryFilters();
  private libraryFilterOptions: Record<LibraryFilterKey, Array<[string, string]>> =
    emptyLibraryFilterOptions();
  private libraryFilterPopoverKey: LibraryFilterKey | null = null;
  private libraryRefreshTimer: number | null = null;
  private libraryFile: { name: string; kind: 'json' | 'csp' | 'csv'; content: string } | null = null;
  private libraryStorageWarned = false;
  private librarySortKey: LibrarySortKey | null = null;
  private librarySortDirection: 'asc' | 'desc' = 'asc';

  constructor(root: HTMLElement, private readonly callbacks: LibraryEditorCallbacks) {
    purgeLegacyLibraryKeys();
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
    this.libraryFilterPopover = query(root, '[data-library-filter-popover]');
    this.libraryFilterPopoverTitle = query(root, '[data-library-popover-title]');
    this.libraryFilterSearchWrap = query(root, '[data-library-popover-search-wrap]');
    this.libraryFilterSearchInput = query(root, '[data-library-popover-search]');
    this.libraryFilterSelectAll = query(root, '[data-library-filter-select-all]');
    this.libraryFilterList = query(root, '[data-library-popover-list]');
    this.unitsSection = root.querySelector<HTMLElement>('[data-units-section]');
    this.unitPresetsEl = root.querySelector<HTMLDataListElement>('#library-unit-presets');
    this.loadStoredLibraryFile();
    this.updateLibraryFileUi();
    this.bindEvents();
  }

  isOpen(): boolean {
    return !this.libraryOverlay.classList.contains('hidden');
  }

  closeFilterPopoverIfOpen(): boolean {
    if (this.libraryFilterPopoverKey == null) return false;
    this.closeLibraryFilterPopover();
    return true;
  }

  closeIfOpen(): boolean {
    if (this.libraryOverlay.classList.contains('hidden')) return false;
    this.closeLibraryEditor();
    return true;
  }

  chooseLibraryFile(): void {
    this.libraryInput.click();
  }

  importDidFile(): void {
    this.libraryDidInput.click();
  }

  openSelectedFile(): void {
    this.openSelectedLibraryFile();
  }

  open(): void {
    this.openLibraryEditor();
  }

  close(): void {
    this.closeLibraryEditor();
  }

  private bindEvents(): void {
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
    this.libraryOverlay.addEventListener('click', (event) => {
      const target = event.target as HTMLElement;
      if (target === this.libraryOverlay) {
        this.closeLibraryEditor();
        return;
      }
      const action = target.closest<HTMLElement>('[data-action]');
      if (action) {
        if (action.dataset.action === 'close-library') {
          this.closeLibraryEditor();
          return;
        }
        if (action.dataset.action === 'library-add') {
          this.addLibraryEntry();
          return;
        }
        if (action.dataset.action === 'clear-library') {
          this.confirmClearLibrary();
          return;
        }
      }
      const sortCell = target.closest<HTMLElement>('[data-library-sort]');
      if (sortCell) {
        const key = sortCell.dataset.librarySort as LibrarySortKey | undefined;
        if (!key) return;
        if (this.librarySortKey === key) {
          this.librarySortDirection = this.librarySortDirection === 'asc' ? 'desc' : 'asc';
        } else {
          this.librarySortKey = key;
          this.librarySortDirection = 'asc';
        }
        this.renderLibraryTable();
        return;
      }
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
      if (
        target &&
        this.libraryFilterPopoverKey != null &&
        !target.closest('[data-library-filter-popover], [data-library-filter-button]')
      ) {
        this.closeLibraryFilterPopover();
      }
    });
    const dropTargets = [this.unitsSection, this.libraryOverlay].filter(
      (el): el is HTMLElement => el != null,
    );
    for (const target of dropTargets) {
      target.addEventListener('dragenter', (event) => {
        if (!this.hasUnitDropFiles(event.dataTransfer)) return;
        event.preventDefault();
        event.stopPropagation();
        target.classList.add('library-drop-active');
      });
      target.addEventListener('dragover', (event) => {
        if (!this.hasUnitDropFiles(event.dataTransfer)) return;
        event.preventDefault();
        event.stopPropagation();
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
        target.classList.add('library-drop-active');
      });
      target.addEventListener('dragleave', (event) => {
        const related = event.relatedTarget as Node | null;
        if (related && target.contains(related)) return;
        target.classList.remove('library-drop-active');
      });
      target.addEventListener('drop', (event) => {
        target.classList.remove('library-drop-active');
        const files = event.dataTransfer?.files;
        if (!files || files.length === 0) return;
        const file = [...files].find((item) => this.isUnitDropFile(item));
        if (!file) return;
        event.preventDefault();
        event.stopPropagation();
        void this.importFormulaLibrary(file);
      });
    }
  }

  private isUnitDropFile(file: File): boolean {
    return /\.(json|csp|csv)$/i.test(file.name);
  }

  private hasUnitDropFiles(dataTransfer: DataTransfer | null): boolean {
    if (!dataTransfer) return false;
    const files = dataTransfer.files;
    if (files && files.length > 0) {
      return [...files].some((file) => this.isUnitDropFile(file));
    }
    return [...(dataTransfer.items ?? [])].some(
      (item) => item.kind === 'file' && /\.(json|csp|csv)$/i.test(item.type || '') === false,
    );
  }

  async exportFormulaLibrary(): Promise<void> {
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
      this.callbacks.onToast(
        result.direct
          ? `Bibliothèque enregistrée : ${result.name} (${count} entrée(s)).`
          : `Bibliothèque exportée : ${result.name} (${count} entrée(s)).`,
        'success',
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : "Échec de l'enregistrement.";
      this.callbacks.onToast(`Bibliothèque : ${message}`, 'error', 6500);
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

  openSelectedLibraryFile(): void {
    const file = this.libraryFile;
    if (!file) return;
    if (file.kind === 'json') {
      this.openLibraryEditor();
      return;
    }
    void this.callbacks.onOpenCsp(file.name, file.content, file.kind === 'csv');
  }

  private async importFormulaLibrary(file: File): Promise<void> {
    let content: string;
    try {
      content = await file.text();
    } catch {
      this.callbacks.onToast(`${file.name} : lecture impossible.`, 'error', 6500);
      return;
    }
    if (isCspCandidate(file) || isPidsCsvCandidate(file)) {
      const kind = isPidsCsvCandidate(file) ? 'csv' : 'csp';
      this.libraryFile = { name: file.name, kind, content };
      this.saveLibraryFile();
      this.updateLibraryFileUi();
      await this.callbacks.onOpenCsp(file.name, content, kind === 'csv');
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
      this.callbacks.onLibraryChanged();
      this.callbacks.onToast(`Bibliothèque importée : ${count} entrée(s).`, 'success');
      this.openLibraryEditor();
    } catch (error) {
      this.callbacks.onToast(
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
    this.callbacks.onToast(
      'Stockage local indisponible : les modifications ne pourront pas être conservées.',
      'error',
      6500,
    );
  }

  openLibraryEditor(): void {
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

  closeLibraryEditor(): void {
    this.flushLibraryRefresh();
    this.closeLibraryFilterPopover();
    this.libraryOverlay.classList.add('hidden');
  }

  private scheduleLibraryRefresh(): void {
    if (this.libraryRefreshTimer != null) window.clearTimeout(this.libraryRefreshTimer);
    this.libraryRefreshTimer = window.setTimeout(() => {
      this.libraryRefreshTimer = null;
      this.callbacks.onLibraryChanged();
    }, 120);
  }

  private flushLibraryRefresh(): void {
    if (this.libraryRefreshTimer == null) return;
    window.clearTimeout(this.libraryRefreshTimer);
    this.libraryRefreshTimer = null;
    this.callbacks.onLibraryChanged();
  }

  private sortValue(entry: FormulaLibraryEntry, key: LibrarySortKey): string {
    if (key === 'formula') return entry.formula.trim();
    if (key === 'unit') return entry.unit.trim();
    const parts = this.libraryEntryParts(entry);
    return key === 'ecu' ? parts.ecu : parts.did;
  }

  private sortedLibraryEntries(): FormulaLibraryEntry[] {
    const key = this.librarySortKey;
    if (!key) return this.libraryEntries;
    const direction = this.librarySortDirection === 'asc' ? 1 : -1;
    return [...this.libraryEntries].sort((a, b) => {
      const av = this.sortValue(a, key);
      const bv = this.sortValue(b, key);
      if (av === '' && bv !== '') return 1;
      if (av !== '' && bv === '') return -1;
      const cmp = av.localeCompare(bv, 'fr', { numeric: true, sensitivity: 'base' });
      if (cmp !== 0) return cmp * direction;
      return a.key.localeCompare(b.key, 'fr', { numeric: true, sensitivity: 'base' });
    });
  }

  private refreshLibrarySortUi(): void {
    for (const key of LIBRARY_FILTER_KEYS) {
      const indicator = this.libraryOverlay.querySelector<HTMLElement>(
        `[data-library-sort-indicator="${key}"]`,
      );
      const cell = this.libraryOverlay.querySelector<HTMLElement>(
        `[data-library-sort="${key}"]`,
      );
      const active = this.librarySortKey === key;
      if (indicator) indicator.textContent = active ? (this.librarySortDirection === 'asc' ? '▲' : '▼') : '';
      cell?.classList.toggle('sorted', active);
      if (cell) {
        cell.setAttribute(
          'aria-sort',
          active ? (this.librarySortDirection === 'asc' ? 'ascending' : 'descending') : 'none',
        );
      }
    }
  }

  private applyFormulaValidation(input: HTMLInputElement, formula: string): void {
    const error = formula.trim() === '' ? null : validateFormula(formula);
    input.classList.toggle('invalid', error != null);
    input.title = error ?? 'Modifier la formule';
    if (error) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
  }

  private refreshUnitPresets(): void {
    const list = this.unitPresetsEl;
    if (!list) return;
    const units = [...new Set(
      this.libraryEntries
        .map((entry) => entry.unit.trim())
        .filter((unit) => unit !== ''),
    )].sort((a, b) => a.localeCompare(b, 'fr', { numeric: true, sensitivity: 'base' }));
    list.replaceChildren(
      ...units.map((unit) => {
        const option = document.createElement('option');
        option.value = unit;
        return option;
      }),
    );
  }

  private confirmClearLibrary(): void {
    if (this.libraryEntries.length === 0) {
      this.callbacks.onToast('La bibliothèque est déjà vide.', 'info');
      return;
    }
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay library-clear-overlay';
    overlay.innerHTML = `
      <div class="modal-card save-dialog-card" role="dialog" aria-modal="true" aria-labelledby="library-clear-title">
        <div class="modal-head">
          <h3 id="library-clear-title">Vider la bibliothèque</h3>
          <button type="button" class="btn icon-btn" data-clear-cancel title="Fermer" aria-label="Fermer">×</button>
        </div>
        <div class="modal-body">
          <div class="dialog-note">Supprimer définitivement les ${this.libraryEntries.length} entrée(s) de formules et d’unités enregistrées localement ? Les captures ouvertes ne seront pas modifiées.</div>
        </div>
        <div class="modal-actions">
          <button type="button" class="btn" data-clear-cancel>Annuler</button>
          <button type="button" class="btn danger" data-clear-confirm>Vider la bibliothèque</button>
        </div>
      </div>
    `;
    const cleanup = () => {
      window.removeEventListener('keydown', onKeyDown, true);
      overlay.remove();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      cleanup();
    };
    overlay.addEventListener('click', (event) => {
      const target = event.target as HTMLElement;
      if (target === overlay || target.closest('[data-clear-cancel]')) {
        cleanup();
        return;
      }
      if (target.closest('[data-clear-confirm]')) {
        cleanup();
        this.clearLibrary();
      }
    });
    window.addEventListener('keydown', onKeyDown, true);
    document.body.appendChild(overlay);
    overlay.querySelector<HTMLButtonElement>('[data-clear-confirm]')?.focus();
  }

  private clearLibrary(): void {
    const keys = this.libraryEntries.map((entry) => entry.key);
    for (const key of keys) {
      deleteFormulaLibraryEntry(this.getLibraryStorage(), key);
    }
    this.libraryEntries = [];
    this.libraryFilters = emptyLibraryFilters();
    this.libraryFilterOptions = emptyLibraryFilterOptions();
    this.librarySearchInput.value = '';
    this.closeLibraryFilterPopover();
    this.renderLibraryTable();
    this.scheduleLibraryRefresh();
    this.callbacks.onToast(`Bibliothèque vidée (${keys.length} entrée(s) supprimée(s)).`, 'success');
  }

  private renderLibraryTable(): void {
    this.refreshLibrarySortUi();
    this.refreshUnitPresets();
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

    for (const entry of this.sortedLibraryEntries()) {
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
      this.applyFormulaValidation(formulaInput, entry.formula);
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
      unitInput.setAttribute('list', 'library-unit-presets');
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
    if (formulaKey != null) {
      entry.formula = input.value;
      this.applyFormulaValidation(input, entry.formula);
    } else entry.unit = input.value;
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

  addLibraryEntry(): void {
    const ecu = this.libraryNewEcuInput.value.trim();
    const did = this.libraryNewDidInput.value.trim();
    const formula = this.libraryNewFormulaInput.value;
    const unit = this.libraryNewUnitInput.value;
    if (ecu === '' || did === '') {
      this.callbacks.onToast('Renseignez l’ECU et le DID (ex. DA et 02D2).', 'error');
      this.libraryNewEcuInput.focus();
      return;
    }
    const key = normalizeLibraryKey(`${ecu}-${did}`);
    if (!key) {
      this.callbacks.onToast('Clé ECU-DID invalide : utilisez par exemple DA et 02D2.', 'error');
      return;
    }
    if (this.libraryEntries.some((entry) => entry.key === key)) {
      this.callbacks.onToast(`L’entrée ${key} existe déjà dans la bibliothèque.`, 'info');
      return;
    }
    if (formula.trim() === '' && unit.trim() === '') {
      this.callbacks.onToast('Renseignez au moins une formule ou une unité.', 'error');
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
    this.callbacks.onToast(`Entrée ajoutée : ${key}`, 'success');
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
    this.callbacks.onToast(`Entrée supprimée : ${key}`, 'info');
  }
}
