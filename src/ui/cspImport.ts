import {
  buildCspLibraryFormulas,
  buildCspLibraryUnits,
  cspUnitLabel,
  parseCspFile,
  type CspEntry,
  type CspFormulaChoice,
} from '../lib/csp';
import {
  FORMULA_KEY_PREFIX,
  UNIT_KEY_PREFIX,
} from '../lib/formulaLibrary';
import { parsePidsCsvFile } from '../lib/pidsCsv';
import { query } from './dom';

type ToastKind = 'info' | 'success' | 'error';

export interface CspImportCallbacks {
  onToast: (message: string, kind: ToastKind, duration?: number) => void;
  onLibraryChanged: () => void;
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

/** Modale d'import d'une liste de formules (.csp ou CSV de PID) vers la bibliothèque. */
export class CspImport {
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

  constructor(root: HTMLElement, private readonly callbacks: CspImportCallbacks) {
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
    this.bindEvents();
  }

  isOpen(): boolean {
    return !this.cspOverlay.classList.contains('hidden');
  }

  closeFilterPopoverIfOpen(): boolean {
    if (this.cspFilterPopoverKey == null) return false;
    this.closeCspFilterPopover();
    return true;
  }

  closeIfOpen(): boolean {
    if (this.cspOverlay.classList.contains('hidden')) return false;
    this.closeCspModal();
    return true;
  }

  close(): void {
    this.closeCspModal();
  }

  private bindEvents(): void {
    this.cspOverlay.addEventListener('click', (event) => {
      if (event.target === this.cspOverlay) {
        this.closeCspModal();
        return;
      }
      const action = (event.target as HTMLElement).closest<HTMLElement>('[data-action]');
      if (!action) return;
      switch (action.dataset.action) {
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
        case 'csp-select-missing':
          this.selectCspMissing();
          break;
        case 'csp-select-existing':
          this.selectCspExistingReplace();
          break;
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
        }
      }
      this.updateCspSelectionUi();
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
    document.addEventListener('pointerdown', (event) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        this.cspFilterPopoverKey != null &&
        !target.closest('[data-csp-filter-popover], [data-csp-filter-button]')
      ) {
        this.closeCspFilterPopover();
      }
    });
  }

  async open(name: string, content: string, pids: boolean): Promise<void> {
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
      this.callbacks.onToast(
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

  private selectCspMissing(): void {
    this.cspSelected.clear();
    for (const entry of this.visibleCspEntries()) {
      if (!entry.exportable) continue;
      const isExisting = entry.key !== '' && this.cspExistingFormulas.has(entry.key);
      if (!isExisting) this.cspSelected.add(entry.index);
    }
    this.syncCspCheckboxes();
    this.updateCspSelectionUi();
  }

  private selectCspExistingReplace(): void {
    for (const entry of this.visibleCspEntries()) {
      if (!entry.exportable) continue;
      const isExisting = entry.key !== '' && this.cspExistingFormulas.has(entry.key);
      if (!isExisting) continue;
      this.cspSelected.add(entry.index);
      this.cspChoices.set(entry.index, 'replace');
      const select = this.cspTableBody.querySelector<HTMLSelectElement>(
        `[data-csp-choice="${entry.index}"]`,
      );
      if (select) select.value = 'replace';
    }
    this.syncCspCheckboxes();
    this.updateCspSelectionUi();
  }

  private syncCspCheckboxes(): void {
    for (const input of this.cspTableBody.querySelectorAll<HTMLInputElement>('[data-csp-check]')) {
      const entryIndex = Number(input.dataset.cspCheck);
      input.checked = this.cspSelected.has(entryIndex);
    }
  }

  private updateCspSelectionUi(): void {
    const visible = this.visibleCspEntries();
    const exportable = this.cspEntries.filter((entry) => entry.exportable);
    const selectedEntries = exportable.filter((entry) => this.cspSelected.has(entry.index));
    const selected = selectedEntries.length;
    const existing = this.cspEntries.filter(
      (entry) => entry.key !== '' && this.cspExistingFormulas.has(entry.key),
    ).length;
    const selectedExisting = selectedEntries.filter(
      (entry) => entry.key !== '' && this.cspExistingFormulas.has(entry.key),
    );
    const replaced = selectedExisting.filter(
      (entry) => this.cspChoices.get(entry.index) === 'replace',
    ).length;
    const kept = selectedExisting.length - replaced;
    const duplicateKeys = new Set<string>();
    const seenKeys = new Set<string>();
    for (const entry of this.cspEntries) {
      if (!entry.key) continue;
      if (seenKeys.has(entry.key)) duplicateKeys.add(entry.key);
      else seenKeys.add(entry.key);
    }
    const filtered = visible.length !== this.cspEntries.length;
    let summary =
      (filtered
        ? `${visible.length} / ${this.cspEntries.length} entrée(s) affichée(s) · `
        : `${this.cspEntries.length} entrée(s) · `) +
      `${exportable.length} convertible(s) · ` +
      `${existing} déjà dans la bibliothèque · ${selected} sélectionnée(s)`;
    if (selectedExisting.length > 0) {
      summary += ` · ${replaced} remplacement(s), ${kept} conservation(s)`;
    }
    if (duplicateKeys.size > 0) {
      summary += ` · ${duplicateKeys.size} doublon(s) ECU-DID`;
    }
    this.cspSummary.textContent = summary;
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
      this.callbacks.onToast('Aucune formule sélectionnée à exporter.', 'info');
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
      this.callbacks.onLibraryChanged();
      this.closeCspModal();
      this.callbacks.onToast(
        `Bibliothèque mise à jour : ${keys.length} formule(s) exportée(s)` +
          (unitCount > 0 ? ` et ${unitCount} unité(s)` : '') +
          (overwritten > 0 ? ` (${overwritten} remplacée(s))` : '') +
          '.',
        'success',
      );
    } catch {
      this.callbacks.onToast(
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
}
