import { saveTextWithPicker } from '../lib/fileSave';
import type { EcuEntry } from '../lib/vehicleSettings';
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
  getEcus: () => EcuEntry[];
}

function normalizeEcuAddress(value: string): string {
  return value.trim().toUpperCase().replace(/^0X/, '');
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
  private readonly colgroupEl: HTMLTableColElement;
  private readonly tableEl: HTMLTableElement;
  private readonly ecuSummaryBlock: HTMLElement;
  private readonly ecuSummaryTitleEl: HTMLElement;
  private readonly ecuSummaryBodyEl: HTMLElement;
  private readonly clearBtn: HTMLButtonElement;
  private readonly exportBtn: HTMLButtonElement;
  private readonly popover: HTMLElement;
  private readonly popoverTitle: HTMLElement;
  private readonly popoverSearchWrap: HTMLElement;
  private readonly popoverSearch: HTMLInputElement;
  private readonly popoverSelectAll: HTMLInputElement;
  private readonly popoverList: HTMLElement;
  private readonly contextMenu: HTMLElement;
  private readonly hideColumnBtn: HTMLButtonElement;
  private readonly showColumnsBtn: HTMLButtonElement;

  private tableData: InputTable | null = null;
  private filters = new Map<number, Set<string>>();
  private filterColumn: number | null = null;
  private visibleColumns: number[] = [];
  private columnWidths: number[] = [];
  private dragColumn: number | null = null;
  private resizeState: { column: number; startX: number; startWidth: number } | null = null;
  private contextColumn: number | null = null;
  private hiddenColumns = new Map<number, number>();
  private ecuColumn: number | null = null;
  private ecuFilters = new Set<string>();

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
            <span class="csp-hint">Filtrez chaque colonne avec ▾, cliquez dans une cellule pour la modifier, clic droit sur un en-tête pour masquer une colonne, puis exportez uniquement les lignes filtrées au même format que le fichier primaire.</span>
          </div>
        </div>
        <div class="inputgen-ecu-summary" data-inputgen-ecu-summary>
          <div class="hidden" data-inputgen-ecu-block>
            <div class="inputgen-ecu-summary-head">
              <span class="inputgen-ecu-summary-title" data-inputgen-ecu-summary-title></span>
              <span class="csp-hint">Cliquez une ou plusieurs lignes pour filtrer le tableau ci-dessous ; recliquez une ligne pour la retirer.</span>
            </div>
            <div class="inputgen-ecu-summary-wrap">
              <table class="inputgen-ecu-table">
                <thead>
                  <tr>
                    <th>ECU</th>
                    <th>Calculateur</th>
                    <th>Bus</th>
                    <th>Fournisseur</th>
                    <th>Version logicielle</th>
                    <th>Réf. pièce / étalonnage</th>
                    <th>Lignes</th>
                  </tr>
                </thead>
                <tbody data-inputgen-ecu-summary-body></tbody>
              </table>
            </div>
          </div>
          <div class="inputgen-did-list-row">
            <span class="inputgen-ecu-summary-title">DID liste</span>
            <div class="library-search">
              <input type="search" data-inputgen-search placeholder="Rechercher dans les lignes…" aria-label="Rechercher dans les lignes" />
            </div>
          </div>
        </div>
        <div class="library-table-wrap">
          <table class="library-table inputgen-table">
            <colgroup data-inputgen-colgroup></colgroup>
            <thead data-inputgen-head></thead>
            <tbody data-inputgen-body></tbody>
          </table>
        </div>
        <div class="modal-actions library-actions inputgen-actions">
          <div class="inputgen-actions-left">
            <span class="csp-foot-note" data-inputgen-file></span>
          </div>
          <div class="inputgen-actions-right">
            <button type="button" class="btn small" data-inputgen-add-row>Ajouter une ligne</button>
            <button type="button" class="btn small" data-inputgen-clear>Effacer les filtres</button>
            <button type="button" class="btn small primary" data-inputgen-export>Exporter les lignes filtrées</button>
            <button type="button" class="btn small" data-inputgen-close>Fermer</button>
          </div>
        </div>
      </div>
    `;
    this.summaryEl = query(this.overlay, '[data-inputgen-summary]');
    this.fileEl = query(this.overlay, '[data-inputgen-file]');
    this.headEl = query(this.overlay, '[data-inputgen-head]');
    this.bodyEl = query(this.overlay, '[data-inputgen-body]');
    this.colgroupEl = query(this.overlay, '[data-inputgen-colgroup]');
    this.tableEl = query(this.overlay, '.inputgen-table');
    this.ecuSummaryBlock = query(this.overlay, '[data-inputgen-ecu-block]');
    this.ecuSummaryTitleEl = query(this.overlay, '[data-inputgen-ecu-summary-title]');
    this.ecuSummaryBodyEl = query(this.overlay, '[data-inputgen-ecu-summary-body]');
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

    this.contextMenu = document.createElement('div');
    this.contextMenu.className = 'inputgen-context-menu hidden';
    this.contextMenu.dataset.inputgenContextMenu = '';
    this.contextMenu.innerHTML = `
      <button type="button" data-inputgen-hide-column>Masquer la colonne</button>
      <button type="button" data-inputgen-show-columns>Afficher toutes les colonnes masquées</button>
    `;
    document.body.appendChild(this.contextMenu);
    this.hideColumnBtn = query(this.contextMenu, '[data-inputgen-hide-column]');
    this.showColumnsBtn = query(this.contextMenu, '[data-inputgen-show-columns]');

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
      this.visibleColumns = table.header.map((_, index) => index);
      this.columnWidths = this.computeColumnWidths(table);
      this.hiddenColumns = new Map();
      this.ecuFilters = new Set();
      this.ecuColumn = table.header.findIndex((label) => label.trim().toLowerCase() === 'ecu');
      if (this.ecuColumn < 0) this.ecuColumn = null;
      this.renderEcuSummary();
      this.closeContextMenu();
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
      const ecuRow = target.closest<HTMLElement>('[data-inputgen-ecu-row]');
      if (ecuRow) {
        const value = ecuRow.dataset.inputgenEcuRow ?? '';
        if (this.ecuFilters.has(value)) this.ecuFilters.delete(value);
        else this.ecuFilters.add(value);
        this.renderEcuSummary();
        this.renderTable();
        return;
      }
      if (target.closest('[data-inputgen-add-row]')) {
        this.addRow();
        return;
      }
      if (target.closest('[data-inputgen-clear]')) {
        this.filters.clear();
        this.ecuFilters.clear();
        this.renderEcuSummary();
        this.renderTable();
        return;
      }
      if (target.closest('[data-inputgen-export]')) {
        this.exportFiltered();
      }
    });

    this.headEl.addEventListener('contextmenu', (event) => {
      const th = (event.target as HTMLElement).closest<HTMLElement>('th[data-gen-col]');
      if (!th) return;
      const column = Number(th.dataset.genCol);
      if (!Number.isInteger(column)) return;
      event.preventDefault();
      this.closeFilterPopover();
      this.contextColumn = column;
      this.hideColumnBtn.disabled = this.visibleColumns.length <= 1;
      this.showColumnsBtn.classList.toggle('hidden', this.hiddenColumns.size === 0);
      this.contextMenu.classList.remove('hidden');
      const menuRect = this.contextMenu.getBoundingClientRect();
      const left = Math.min(event.clientX, window.innerWidth - menuRect.width - 8);
      const top = Math.min(event.clientY, window.innerHeight - menuRect.height - 8);
      this.contextMenu.style.left = `${Math.max(8, left)}px`;
      this.contextMenu.style.top = `${Math.max(8, top)}px`;
    });
    this.contextMenu.addEventListener('click', (event) => {
      const target = event.target as HTMLElement;
      if (target.closest('[data-inputgen-hide-column]')) {
        this.hideContextColumn();
        return;
      }
      if (target.closest('[data-inputgen-show-columns]')) {
        this.showHiddenColumns();
      }
    });
    document.addEventListener('pointerdown', (event) => {
      const target = event.target as HTMLElement | null;
      if (!target || this.contextMenu.classList.contains('hidden')) return;
      if (!target.closest('[data-inputgen-context-menu]')) this.closeContextMenu();
    });
    this.headEl.addEventListener('pointerdown', (event) => {
      const handle = (event.target as HTMLElement).closest<HTMLElement>('.inputgen-col-resize');
      if (!handle) return;
      const column = Number(handle.dataset.inputgenResize);
      if (!Number.isInteger(column) || !this.tableData) return;
      event.preventDefault();
      event.stopPropagation();
      this.resizeState = {
        column,
        startX: event.clientX,
        startWidth: this.columnWidths[column] ?? 120,
      };
      this.overlay.classList.add('resizing-col');
      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
    });
    const onPointerMove = (event: PointerEvent) => {
      const state = this.resizeState;
      if (!state) return;
      const width = Math.max(48, Math.min(900, Math.round(state.startWidth + event.clientX - state.startX)));
      this.columnWidths[state.column] = width;
      this.applyColumnWidths();
    };
    const onPointerUp = () => {
      this.resizeState = null;
      this.overlay.classList.remove('resizing-col');
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    };
    this.headEl.addEventListener('dragstart', (event) => {
      if (this.resizeState) {
        event.preventDefault();
        return;
      }
      const th = (event.target as HTMLElement).closest<HTMLElement>('th[data-gen-col]');
      if (!th) return;
      const column = Number(th.dataset.genCol);
      if (!Number.isInteger(column)) return;
      this.dragColumn = column;
      th.classList.add('dragging');
      event.dataTransfer?.setData('text/plain', String(column));
      if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
    });
    this.headEl.addEventListener('dragend', (event) => {
      (event.target as HTMLElement)
        .closest<HTMLElement>('th[data-gen-col]')
        ?.classList.remove('dragging');
      this.headEl
        .querySelectorAll('.drag-over')
        .forEach((el) => el.classList.remove('drag-over'));
    });
    this.headEl.addEventListener('dragover', (event) => {
      const th = (event.target as HTMLElement).closest<HTMLElement>('th[data-gen-col]');
      if (!th || this.dragColumn == null) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
      this.headEl
        .querySelectorAll('.drag-over')
        .forEach((el) => el.classList.remove('drag-over'));
      th.classList.add('drag-over');
    });
    this.headEl.addEventListener('drop', (event) => {
      const th = (event.target as HTMLElement).closest<HTMLElement>('th[data-gen-col]');
      const dragged = this.dragColumn;
      this.dragColumn = null;
      if (!th || dragged == null) return;
      event.preventDefault();
      const target = Number(th.dataset.genCol);
      if (!Number.isInteger(target) || target === dragged) return;
      const from = this.visibleColumns.indexOf(dragged);
      const to = this.visibleColumns.indexOf(target);
      if (from < 0 || to < 0) return;
      this.visibleColumns.splice(from, 1);
      this.visibleColumns.splice(to, 0, dragged);
      if (this.tableData) {
        this.renderHead(this.tableData);
        this.renderTable();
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
        if (!this.contextMenu.classList.contains('hidden')) this.closeContextMenu();
        else if (this.filterColumn != null) this.closeFilterPopover();
        else this.close();
      },
      true,
    );
  }

  close(): void {
    this.closeFilterPopover();
    this.closeContextMenu();
    this.overlay.classList.add('hidden');
  }

  private closeContextMenu(): void {
    this.contextColumn = null;
    this.contextMenu.classList.add('hidden');
  }

  private hideContextColumn(): void {
    const column = this.contextColumn;
    this.closeContextMenu();
    if (column == null) return;
    if (this.visibleColumns.length <= 1) {
      this.callbacks.onToast('Impossible de masquer la dernière colonne visible.', 'info');
      return;
    }
    const position = this.visibleColumns.indexOf(column);
    if (position < 0) return;
    this.visibleColumns.splice(position, 1);
    this.hiddenColumns.set(column, position);
    if (this.tableData) {
      this.renderHead(this.tableData);
      this.renderTable();
    }
  }

  private showHiddenColumns(): void {
    this.closeContextMenu();
    if (this.hiddenColumns.size === 0) return;
    const hidden = [...this.hiddenColumns.entries()].sort((a, b) => a[1] - b[1]);
    for (const [column, position] of hidden) {
      if (this.visibleColumns.includes(column)) continue;
      this.visibleColumns.splice(
        Math.min(Math.max(0, position), this.visibleColumns.length),
        0,
        column,
      );
    }
    this.hiddenColumns.clear();
    if (this.tableData) {
      this.renderHead(this.tableData);
      this.renderTable();
    }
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
      if (
        this.ecuColumn != null &&
        this.ecuFilters.size > 0 &&
        !this.ecuFilters.has(row[this.ecuColumn] ?? '')
      ) {
        return;
      }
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

  private findEcuEntry(value: string): EcuEntry | undefined {
    const key = normalizeEcuAddress(value);
    if (key === '') return undefined;
    return this.callbacks
      .getEcus()
      .find((entry) => normalizeEcuAddress(entry.address) === key);
  }

  private addRow(): void {
    const table = this.tableData;
    if (!table) return;
    table.rows.push(new Array<string>(table.header.length).fill(''));
    this.filters.clear();
    this.ecuFilters.clear();
    const search = this.overlay.querySelector<HTMLInputElement>('[data-inputgen-search]');
    if (search) search.value = '';
    this.renderEcuSummary();
    this.renderHead(table);
    this.renderTable();
    const rows = this.bodyEl.querySelectorAll<HTMLElement>('tr');
    const last = rows[rows.length - 1];
    const firstCell = last?.querySelector<HTMLElement>('td[data-inputgen-cell]');
    last?.scrollIntoView({ block: 'nearest' });
    firstCell?.focus();
  }

  private renderEcuSummary(): void {
    const table = this.tableData;
    this.ecuSummaryBodyEl.replaceChildren();
    if (!table || this.ecuColumn == null) {
      this.ecuSummaryBlock.classList.add('hidden');
      return;
    }
    const values = inputColumnValues(table, this.ecuColumn);
    if (values.length === 0) {
      this.ecuSummaryBlock.classList.add('hidden');
      return;
    }
    const counts = new Map<string, number>();
    for (const row of table.rows) {
      const value = row[this.ecuColumn] ?? '';
      counts.set(value, (counts.get(value) ?? 0) + 1);
    }
    this.ecuSummaryTitleEl.textContent = `Calculateurs présents dans le fichier (${values.length})`;
    const fragment = document.createDocumentFragment();
    for (const value of values) {
      const info = this.findEcuEntry(value);
      const tr = document.createElement('tr');
      tr.dataset.inputgenEcuRow = value;
      tr.tabIndex = 0;
      tr.className = 'inputgen-ecu-row';
      if (this.ecuFilters.has(value)) tr.classList.add('selected');
      tr.title = `Filtrer le tableau sur l’ECU ${value || '(vide)'}`;
      const cells = [
        value || '(vide)',
        info?.name || '—',
        info?.bus || '—',
        info?.supplier || '—',
        info?.softwareVersion || '—',
        info?.partNumber || '—',
        String(counts.get(value) ?? 0),
      ];
      cells.forEach((text, index) => {
        const td = document.createElement('td');
        td.textContent = text;
        td.title = text;
        if (index === 0) td.className = 'mono';
        tr.appendChild(td);
      });
      tr.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        if (this.ecuFilters.has(value)) this.ecuFilters.delete(value);
        else this.ecuFilters.add(value);
        this.renderEcuSummary();
        this.renderTable();
      });
      fragment.appendChild(tr);
    }
    this.ecuSummaryBodyEl.appendChild(fragment);
    this.ecuSummaryBlock.classList.remove('hidden');
  }

  private renderTable(): void {
    const table = this.tableData;
    if (!table) return;
    this.renderHead(table);
    const entries = this.filteredEntries();
    const fragment = document.createDocumentFragment();
    for (const { row, index } of entries) {
      const tr = document.createElement('tr');
      for (const column of this.visibleColumns) {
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
    this.clearBtn.disabled = this.filters.size === 0 && this.ecuFilters.size === 0;
    this.exportBtn.disabled = entries.length === 0;
  }

  private fitTextWidth(text: string): number {
    if (typeof document === 'undefined') return Math.min(360, Math.ceil(text.length * 6.9) + 40);
    const canvas = this.measureCanvas ?? (this.measureCanvas = document.createElement('canvas'));
    const context = canvas.getContext('2d');
    if (!context) return Math.min(360, Math.ceil(text.length * 6.9) + 40);
    context.font = '12px system-ui, sans-serif';
    return Math.ceil(context.measureText(text).width);
  }

  private measureCanvas: HTMLCanvasElement | null = null;

  private computeColumnWidths(table: InputTable): number[] {
    return table.header.map((label, column) => {
      let width = this.fitTextWidth(label) + 58;
      for (const row of table.rows) {
        const value = row[column] ?? '';
        if (value === '') continue;
        width = Math.max(width, this.fitTextWidth(value) + 20);
      }
      return Math.max(56, Math.min(380, width));
    });
  }

  private renderColgroup(): void {
    const fragment = document.createDocumentFragment();
    for (const column of this.visibleColumns) {
      const col = document.createElement('col');
      col.style.width = `${this.columnWidths[column] ?? 120}px`;
      fragment.appendChild(col);
    }
    this.colgroupEl.replaceChildren(fragment);
    this.applyColumnWidths();
  }

  private applyColumnWidths(): void {
    const cols = this.colgroupEl.children;
    this.visibleColumns.forEach((column, position) => {
      const col = cols[position] as HTMLElement | undefined;
      if (col) col.style.width = `${this.columnWidths[column] ?? 120}px`;
    });
    const total = this.visibleColumns.reduce(
      (sum, column) => sum + (this.columnWidths[column] ?? 120),
      0,
    );
    this.tableEl.style.width = `${total}px`;
  }

  private renderHead(table: InputTable): void {
    const tr = document.createElement('tr');
    for (const column of this.visibleColumns) {
      const label = table.header[column];
      const th = document.createElement('th');
      th.draggable = true;
      th.dataset.genCol = String(column);
      th.title = `${label} — glisser pour réordonner les colonnes`;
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
      const resize = document.createElement('span');
      resize.className = 'inputgen-col-resize';
      resize.dataset.inputgenResize = String(column);
      resize.title = 'Glisser pour redimensionner la colonne';
      th.append(inner, resize);
      tr.appendChild(th);
    }
    this.headEl.replaceChildren(tr);
    this.renderColgroup();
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
