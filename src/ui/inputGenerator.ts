import { saveTextWithPicker } from '../lib/fileSave';
import {
  filterInputRows,
  inputColumnValues,
  inputSecondaryFileName,
  parseInputTable,
  serializeInputTable,
  type InputTable,
} from '../lib/inputTable';

type ToastKind = 'info' | 'success' | 'error';

export interface InputGeneratorCallbacks {
  onToast: (message: string, kind: ToastKind) => void;
}

function query<T extends Element>(root: ParentNode, selector: string): T {
  const el = root.querySelector<T>(selector);
  if (!el) throw new Error(`Élément introuvable : ${selector}`);
  return el;
}

/**
 * Générateur de fichiers d'input : à partir d'un CSV primaire (pids-29bit.csv),
 * affiche un tableau filtrable colonne par colonne et exporte les lignes
 * filtrées au même format.
 */
export class InputGenerator {
  private readonly overlay: HTMLElement;
  private readonly summaryEl: HTMLElement;
  private readonly fileEl: HTMLElement;
  private readonly headEl: HTMLElement;
  private readonly bodyEl: HTMLElement;
  private readonly clearBtn: HTMLButtonElement;
  private readonly exportBtn: HTMLButtonElement;
  private readonly popover: HTMLElement;
  private readonly popoverTitle: HTMLElement;
  private readonly popoverSearchWrap: HTMLElement;
  private readonly popoverSearch: HTMLInputElement;
  private readonly popoverSelectAll: HTMLInputElement;
  private readonly popoverList: HTMLElement;

  private tableData: InputTable | null = null;
  private filters = new Map<number, Set<string>>();
  private filterColumn: number | null = null;

  constructor(private readonly callbacks: InputGeneratorCallbacks) {
    this.overlay = document.createElement('div');
    this.overlay.className = 'modal-overlay library-overlay inputgen-overlay hidden';
    this.overlay.innerHTML = `
      <div class="modal-card library-card inputgen-card" role="dialog" aria-modal="true" aria-labelledby="inputgen-title">
        <div class="modal-head">
          <h3 id="inputgen-title">Générateur de fichiers d’input</h3>
          <button type="button" class="btn icon-btn" data-inputgen-close title="Fermer" aria-label="Fermer">×</button>
        </div>
        <div class="library-toolbar">
          <div class="library-toolbar-info">
            <span data-inputgen-summary></span>
            <span class="csp-hint">Filtrez chaque colonne avec ▾, cliquez dans une cellule pour la modifier, puis exportez uniquement les lignes filtrées au même format que le fichier primaire.</span>
          </div>
          <div class="library-search">
            <input type="search" data-inputgen-search placeholder="Rechercher dans les lignes…" aria-label="Rechercher dans les lignes" />
          </div>
        </div>
        <div class="library-table-wrap">
          <table class="library-table inputgen-table">
            <thead data-inputgen-head></thead>
            <tbody data-inputgen-body></tbody>
          </table>
        </div>
        <div class="modal-actions library-actions inputgen-actions">
          <span class="csp-foot-note" data-inputgen-file></span>
          <button type="button" class="btn small" data-inputgen-clear>Effacer les filtres</button>
          <button type="button" class="btn small primary" data-inputgen-export>Exporter les lignes filtrées</button>
          <button type="button" class="btn small" data-inputgen-close>Fermer</button>
        </div>
      </div>
    `;
    this.summaryEl = query(this.overlay, '[data-inputgen-summary]');
    this.fileEl = query(this.overlay, '[data-inputgen-file]');
    this.headEl = query(this.overlay, '[data-inputgen-head]');
    this.bodyEl = query(this.overlay, '[data-inputgen-body]');
    this.clearBtn = query(this.overlay, '[data-inputgen-clear]');
    this.exportBtn = query(this.overlay, '[data-inputgen-export]');
    document.body.appendChild(this.overlay);

    this.popover = document.createElement('div');
    this.popover.className = 'filter-popover library-filter-popover inputgen-filter-popover hidden';
    this.popover.dataset.inputgenPopover = '';
    this.popover.innerHTML = `
      <div class="filter-popover-head">
        <span class="filter-popover-title" data-inputgen-popover-title></span>
        <button type="button" class="btn small icon-btn" data-inputgen-popover-close title="Fermer" aria-label="Fermer">×</button>
      </div>
      <div class="filter-popover-search" data-inputgen-popover-search-wrap>
        <input type="search" data-inputgen-popover-search placeholder="Rechercher une valeur…" />
      </div>
      <label class="filter-option filter-select-all">
        <input type="checkbox" data-inputgen-select-all />
        <span>Tout sélectionner</span>
      </label>
      <div class="filter-popover-list" data-inputgen-popover-list></div>
      <div class="filter-popover-foot">
        <button type="button" class="btn small" data-inputgen-popover-clear>Effacer</button>
        <span class="filter-popover-spacer"></span>
        <button type="button" class="btn small" data-inputgen-popover-cancel>Annuler</button>
        <button type="button" class="btn small primary" data-inputgen-popover-ok>OK</button>
      </div>
    `;
    document.body.appendChild(this.popover);
    this.popoverTitle = query(this.popover, '[data-inputgen-popover-title]');
    this.popoverSearchWrap = query(this.popover, '[data-inputgen-popover-search-wrap]');
    this.popoverSearch = query(this.popover, '[data-inputgen-popover-search]');
    this.popoverSelectAll = query(this.popover, '[data-inputgen-select-all]');
    this.popoverList = query(this.popover, '[data-inputgen-popover-list]');

    this.bindEvents();
  }

  async loadFile(file: File): Promise<void> {
    try {
      const text = await file.text();
      const table = parseInputTable(text, file.name);
      if (table.rows.length === 0) {
        this.callbacks.onToast(`${file.name} : aucune ligne de données.`, 'error');
        return;
      }
      this.tableData = table;
      this.filters = new Map();
      this.closeFilterPopover();
      const search = this.overlay.querySelector<HTMLInputElement>('[data-inputgen-search]');
      if (search) search.value = '';
      this.fileEl.textContent = `Fichier : ${file.name}`;
      this.renderTable();
      this.overlay.classList.remove('hidden');
    } catch (error) {
      this.callbacks.onToast(
        `${file.name} : ${error instanceof Error ? error.message : 'lecture impossible.'}`,
        'error',
      );
    }
  }

  private bindEvents(): void {
    this.overlay.addEventListener('click', (event) => {
      const target = event.target as HTMLElement;
      if (
        event.target === this.overlay ||
        target.closest('[data-inputgen-close]')
      ) {
        this.close();
        return;
      }
      const filterBtn = target.closest<HTMLButtonElement>('[data-inputgen-filter-button]');
      if (filterBtn) {
        const column = Number(filterBtn.dataset.inputgenFilterButton);
        if (!Number.isInteger(column)) return;
        if (this.filterColumn === column) this.closeFilterPopover();
        else this.openFilterPopover(column, filterBtn);
        return;
      }
      if (target.closest('[data-inputgen-clear]')) {
        this.filters.clear();
        this.renderTable();
        return;
      }
      if (target.closest('[data-inputgen-export]')) {
        this.exportFiltered();
      }
    });

    this.overlay.addEventListener('input', (event) => {
      const input = event.target as HTMLElement;
      if (input.matches('[data-inputgen-search]')) {
        this.renderTable();
        return;
      }
      if (input.matches('td[data-inputgen-cell]')) this.handleCellInput(input);
    });

    this.popover.addEventListener('click', (event) => {
      const target = event.target as HTMLElement;
      if (
        target.closest('[data-inputgen-popover-close], [data-inputgen-popover-cancel]')
      ) {
        this.closeFilterPopover();
        return;
      }
      if (target.closest('[data-inputgen-popover-clear]')) {
        const column = this.filterColumn;
        if (column == null) return;
        this.filters.delete(column);
        this.refreshFilterButton(column);
        this.renderTable();
        this.closeFilterPopover();
        return;
      }
      if (target.closest('[data-inputgen-popover-ok]')) this.applyFilterPopover();
    });

    this.popover.addEventListener('change', (event) => {
      const target = event.target as HTMLInputElement;
      if (target === this.popoverSelectAll) {
        for (const option of this.visiblePopoverInputs()) option.checked = target.checked;
        this.updateSelectAllState();
        return;
      }
      if (!target.matches('[data-inputgen-filter-option]')) return;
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
      if (
        !target.closest('[data-inputgen-popover], [data-inputgen-filter-button]')
      ) {
        this.closeFilterPopover();
      }
    });

    // Capture pour fermer le générateur avant les autres gestionnaires Échap.
    window.addEventListener(
      'keydown',
      (event) => {
        if (event.key !== 'Escape' || this.overlay.classList.contains('hidden')) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        if (this.filterColumn != null) this.closeFilterPopover();
        else this.close();
      },
      true,
    );
  }

  close(): void {
    this.closeFilterPopover();
    this.overlay.classList.add('hidden');
  }

  private filteredEntries(): Array<{ row: string[]; index: number }> {
    const table = this.tableData;
    if (!table) return [];
    const needle = (
      this.overlay.querySelector<HTMLInputElement>('[data-inputgen-search]')?.value ?? ''
    )
      .trim()
      .toLowerCase();
    const entries: Array<{ row: string[]; index: number }> = [];
    const allowedRows = new Set(filterInputRows(table, this.filters));
    table.rows.forEach((row, index) => {
      if (!allowedRows.has(row)) return;
      if (needle !== '' && !row.some((cell) => cell.toLowerCase().includes(needle))) return;
      entries.push({ row, index });
    });
    return entries;
  }

  private filteredRows(): string[][] {
    return this.filteredEntries().map((entry) => entry.row);
  }

  private handleCellInput(cell: HTMLElement): void {
    const table = this.tableData;
    if (!table) return;
    const rowIndex = Number(cell.dataset.rowIndex);
    const colIndex = Number(cell.dataset.colIndex);
    if (!Number.isInteger(rowIndex) || !Number.isInteger(colIndex)) return;
    const row = table.rows[rowIndex];
    if (!row || colIndex < 0 || colIndex >= table.header.length) return;
    row[colIndex] = cell.textContent ?? '';
    this.updateSummary(this.filteredEntries().length);
  }

  private updateSummary(visibleCount: number): void {
    const table = this.tableData;
    if (!table) return;
    this.summaryEl.textContent = `${visibleCount} ligne(s) affichée(s) sur ${table.rows.length} · ${table.header.length} colonne(s) · cellules éditables`;
  }

  private renderTable(): void {
    const table = this.tableData;
    if (!table) return;
    this.renderHead(table);
    const entries = this.filteredEntries();
    const fragment = document.createDocumentFragment();
    for (const { row, index } of entries) {
      const tr = document.createElement('tr');
      for (let column = 0; column < table.header.length; column++) {
        const td = document.createElement('td');
        const value = row[column] ?? '';
        td.textContent = value;
        td.title = value;
        td.contentEditable = 'true';
        td.spellcheck = false;
        td.dataset.inputgenCell = '';
        td.dataset.rowIndex = String(index);
        td.dataset.colIndex = String(column);
        tr.appendChild(td);
      }
      fragment.appendChild(tr);
    }
    this.bodyEl.replaceChildren(fragment);
    this.updateSummary(entries.length);
    this.clearBtn.disabled = this.filters.size === 0;
    this.exportBtn.disabled = entries.length === 0;
  }

  private renderHead(table: InputTable): void {
    const tr = document.createElement('tr');
    table.header.forEach((label, column) => {
      const th = document.createElement('th');
      const inner = document.createElement('div');
      inner.className = 'csp-th-inner';
      const text = document.createElement('span');
      text.className = 'table-header-label';
      text.textContent = label;
      text.title = label;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'header-filter-btn';
      button.dataset.inputgenFilterButton = String(column);
      button.title = `Filtrer par ${label}`;
      button.setAttribute('aria-label', `Filtrer par ${label}`);
      button.textContent = '▾';
      this.refreshFilterButton(column, button);
      inner.append(text, button);
      th.appendChild(inner);
      tr.appendChild(th);
    });
    this.headEl.replaceChildren(tr);
  }

  private refreshFilterButton(column: number, provided?: HTMLButtonElement): void {
    const button =
      provided ??
      this.headEl.querySelector<HTMLButtonElement>(
        `[data-inputgen-filter-button="${column}"]`,
      );
    if (!button) return;
    button.classList.toggle('active', this.filters.has(column));
  }

  private openFilterPopover(column: number, anchor: HTMLElement): void {
    const table = this.tableData;
    if (!table) return;
    const values = inputColumnValues(table, column);
    if (values.length === 0) return;
    if (this.filterColumn != null) this.closeFilterPopover();
    this.filterColumn = column;
    this.popoverTitle.textContent = `${table.header[column] || `Colonne ${column + 1}`} (${values.length})`;
    this.popoverSearch.value = '';
    this.popoverSearchWrap.classList.toggle('hidden', values.length <= 6);
    const selected = this.filters.get(column) ?? new Set(values);
    this.popoverList.replaceChildren();
    const fragment = document.createDocumentFragment();
    for (const value of values) {
      const option = document.createElement('label');
      option.className = 'filter-option';
      option.dataset.search = value.toLowerCase();
      option.title = value || '(vide)';
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.dataset.inputgenFilterOption = '';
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
      this.popoverList.querySelectorAll<HTMLInputElement>(
        '[data-inputgen-filter-option]',
      ),
    ).filter((input) => !input.closest('.filter-option')?.classList.contains('hidden'));
  }

  private updateSelectAllState(): void {
    const visible = this.visiblePopoverInputs();
    const checked = visible.filter((input) => input.checked).length;
    this.popoverSelectAll.checked = visible.length > 0 && checked === visible.length;
    this.popoverSelectAll.indeterminate = checked > 0 && checked < visible.length;
  }

  private applyFilterPopover(): void {
    const column = this.filterColumn;
    const table = this.tableData;
    if (column == null || !table) return;
    const allValues = inputColumnValues(table, column);
    const selected = new Set(
      Array.from(
        this.popoverList.querySelectorAll<HTMLInputElement>(
          '[data-inputgen-filter-option]:checked',
        ),
        (input) => input.value,
      ),
    );
    if (selected.size === allValues.length) this.filters.delete(column);
    else this.filters.set(column, selected);
    this.refreshFilterButton(column);
    this.renderTable();
    this.closeFilterPopover();
  }

  private closeFilterPopover(): void {
    if (this.filterColumn == null) return;
    this.filterColumn = null;
    this.popover.classList.add('hidden');
  }

  private exportFiltered(): void {
    const table = this.tableData;
    if (!table) return;
    const rows = this.filteredRows();
    if (rows.length === 0) {
      this.callbacks.onToast('Aucune ligne à exporter.', 'info');
      return;
    }
    const content = serializeInputTable(table, rows);
    const fileName = inputSecondaryFileName(table.fileName);
    void saveTextWithPicker({
      fileName,
      content,
      description: 'Fichier CSV filtré',
      accept: { 'text/csv': ['.csv'] },
      mimeType: 'text/csv',
    })
      .then((result) => {
        if (!result) return;
        this.callbacks.onToast(
          `Fichier secondaire exporté : ${result.name} (${rows.length} ligne(s)).`,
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
