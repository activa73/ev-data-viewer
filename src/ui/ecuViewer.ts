import { ecuExportFileName, serializeEcus } from '../lib/ecuExport';
import { saveTextWithPicker } from '../lib/fileSave';
import type { EcuEntry } from '../lib/vehicleSettings';

type ToastKind = 'info' | 'success' | 'error';

export interface EcuViewerCallbacks {
  onEntriesChange: (entries: EcuEntry[]) => void;
  onToast: (message: string, kind: ToastKind) => void;
}

const ECU_COLUMNS: ReadonlyArray<{ key: keyof EcuEntry; label: string }> = [
  { key: 'name', label: 'Calculateur' },
  { key: 'address', label: 'Adresse / CAN' },
  { key: 'bus', label: 'Bus' },
  { key: 'supplier', label: 'Fournisseur' },
  { key: 'softwareVersion', label: 'Version logicielle' },
  { key: 'partNumber', label: 'Réf. pièce / étalonnage' },
];

function query<T extends Element>(root: ParentNode, selector: string): T {
  const el = root.querySelector<T>(selector);
  if (!el) throw new Error(`Élément introuvable : ${selector}`);
  return el;
}

function sanitizeCell(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

/** Tableau des calculateurs : filtres par colonne, édition directe et export réimportable. */
export class EcuViewer {
  private readonly section: HTMLElement;
  private readonly headEl: HTMLElement;
  private readonly bodyEl: HTMLElement;
  private readonly countEl: HTMLElement;
  private readonly clearFiltersBtn: HTMLButtonElement;
  private readonly exportBtn: HTMLButtonElement;
  private readonly popover: HTMLElement;
  private readonly popoverTitle: HTMLElement;
  private readonly popoverSearchWrap: HTMLElement;
  private readonly popoverSearch: HTMLInputElement;
  private readonly popoverSelectAll: HTMLInputElement;
  private readonly popoverList: HTMLElement;

  private entries: EcuEntry[] = [];
  private filters: Array<Set<string> | null> = ECU_COLUMNS.map(() => null);
  private filterColumn: number | null = null;
  private fileName = '';

  constructor(section: HTMLElement, private readonly callbacks: EcuViewerCallbacks) {
    this.section = section;
    this.headEl = query(section, '[data-ecu-table-head]');
    this.bodyEl = query(section, '[data-ecu-table-body]');
    this.countEl = query(section, '[data-ecu-count]');
    this.clearFiltersBtn = query(section, '[data-ecu-clear-filters]');
    this.exportBtn = query(section, '[data-ecu-export]');

    this.popover = document.createElement('div');
    this.popover.className = 'filter-popover ecu-filter-popover hidden';
    this.popover.dataset.ecuPopover = '';
    this.popover.innerHTML = `
      <div class="filter-popover-head">
        <span class="filter-popover-title" data-ecu-popover-title></span>
        <button type="button" class="btn small icon-btn" data-ecu-popover-close title="Fermer" aria-label="Fermer">×</button>
      </div>
      <div class="filter-popover-search" data-ecu-popover-search-wrap>
        <input type="search" data-ecu-popover-search placeholder="Rechercher une valeur…" />
      </div>
      <label class="filter-option filter-select-all">
        <input type="checkbox" data-ecu-select-all />
        <span>Tout sélectionner</span>
      </label>
      <div class="filter-popover-list" data-ecu-popover-list></div>
      <div class="filter-popover-foot">
        <button type="button" class="btn small" data-ecu-popover-clear>Effacer</button>
        <span class="filter-popover-spacer"></span>
        <button type="button" class="btn small" data-ecu-popover-cancel>Annuler</button>
        <button type="button" class="btn small primary" data-ecu-popover-ok>OK</button>
      </div>
    `;
    document.body.appendChild(this.popover);
    this.popoverTitle = query(this.popover, '[data-ecu-popover-title]');
    this.popoverSearchWrap = query(this.popover, '[data-ecu-popover-search-wrap]');
    this.popoverSearch = query(this.popover, '[data-ecu-popover-search]');
    this.popoverSelectAll = query(this.popover, '[data-ecu-select-all]');
    this.popoverList = query(this.popover, '[data-ecu-popover-list]');

    this.bindEvents();
  }

  open(entries: EcuEntry[], fileName: string): void {
    this.entries = entries.map((entry) => ({ ...entry }));
    this.fileName = fileName;
    this.filters = ECU_COLUMNS.map(() => null);
    this.closePopover();
    this.renderHead();
    this.renderBody();
  }

  close(): void {
    this.closePopover();
  }

  private bindEvents(): void {
    this.section.addEventListener('click', (event) => {
      const target = event.target as HTMLElement;
      const filterBtn = target.closest<HTMLButtonElement>('[data-ecu-filter-button]');
      if (filterBtn) {
        const column = Number(filterBtn.dataset.ecuFilterButton);
        if (!Number.isInteger(column)) return;
        if (this.filterColumn === column) this.closePopover();
        else this.openPopover(column, filterBtn);
        return;
      }
      if (target.closest('[data-ecu-add-row]')) {
        this.addEntry();
        return;
      }
      if (target.closest('[data-ecu-clear-filters]')) {
        this.filters = ECU_COLUMNS.map(() => null);
        this.closePopover();
        this.renderHead();
        this.renderBody();
        return;
      }
      if (target.closest('[data-ecu-export]')) this.exportEntries();
    });

    this.section.addEventListener('input', (event) => {
      const target = event.target as HTMLElement;
      if (!target.matches('td[data-ecu-cell]')) return;
      this.applyCellEdit(target, false);
    });

    this.section.addEventListener('focusout', (event) => {
      const target = event.target as HTMLElement;
      if (!target.matches('td[data-ecu-cell]')) return;
      this.applyCellEdit(target, true);
    });

    this.section.addEventListener('keydown', (event) => {
      const target = event.target as HTMLElement;
      if (!target.matches('td[data-ecu-cell]')) return;
      if (event.key === 'Enter') {
        event.preventDefault();
        target.blur();
      }
    });

    this.popover.addEventListener('click', (event) => {
      const target = event.target as HTMLElement;
      if (target.closest('[data-ecu-popover-close], [data-ecu-popover-cancel]')) {
        this.closePopover();
        return;
      }
      if (target.closest('[data-ecu-popover-clear]')) {
        const column = this.filterColumn;
        if (column == null) return;
        this.filters[column] = null;
        this.renderHead();
        this.renderBody();
        this.closePopover();
        return;
      }
      if (target.closest('[data-ecu-popover-ok]')) this.applyPopover();
    });

    this.popover.addEventListener('change', (event) => {
      const target = event.target as HTMLInputElement;
      if (target === this.popoverSelectAll) {
        for (const option of this.visiblePopoverInputs()) option.checked = target.checked;
        this.updateSelectAllState();
        return;
      }
      if (!target.matches('[data-ecu-filter-option]')) return;
      this.updateSelectAllState();
    });

    this.popoverSearch.addEventListener('input', () => {
      const needle = this.popoverSearch.value.trim().toLowerCase();
      for (const option of this.popoverList.querySelectorAll<HTMLElement>('.filter-option')) {
        const haystack = option.dataset.search ?? '';
        option.classList.toggle('hidden', needle !== '' && !haystack.includes(needle));
      }
      this.updateSelectAllState();
    });

    document.addEventListener('pointerdown', (event) => {
      const target = event.target as HTMLElement | null;
      if (!target || this.filterColumn == null) return;
      if (!target.closest('[data-ecu-popover], [data-ecu-filter-button]')) {
        this.closePopover();
      }
    });

    window.addEventListener(
      'keydown',
      (event) => {
        if (event.key !== 'Escape' || this.filterColumn == null) return;
        if (this.section.classList.contains('hidden')) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        this.closePopover();
      },
      true,
    );
  }

  private applyCellEdit(cell: HTMLElement, normalize: boolean): void {
    const rowIndex = Number(cell.dataset.rowIndex);
    const key = cell.dataset.ecuField as keyof EcuEntry | undefined;
    if (!Number.isInteger(rowIndex) || !key) return;
    const entry = this.entries[rowIndex];
    if (!entry) return;
    const raw = cell.textContent ?? '';
    const value = normalize ? sanitizeCell(raw) : raw.replace(/\r?\n/g, ' ');
    if (normalize && cell.textContent !== value) cell.textContent = value;
    cell.title = value;
    if (entry[key] === value) return;
    entry[key] = value;
    this.callbacks.onEntriesChange(this.entries.map((item) => ({ ...item })));
  }

  private addEntry(): void {
    this.entries.push({
      name: '',
      address: '',
      bus: '',
      supplier: '',
      softwareVersion: '',
      partNumber: '',
    });
    this.filters = ECU_COLUMNS.map(() => null);
    this.closePopover();
    this.callbacks.onEntriesChange(this.entries.map((item) => ({ ...item })));
    this.renderHead();
    this.renderBody();
    const rows = this.bodyEl.querySelectorAll<HTMLElement>('tr');
    const last = rows[rows.length - 1];
    const firstCell = last?.querySelector<HTMLElement>('td[data-ecu-cell]');
    last?.scrollIntoView({ block: 'nearest' });
    firstCell?.focus();
  }

  private filteredIndices(): number[] {
    return this.entries
      .map((_, index) => index)
      .filter((index) => {
        const entry = this.entries[index];
        return ECU_COLUMNS.every((column, position) => {
          const allowed = this.filters[position];
          return allowed == null || allowed.has(entry[column.key] ?? '');
        });
      });
  }

  private columnValues(index: number): string[] {
    const key = ECU_COLUMNS[index].key;
    const values = new Set<string>();
    for (const entry of this.entries) values.add(entry[key] ?? '');
    return [...values].sort((a, b) =>
      a.localeCompare(b, 'fr', { numeric: true, sensitivity: 'base' }),
    );
  }

  private renderHead(): void {
    const tr = document.createElement('tr');
    ECU_COLUMNS.forEach((column, index) => {
      const th = document.createElement('th');
      const inner = document.createElement('div');
      inner.className = 'csp-th-inner ecu-th-inner';
      const label = document.createElement('span');
      label.className = 'table-header-label';
      label.textContent = column.label;
      label.title = column.label;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'header-filter-btn';
      button.dataset.ecuFilterButton = String(index);
      button.title = `Filtrer par ${column.label}`;
      button.setAttribute('aria-label', `Filtrer par ${column.label}`);
      button.textContent = '▾';
      if (this.filters[index] != null) button.classList.add('active');
      inner.append(label, button);
      th.appendChild(inner);
      tr.appendChild(th);
    });
    this.headEl.replaceChildren(tr);
  }

  private renderBody(): void {
    const indices = this.filteredIndices();
    const fragment = document.createDocumentFragment();
    for (const index of indices) {
      const entry = this.entries[index];
      const tr = document.createElement('tr');
      ECU_COLUMNS.forEach((column) => {
        const td = document.createElement('td');
        const value = entry[column.key] ?? '';
        td.textContent = value;
        td.title = value;
        td.contentEditable = 'true';
        td.spellcheck = false;
        td.dataset.ecuCell = '';
        td.dataset.rowIndex = String(index);
        td.dataset.ecuField = column.key;
        tr.appendChild(td);
      });
      fragment.appendChild(tr);
    }
    if (indices.length === 0) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = ECU_COLUMNS.length;
      td.className = 'ecu-empty-row';
      td.textContent = 'Aucun calculateur ne correspond aux filtres.';
      tr.appendChild(td);
      fragment.appendChild(tr);
    }
    this.bodyEl.replaceChildren(fragment);
    const total = this.entries.length;
    const visible = indices.length;
    this.countEl.textContent =
      visible === total
        ? `${total} calculateur(s) détecté(s) · cellules éditables`
        : `${visible} calculateur(s) affiché(s) sur ${total} · cellules éditables`;
    const hasFilters = this.filters.some((filter) => filter != null);
    this.clearFiltersBtn.disabled = !hasFilters;
    this.exportBtn.disabled = total === 0;
  }

  private openPopover(column: number, anchor: HTMLElement): void {
    const values = this.columnValues(column);
    if (values.length === 0) return;
    if (this.filterColumn != null) this.closePopover();
    this.filterColumn = column;
    this.popoverTitle.textContent = `${ECU_COLUMNS[column].label} (${values.length})`;
    this.popoverSearch.value = '';
    this.popoverSearchWrap.classList.toggle('hidden', values.length <= 6);
    const selected = this.filters[column] ?? new Set(values);
    this.popoverList.replaceChildren();
    const fragment = document.createDocumentFragment();
    for (const value of values) {
      const option = document.createElement('label');
      option.className = 'filter-option';
      option.dataset.search = (value || '(vide)').toLowerCase();
      option.title = value || '(vide)';
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.dataset.ecuFilterOption = '';
      input.value = value;
      input.checked = selected.has(value);
      const text = document.createElement('span');
      text.textContent = value || '(vide)';
      option.append(input, text);
      fragment.appendChild(option);
    }
    this.popoverList.appendChild(fragment);
    this.updateSelectAllState();
    this.popover.classList.remove('hidden');
    const rect = anchor.getBoundingClientRect();
    const popRect = this.popover.getBoundingClientRect();
    let left = rect.left;
    if (left + popRect.width > window.innerWidth - 8) {
      left = window.innerWidth - popRect.width - 8;
    }
    let top = rect.bottom + 4;
    if (top + popRect.height > window.innerHeight - 8) {
      top = rect.top - popRect.height - 4;
    }
    this.popover.style.left = `${Math.max(8, left)}px`;
    this.popover.style.top = `${Math.max(8, top)}px`;
    if (!this.popoverSearchWrap.classList.contains('hidden')) this.popoverSearch.focus();
  }

  private visiblePopoverInputs(): HTMLInputElement[] {
    return Array.from(
      this.popoverList.querySelectorAll<HTMLInputElement>('[data-ecu-filter-option]'),
    ).filter((input) => !input.closest('.filter-option')?.classList.contains('hidden'));
  }

  private updateSelectAllState(): void {
    const visible = this.visiblePopoverInputs();
    const checked = visible.filter((input) => input.checked).length;
    this.popoverSelectAll.checked = visible.length > 0 && checked === visible.length;
    this.popoverSelectAll.indeterminate = checked > 0 && checked < visible.length;
  }

  private applyPopover(): void {
    const column = this.filterColumn;
    if (column == null) return;
    const allValues = this.columnValues(column);
    const selected = new Set(
      Array.from(
        this.popoverList.querySelectorAll<HTMLInputElement>(
          '[data-ecu-filter-option]:checked',
        ),
        (input) => input.value,
      ),
    );
    this.filters[column] = selected.size === allValues.length ? null : selected;
    this.closePopover();
    this.renderHead();
    this.renderBody();
  }

  private closePopover(): void {
    if (this.filterColumn == null) return;
    this.filterColumn = null;
    this.popover.classList.add('hidden');
  }

  private exportEntries(): void {
    if (this.entries.length === 0) {
      this.callbacks.onToast('Aucun calculateur à exporter.', 'info');
      return;
    }
    const content = `${serializeEcus(this.entries)}\n`;
    void saveTextWithPicker({
      fileName: ecuExportFileName(this.fileName),
      content,
      description: 'Fichier des calculateurs',
      accept: { 'text/plain': ['.txt'] },
      mimeType: 'text/plain',
    })
      .then((result) => {
        if (!result) return;
        this.callbacks.onToast(
          `Calculateurs exportés : ${result.name} (${this.entries.length}).`,
          'success',
        );
      })
      .catch((error: unknown) => {
        this.callbacks.onToast(
          `Export : ${error instanceof Error ? error.message : 'échec.'}`,
          'error',
        );
      });
  }
}
