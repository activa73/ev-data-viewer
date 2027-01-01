import {
  attachResizeHandle,
  loadColumnWidths,
  saveColumnWidths,
} from '../lib/columnSizing';
import { saveTextWithPicker } from '../lib/fileSave';
import { decimalToHex, formatNumber } from '../lib/format';
import { evaluateFormula, formatComputedValue } from '../lib/formula';
import { buildLogExportCsv, logExportFileName } from '../lib/logExport';
import { parseHexData } from '../lib/parseSeries';
import { formatClock, formatTimeLocal, formatTimestampLocal } from '../lib/time';
import type { LogData, LogRow } from '../lib/types';
import { ICONS, escapeHtml, query } from './dom';
import { ColumnContextMenu } from './columnMenu';

function formatRelative(relSec: number): string {
  return relSec < 0 ? `-${formatClock(-relSec)}` : formatClock(relSec);
}

const LOG_COLUMNS_KEY = 'ev-data-viewer.log-column-widths.v3';
const LOG_COLUMN_DEFAULTS = [
  78, 162, 120, 48, 96, 56, 140, 52, 64, 140, 140, 110, 96, 140, 110, 70, 220,
];
const LOG_SELECT_COLUMN_WIDTH = 34;
const EMPTY_FILTER = '__empty__';
const FORMULA_KEY_PREFIX = 'ev-data-viewer.formula.v1.';
const UNIT_KEY_PREFIX = 'ev-data-viewer.unit.v1.';
type LogFilterKey =
  | 'event'
  | 'ecuAddress'
  | 'ecuName'
  | 'did'
  | 'parameterName'
  | 'hex'
  | 'decimal'
  | 'computed'
  | 'unit'
  | 'nrc'
  | 'duration'
  | 'sentFrame'
  | 'receivedFrame'
  | 'message';
const LOG_FILTER_TITLES: Record<LogFilterKey, string> = {
  event: 'Événement',
  ecuAddress: 'ECU (0x)',
  ecuName: 'Nom ECU',
  did: 'DID (0x)',
  parameterName: 'Nom DID',
  hex: 'Data brute (0x)',
  decimal: 'Data brute (0d)',
  computed: 'Data calculé',
  unit: 'Unité',
  nrc: 'NRC',
  duration: 'Durée',
  sentFrame: 'Trame envoyée (0x)',
  receivedFrame: 'Trame reçue (0x)',
  message: 'Message',
};
const LOG_FILTER_KEYS = Object.keys(LOG_FILTER_TITLES) as LogFilterKey[];

export interface LogViewCallbacks {
  onToast?: (message: string, kind?: 'info' | 'success' | 'error') => void;
}

function dataDisplay(rawData: string): { hex: string; decimal: string } {
  const { decimal } = parseHexData(rawData);
  return {
    hex: decimal === '' ? '' : decimalToHex(decimal),
    decimal,
  };
}

const EVENT_LABELS: Record<string, string> = {
  connexion: 'Connexion',
  requete_uds22: 'Requête UDS 0x22',
  erreur: 'Erreur',
  lecture_continue: 'Lecture continue',
};

function isPositiveResponse(row: LogRow): boolean {
  const frame = row.receivedFrame.trim();
  return (
    row.nrc === '' &&
    frame !== '' &&
    !/^NO DATA$/i.test(frame) &&
    !/^7F/i.test(frame)
  );
}

function eventLabel(event: string): string {
  return EVENT_LABELS[event] ?? (event || '—');
}

function eventTone(event: string): string {
  if (event === 'erreur') return 'error';
  if (event === 'connexion') return 'neutral';
  return 'info';
}

export class LogView {
  private readonly container: HTMLElement;
  private readonly callbacks: LogViewCallbacks;
  private data: LogData | null = null;
  private filtered: LogRow[] = [];
  private selectedIndex: number | null = null;
  private selectionMode = false;
  private selectedForDelete = new Set<number>();
  private lastRowClickIndex: number | null = null;
  private lastRowClickTime = 0;
  private pendingDeleteIndexes: number[] | null = null;
  private readonly formulas = new Map<string, string>();
  private readonly units = new Map<string, string>();
  private readonly columnFilters: Record<LogFilterKey, Set<string>> = {
    event: new Set(),
    ecuAddress: new Set(),
    ecuName: new Set(),
    did: new Set(),
    parameterName: new Set(),
    hex: new Set(),
    decimal: new Set(),
    computed: new Set(),
    unit: new Set(),
    nrc: new Set(),
    duration: new Set(),
    sentFrame: new Set(),
    receivedFrame: new Set(),
    message: new Set(),
  };
  private readonly filterOptions: Record<LogFilterKey, Array<[string, string]>> = {
    event: [],
    ecuAddress: [],
    ecuName: [],
    did: [],
    parameterName: [],
    hex: [],
    decimal: [],
    computed: [],
    unit: [],
    nrc: [],
    duration: [],
    sentFrame: [],
    receivedFrame: [],
    message: [],
  };
  private readonly filterButtons = new Map<LogFilterKey, HTMLButtonElement>();
  private filterPopoverKey: LogFilterKey | null = null;

  private readonly statsEl: HTMLElement;
  private readonly warningsEl: HTMLElement;
  private readonly activeFiltersEl: HTMLElement;
  private readonly filterPopoverEl: HTMLElement;
  private readonly filterPopoverTitleEl: HTMLElement;
  private readonly filterPopoverSearchWrap: HTMLElement;
  private readonly filterPopoverSearchInput: HTMLInputElement;
  private readonly filterSelectAllInput: HTMLInputElement;
  private readonly filterPopoverListEl: HTMLElement;
  private readonly tbody: HTMLElement;
  private readonly detailEl: HTMLElement;
  private readonly tableEl: HTMLTableElement;
  private readonly theadEl: HTMLElement;
  private readonly headerCells: HTMLTableCellElement[];
  private readonly colElements: HTMLTableColElement[];
  private readonly selectCol: HTMLTableColElement;
  private readonly deleteSelectedBtn: HTMLButtonElement;
  private readonly cancelSelectionBtn: HTMLButtonElement;
  private readonly exportFilteredBtn: HTMLButtonElement;
  private readonly dialogEl: HTMLElement;
  private readonly dialogTitleEl: HTMLElement;
  private readonly dialogBodyEl: HTMLElement;
  private readonly dialogConfirmBtn: HTMLButtonElement;
  private readonly dialogCancelBtn: HTMLButtonElement;
  private logColumnWidths: number[] = [...LOG_COLUMN_DEFAULTS];
  private logColumnOrder: number[] = LOG_COLUMN_DEFAULTS.map((_, index) => index);
  private hiddenLogColumns = new Set<number>();
  private readonly columnMenu = new ColumnContextMenu();
  private dragLogColumn: number | null = null;
  private readonly searchInput: HTMLInputElement;
  private searchQuery = '';

  constructor(container: HTMLElement, callbacks: LogViewCallbacks = {}) {
    this.container = container;
    this.callbacks = callbacks;
    container.innerHTML = `
      <div class="stats-row" data-log-stats></div>
      <div class="warnings hidden" data-warnings></div>
      <section class="panel">
        <div class="panel-head table-head">
          <h3>Mesures</h3>
          <div class="table-head-right">
            <div class="measure-search">
              <input type="search" data-log-search placeholder="Rechercher dans les lignes…" aria-label="Rechercher dans les lignes" />
            </div>
            <button type="button" class="btn small hidden" data-log-action="cancel-selection" title="Quitter le mode sélection">Annuler</button>
            <button type="button" class="btn small danger hidden" data-log-action="delete-selected" title="Supprimer les entrées sélectionnées de l’affichage">Supprimer</button>
            <button type="button" class="btn small" data-log-action="export-filtered" disabled title="Exporter uniquement les entrées affichées après filtres">Export Mesures (filtrées)</button>
            <button type="button" class="btn small" data-log-action="export-csv" title="Exporter toutes les entrées en CSV">Export Mesures</button>
          </div>
        </div>
        <div class="active-filters hidden" data-log-active-filters></div>
        <div class="log-table-wrap">
          <table class="log-table">
            <colgroup>
              <col class="select-col" />
              ${LOG_COLUMN_DEFAULTS.map(() => '<col />').join('')}
            </colgroup>
            <thead>
              <tr>
                <th class="select-cell"><input type="checkbox" class="select-all-input" title="Tout sélectionner" aria-label="Tout sélectionner les entrées affichées" /></th>
                <th>Temps relatif</th>
                <th>Horodatage</th>
                <th><span class="table-header-label">Événement</span><button type="button" class="header-filter-btn" data-log-filter-button="event" title="Filtrer par événement" aria-label="Filtrer par événement">▾</button></th>
                <th><span class="table-header-label">ECU <span class="label-lower">(0x)</span></span><button type="button" class="header-filter-btn" data-log-filter-button="ecuAddress" title="Filtrer par ECU (0x)" aria-label="Filtrer par ECU (0x)">▾</button></th>
                <th><span class="table-header-label">Nom ECU</span><button type="button" class="header-filter-btn" data-log-filter-button="ecuName" title="Filtrer par nom ECU" aria-label="Filtrer par nom ECU">▾</button></th>
                <th><span class="table-header-label">DID <span class="label-lower">(0x)</span></span><button type="button" class="header-filter-btn" data-log-filter-button="did" title="Filtrer par DID (0x)" aria-label="Filtrer par DID (0x)">▾</button></th>
                <th><span class="table-header-label">Nom DID</span><button type="button" class="header-filter-btn" data-log-filter-button="parameterName" title="Filtrer par nom DID" aria-label="Filtrer par nom DID">▾</button></th>
                <th><span class="table-header-label">NRC</span><button type="button" class="header-filter-btn" data-log-filter-button="nrc" title="Filtrer par NRC" aria-label="Filtrer par NRC">▾</button></th>
                <th class="right"><span class="table-header-label">Durée</span><button type="button" class="header-filter-btn" data-log-filter-button="duration" title="Filtrer par durée" aria-label="Filtrer par durée">▾</button></th>
                <th><span class="table-header-label">Trame envoyée <span class="label-lower">(0x)</span></span><button type="button" class="header-filter-btn" data-log-filter-button="sentFrame" title="Filtrer par trame envoyée (0x)" aria-label="Filtrer par trame envoyée (0x)">▾</button></th>
                <th><span class="table-header-label">Trame reçue <span class="label-lower">(0x)</span></span><button type="button" class="header-filter-btn" data-log-filter-button="receivedFrame" title="Filtrer par trame reçue (0x)" aria-label="Filtrer par trame reçue (0x)">▾</button></th>
                <th><span class="table-header-label">Data brute <span class="label-lower">(0x)</span></span><button type="button" class="header-filter-btn" data-log-filter-button="hex" title="Filtrer par data brute (0x)" aria-label="Filtrer par data brute (0x)">▾</button></th>
                <th><span class="table-header-label">Data brute <span class="label-lower">(0d)</span></span><button type="button" class="header-filter-btn" data-log-filter-button="decimal" title="Filtrer par data brute (0d)" aria-label="Filtrer par data brute (0d)">▾</button></th>
                <th><span class="table-header-label">Formule</span></th>
                <th><span class="table-header-label">Data calculé</span><button type="button" class="header-filter-btn" data-log-filter-button="computed" title="Filtrer par data calculé" aria-label="Filtrer par data calculé">▾</button></th>
                <th><span class="table-header-label">Unité</span><button type="button" class="header-filter-btn" data-log-filter-button="unit" title="Filtrer par unité" aria-label="Filtrer par unité">▾</button></th>
                <th><span class="table-header-label">Message</span><button type="button" class="header-filter-btn" data-log-filter-button="message" title="Filtrer par message" aria-label="Filtrer par message">▾</button></th>
              </tr>
            </thead>
            <tbody data-log-body></tbody>
          </table>
        </div>
      </section>
      <datalist id="log-formula-presets">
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
      <div class="filter-popover hidden" data-log-filter-popover>
        <div class="filter-popover-head">
          <span class="filter-popover-title" data-log-popover-title></span>
          <button type="button" class="btn small icon-btn" data-log-popover-close title="Fermer" aria-label="Fermer">${ICONS.close}</button>
        </div>
        <div class="filter-popover-search" data-log-popover-search-wrap>
          <input type="search" data-log-popover-search placeholder="Rechercher une valeur…" />
        </div>
        <label class="filter-option filter-select-all"><input type="checkbox" data-log-filter-select-all /><span>Tout sélectionner</span></label>
        <div class="filter-popover-list" data-log-popover-list></div>
        <div class="filter-popover-foot">
          <button type="button" class="btn small" data-log-popover-clear>Effacer</button>
          <span class="filter-popover-spacer"></span>
          <button type="button" class="btn small" data-log-popover-cancel>Annuler</button>
          <button type="button" class="btn small primary" data-log-popover-ok>OK</button>
        </div>
      </div>
      <section class="panel log-detail hidden" data-detail></section>
      <div class="modal-overlay hidden" data-log-delete-dialog>
        <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="log-delete-dialog-title">
          <div class="modal-head">
            <h3 id="log-delete-dialog-title" data-log-dialog-title>Supprimer les lignes</h3>
            <button type="button" class="btn icon-btn" data-log-dialog-close title="Fermer" aria-label="Fermer">${ICONS.close}</button>
          </div>
          <div class="modal-body" data-log-dialog-body></div>
          <div class="modal-actions">
            <button type="button" class="btn" data-log-dialog-cancel>Annuler</button>
            <button type="button" class="btn danger" data-log-dialog-confirm>Supprimer</button>
          </div>
        </div>
      </div>
    `;

    this.statsEl = query(container, '[data-log-stats]');
    this.warningsEl = query(container, '[data-warnings]');
    this.activeFiltersEl = query(container, '[data-log-active-filters]');
    this.filterPopoverEl = query(container, '[data-log-filter-popover]');
    this.filterPopoverTitleEl = query(container, '[data-log-popover-title]');
    this.filterPopoverSearchWrap = query(container, '[data-log-popover-search-wrap]');
    this.filterPopoverSearchInput = query<HTMLInputElement>(container, '[data-log-popover-search]');
    this.filterSelectAllInput = query<HTMLInputElement>(container, '[data-log-filter-select-all]');
    this.filterPopoverListEl = query(container, '[data-log-popover-list]');
    this.tbody = query(container, '[data-log-body]');
    this.detailEl = query(container, '[data-detail]');
    this.searchInput = query<HTMLInputElement>(container, '[data-log-search]');
    this.tableEl = query(container, '.log-table');
    this.theadEl = query(container, '.log-table thead');
    this.headerCells = [...container.querySelectorAll<HTMLTableCellElement>('.log-table thead th')].filter(
      (cell) => !cell.classList.contains('select-cell'),
    );
    this.colElements = [
      ...container.querySelectorAll<HTMLTableColElement>('.log-table colgroup col:not(.select-col)'),
    ];
    this.selectCol = query(container, '.log-table colgroup col.select-col');
    this.deleteSelectedBtn = query(container, '[data-log-action="delete-selected"]');
    this.cancelSelectionBtn = query(container, '[data-log-action="cancel-selection"]');
    this.exportFilteredBtn = query(container, '[data-log-action="export-filtered"]');
    this.dialogEl = query(container, '[data-log-delete-dialog]');
    this.dialogTitleEl = query(container, '[data-log-dialog-title]');
    this.dialogBodyEl = query(container, '[data-log-dialog-body]');
    this.dialogConfirmBtn = query(container, '[data-log-dialog-confirm]');
    this.dialogCancelBtn = query(container, '[data-log-dialog-cancel]');
    for (const button of container.querySelectorAll<HTMLButtonElement>('[data-log-filter-button]')) {
      const key = button.dataset.logFilterButton as LogFilterKey | undefined;
      if (key && key in this.columnFilters) this.filterButtons.set(key, button);
    }

    this.initColumnResizing();
    this.initColumnManagement();
    this.updateSelectionUi();
    this.theadEl.addEventListener('click', (event) => {
      const button = (event.target as HTMLElement).closest<HTMLButtonElement>(
        '[data-log-filter-button]',
      );
      if (!button || button.disabled) return;
      const key = button.dataset.logFilterButton as LogFilterKey | undefined;
      if (!key) return;
      if (this.filterPopoverKey === key) this.closeFilterPopover();
      else this.openFilterPopover(key, button);
    });
    this.searchInput.addEventListener('input', () => {
      this.searchQuery = this.searchInput.value.trim().toLowerCase();
      this.updateFilters();
    });
    this.activeFiltersEl.addEventListener('click', (event) => {
      const button = (event.target as HTMLElement).closest<HTMLElement>('[data-clear-log-filter]');
      const key = button?.dataset.clearLogFilter as LogFilterKey | undefined;
      if (!key || !(key in this.columnFilters)) return;
      this.columnFilters[key].clear();
      if (this.filterPopoverKey === key) this.closeFilterPopover();
      this.refreshFilterButton(key);
      this.updateFilters();
    });
    this.filterPopoverEl.addEventListener('click', (event) => {
      const target = event.target as HTMLElement;
      if (target.closest('[data-log-popover-close], [data-log-popover-cancel]')) {
        this.closeFilterPopover();
        return;
      }
      if (target.closest('[data-log-popover-clear]')) {
        const key = this.filterPopoverKey;
        if (!key) return;
        this.columnFilters[key].clear();
        this.refreshFilterButton(key);
        this.updateFilters();
        this.closeFilterPopover();
        return;
      }
      if (target.closest('[data-log-popover-ok]')) this.applyFilterPopover();
    });
    this.filterPopoverEl.addEventListener('change', (event) => {
      const target = event.target as HTMLInputElement;
      if (target.matches('[data-log-filter-option], [data-log-filter-select-all]')) {
        if (target.matches('[data-log-filter-select-all]')) {
          for (const input of this.visibleFilterOptionInputs()) input.checked = target.checked;
        }
        this.updateSelectAllState();
      }
    });
    this.filterPopoverSearchInput.addEventListener('input', () => {
      const needle = this.filterPopoverSearchInput.value.trim().toLowerCase();
      for (const option of this.filterPopoverListEl.querySelectorAll<HTMLElement>('.filter-option')) {
        option.classList.toggle('hidden', !(option.dataset.search ?? '').includes(needle));
      }
      this.updateSelectAllState();
    });
    document.addEventListener('pointerdown', this.onDocumentPointerDown);
    this.container.addEventListener('click', (event) => {
      const action = (event.target as HTMLElement).closest<HTMLElement>('[data-log-action]');
      if (!action) return;
      if (action.dataset.logAction === 'delete-selected') {
        this.openDeleteDialog();
      } else if (action.dataset.logAction === 'cancel-selection') {
        this.exitSelectionMode();
      } else if (action.dataset.logAction === 'export-csv') {
        void this.exportCsv();
      } else if (action.dataset.logAction === 'export-filtered') {
        void this.exportCsvFiltered();
      }
    });
    this.theadEl.addEventListener('change', (event) => {
      const target = event.target as HTMLInputElement;
      if (!target.classList.contains('select-all-input')) return;
      for (const row of this.filtered) {
        if (target.checked) this.selectedForDelete.add(row.index);
        else this.selectedForDelete.delete(row.index);
      }
      this.renderTable();
      this.updateSelectionUi();
    });
    this.tbody.addEventListener('change', (event) => {
      const target = event.target as HTMLInputElement;
      if (!target.classList.contains('row-select-input')) return;
      const index = Number(target.dataset.rowIndex);
      if (Number.isFinite(index)) {
        if (target.checked) this.selectedForDelete.add(index);
        else this.selectedForDelete.delete(index);
      }
      this.updateSelectionUi();
    });
    this.tbody.addEventListener('input', (event) => {
      const target = event.target as HTMLElement;
      if (target.matches('.formula-input')) this.handleFormulaInput(target as HTMLInputElement);
      else if (target.matches('.unit-input')) this.handleUnitInput(target as HTMLInputElement);
    });
    this.tbody.addEventListener('click', (event) => {
      const target = event.target as HTMLElement;
      if (target.closest('.select-cell, .row-select-input')) return;
      const tr = target.closest<HTMLElement>('tr[data-row-index]');
      if (!tr) return;
      const index = Number(tr.dataset.rowIndex);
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
      this.selectedIndex = this.selectedIndex === index ? null : index;
      this.renderTable();
      this.renderDetail();
    });
    this.dialogEl.addEventListener('click', (event) => {
      const target = event.target as HTMLElement;
      if (
        target === this.dialogEl ||
        target.closest('[data-log-dialog-cancel], [data-log-dialog-close]')
      ) {
        this.closeDeleteDialog();
        this.exitSelectionMode();
        return;
      }
      if (target.closest('[data-log-dialog-confirm]')) this.confirmDeleteRows();
    });
    window.addEventListener('keydown', this.onKeyDown);
  }

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape') return;
    if (this.pendingDeleteIndexes != null) {
      event.preventDefault();
      this.closeDeleteDialog();
      this.exitSelectionMode();
      return;
    }
    if (this.filterPopoverKey != null) {
      event.preventDefault();
      this.closeFilterPopover();
      return;
    }
    if (this.selectionMode) {
      event.preventDefault();
      this.exitSelectionMode();
    }
  };

  private readonly onDocumentPointerDown = (event: PointerEvent): void => {
    if (this.filterPopoverKey == null) return;
    const target = event.target as HTMLElement | null;
    if (!target) return;
    if (target.closest('[data-log-filter-popover], [data-log-filter-button]')) return;
    this.closeFilterPopover();
  };

  private initColumnManagement(): void {
    this.headerCells.forEach((cell, index) => {
      cell.dataset.logColIndex = String(index);
      cell.draggable = true;
      cell.classList.add('draggable-col');
      cell.title = 'Glisser pour déplacer · clic droit pour masquer';
    });
    this.theadEl.addEventListener('contextmenu', (event) => {
      const cell = (event.target as HTMLElement).closest<HTMLElement>('th[data-log-col-index]');
      if (!cell) return;
      event.preventDefault();
      const index = Number(cell.dataset.logColIndex);
      if (!Number.isInteger(index)) return;
      this.columnMenu.open(event.clientX, event.clientY, {
        canHide: this.visibleLogColumnCount() > 1,
        hasHidden: this.hiddenLogColumns.size > 0,
        onHide: () => {
          this.hiddenLogColumns.add(index);
          this.applyLogColumnManagement();
        },
        onShowAll: () => {
          this.hiddenLogColumns.clear();
          this.applyLogColumnManagement();
        },
      });
    });
    this.theadEl.addEventListener('dragstart', (event) => {
      if (
        (event.target as HTMLElement).closest('.header-filter-btn, .col-resize-handle')
      ) {
        event.preventDefault();
        return;
      }
      const cell = (event.target as HTMLElement).closest<HTMLElement>('th[data-log-col-index]');
      if (!cell) return;
      const index = Number(cell.dataset.logColIndex);
      if (!Number.isInteger(index)) return;
      this.dragLogColumn = index;
      cell.classList.add('dragging');
      event.dataTransfer?.setData('text/plain', String(index));
      if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
    });
    this.theadEl.addEventListener('dragend', (event) => {
      (event.target as HTMLElement)
        .closest<HTMLElement>('th[data-log-col-index]')
        ?.classList.remove('dragging');
      this.theadEl
        .querySelectorAll('.drag-over')
        .forEach((el) => el.classList.remove('drag-over'));
      this.dragLogColumn = null;
    });
    this.theadEl.addEventListener('dragover', (event) => {
      const cell = (event.target as HTMLElement).closest<HTMLElement>('th[data-log-col-index]');
      if (!cell || this.dragLogColumn == null) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
      this.theadEl
        .querySelectorAll('.drag-over')
        .forEach((el) => el.classList.remove('drag-over'));
      cell.classList.add('drag-over');
    });
    this.theadEl.addEventListener('drop', (event) => {
      const cell = (event.target as HTMLElement).closest<HTMLElement>('th[data-log-col-index]');
      const dragged = this.dragLogColumn;
      this.dragLogColumn = null;
      if (!cell || dragged == null) return;
      event.preventDefault();
      const target = Number(cell.dataset.logColIndex);
      if (!Number.isInteger(target) || target === dragged) return;
      const from = this.logColumnOrder.indexOf(dragged);
      const to = this.logColumnOrder.indexOf(target);
      if (from < 0 || to < 0) return;
      this.logColumnOrder.splice(from, 1);
      this.logColumnOrder.splice(to, 0, dragged);
      this.applyLogColumnManagement();
    });
  }

  private visibleLogColumnCount(): number {
    return this.logColumnOrder.length - this.hiddenLogColumns.size;
  }

  private applyLogColumnManagement(): void {
    const colgroup = this.selectCol.parentElement;
    const selectHeader = this.theadEl.querySelector<HTMLTableCellElement>('th.select-cell');
    const headerRow = this.headerCells[0]?.parentElement;
    if (colgroup) {
      colgroup.replaceChildren(
        this.selectCol,
        ...this.logColumnOrder.map((index) => this.colElements[index]),
      );
    }
    if (headerRow) {
      const children: HTMLElement[] = [];
      if (selectHeader) children.push(selectHeader);
      for (const index of this.logColumnOrder) children.push(this.headerCells[index]);
      headerRow.replaceChildren(...children);
    }
    this.headerCells.forEach((cell, index) => {
      cell.classList.toggle('column-hidden', this.hiddenLogColumns.has(index));
    });
    this.colElements.forEach((col, index) => {
      col.classList.toggle('column-hidden', this.hiddenLogColumns.has(index));
      if (this.hiddenLogColumns.has(index)) col.style.width = '0px';
    });
    this.applyColumnWidths();
    this.applyLogHiddenToRows();
  }

  private applyLogHiddenToRows(): void {
    for (const row of this.tbody.querySelectorAll<HTMLTableRowElement>('tr[data-row-index]')) {
      this.logColumnOrder.forEach((column, position) => {
        row.children[position + 1]?.classList.toggle(
          'column-hidden',
          this.hiddenLogColumns.has(column),
        );
      });
    }
  }

  private initColumnResizing(): void {
    this.logColumnWidths = loadColumnWidths(LOG_COLUMNS_KEY, LOG_COLUMN_DEFAULTS);
    this.headerCells.forEach((cell, index) => {
      const handle = document.createElement('span');
      handle.className = 'col-resize-handle';
      handle.title = 'Glisser pour ajuster · double-clic pour réinitialiser';
      attachResizeHandle(handle, {
        onStart: () => this.logColumnWidths[index] ?? LOG_COLUMN_DEFAULTS[index],
        onMove: (width) => {
          this.logColumnWidths[index] = width;
          this.applyColumnWidths();
        },
        onEnd: () => saveColumnWidths(LOG_COLUMNS_KEY, this.logColumnWidths),
        onReset: () => {
          this.logColumnWidths[index] = LOG_COLUMN_DEFAULTS[index];
          this.applyColumnWidths();
          saveColumnWidths(LOG_COLUMNS_KEY, this.logColumnWidths);
        },
      });
      cell.appendChild(handle);
    });
    this.applyColumnWidths();
  }

  private applyColumnWidths(): void {
    this.colElements.forEach((col, index) => {
      const hidden = this.hiddenLogColumns.has(index);
      const width = hidden ? 0 : (this.logColumnWidths[index] ?? LOG_COLUMN_DEFAULTS[index]);
      col.style.width = `${width}px`;
    });
    const selectWidth = this.selectionMode ? LOG_SELECT_COLUMN_WIDTH : 0;
    this.selectCol.style.width = `${selectWidth}px`;
    this.tableEl.classList.toggle('selection-mode', this.selectionMode);
    const visibleTotal = this.logColumnOrder.reduce((sum, index) => {
      if (this.hiddenLogColumns.has(index)) return sum;
      return sum + (this.logColumnWidths[index] ?? LOG_COLUMN_DEFAULTS[index]);
    }, 0);
    const total = visibleTotal + selectWidth;
    this.tableEl.style.width = `${total}px`;
    this.tableEl.style.minWidth = `${total}px`;
  }

  setData(data: LogData): void {
    this.data = data;
    this.selectedIndex = null;
    this.selectionMode = false;
    this.selectedForDelete.clear();
    this.pendingDeleteIndexes = null;
    this.closeFilterPopover();
    this.columnMenu.close();
    this.searchInput.value = '';
    this.searchQuery = '';
    this.logColumnOrder = LOG_COLUMN_DEFAULTS.map((_, index) => index);
    this.hiddenLogColumns.clear();
    this.applyLogColumnManagement();
    for (const key of LOG_FILTER_KEYS) this.columnFilters[key].clear();
    this.loadStoredFormulas();
    if (data.embeddedFormulas) {
      for (const [key, value] of Object.entries(data.embeddedFormulas)) {
        if (value.trim() === '') continue;
        this.formulas.set(key, value);
        this.persistFormula(key, value);
      }
    }
    if (data.embeddedUnits) {
      for (const [key, value] of Object.entries(data.embeddedUnits)) {
        if (value.trim() === '') continue;
        this.units.set(key, value);
        this.persistUnit(key, value);
      }
    }
    this.applyColumnWidths();
    this.updateSelectionUi();
    this.buildFilterOptions();
    this.renderSummary();
    this.renderWarnings(data.warnings);
    this.updateFilters();
    this.renderDetail();
  }

  private rowFormulaKey(row: LogRow): string {
    return row.ecuAddress && row.did ? `${row.ecuAddress}-${row.did}` : '';
  }

  private computeRowFormula(row: LogRow): { text: string; error: boolean; title: string } {
    const key = this.rowFormulaKey(row);
    const formula = key ? (this.formulas.get(key) ?? '') : '';
    if (formula.trim() === '') return { text: '', error: false, title: '' };
    const parsed = parseHexData(row.data);
    const result = evaluateFormula(formula, {
      raw: parsed.value,
      hex: parsed.value,
      dataHex: row.data,
    });
    if (!result.ok) return { text: 'Erreur', error: true, title: result.error };
    if (result.value == null) {
      return { text: '—', error: false, title: 'Valeur brute absente pour cette ligne' };
    }
    return { text: formatComputedValue(result.value), error: false, title: '' };
  }

  private loadStoredFormulas(): void {
    this.formulas.clear();
    this.units.clear();
    const data = this.data;
    if (!data) return;
    const keys = new Set(
      data.rows.map((row) => this.rowFormulaKey(row)).filter((key) => key !== ''),
    );
    for (const key of keys) {
      try {
        const formula = localStorage.getItem(FORMULA_KEY_PREFIX + key);
        if (formula && formula.trim() !== '') this.formulas.set(key, formula);
        const unit = localStorage.getItem(UNIT_KEY_PREFIX + key);
        if (unit && unit.trim() !== '') this.units.set(key, unit);
      } catch {
        // stockage indisponible
      }
    }
  }

  private persistFormula(key: string, value: string): void {
    if (!key) return;
    try {
      if (value === '') localStorage.removeItem(FORMULA_KEY_PREFIX + key);
      else localStorage.setItem(FORMULA_KEY_PREFIX + key, value);
    } catch {
      // stockage indisponible
    }
  }

  private persistUnit(key: string, value: string): void {
    if (!key) return;
    try {
      if (value === '') localStorage.removeItem(UNIT_KEY_PREFIX + key);
      else localStorage.setItem(UNIT_KEY_PREFIX + key, value);
    } catch {
      // stockage indisponible
    }
  }

  reloadFormulaLibrary(): void {
    if (!this.data) return;
    this.loadStoredFormulas();
    this.buildFilterOptions();
    this.updateFilters();
  }

  private refreshComputedFilterOptions(): void {
    const data = this.data;
    if (!data) return;
    const map = new Map<string, string>();
    for (const row of data.rows) {
      const text = this.computeRowFormula(row).text;
      const value = text === '' ? EMPTY_FILTER : text;
      if (!map.has(value)) map.set(value, text === '' ? '—' : text);
    }
    const entries = [...map.entries()].sort((a, b) => {
      if (a[0] === EMPTY_FILTER) return 1;
      if (b[0] === EMPTY_FILTER) return -1;
      const na = Number(a[0].replace(',', '.'));
      const nb = Number(b[0].replace(',', '.'));
      if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
      return a[1].localeCompare(b[1], 'fr', { numeric: true });
    });
    const previous = this.columnFilters.computed;
    const allowed = new Set(entries.map(([value]) => value));
    for (const value of [...previous]) if (!allowed.has(value)) previous.delete(value);
    this.filterOptions.computed = entries;
    const button = this.filterButtons.get('computed');
    if (button) button.disabled = entries.length === 0;
    if (this.filterPopoverKey === 'computed') this.closeFilterPopover();
    this.refreshFilterButton('computed');
  }

  private handleFormulaInput(input: HTMLInputElement): void {
    const data = this.data;
    const key = input.dataset.formulaKey ?? '';
    if (!data || !key) return;
    const formula = input.value;
    if (formula.trim() === '') this.formulas.delete(key);
    else this.formulas.set(key, formula);
    this.persistFormula(key, formula);
    const rows = this.tbody.querySelectorAll<HTMLElement>('tr[data-formula-key]');
    for (const tr of rows) {
      if (tr.dataset.formulaKey !== key) continue;
      const rowIndex = Number(tr.dataset.rowIndex);
      const row = data.rows[rowIndex];
      if (!row) continue;
      const other = tr.querySelector<HTMLInputElement>('.formula-input');
      if (other && other !== input) other.value = formula;
      const computed = this.computeRowFormula(row);
      if (other) other.classList.toggle('invalid', computed.error);
      const cell = tr.querySelector<HTMLElement>('.computed-cell');
      if (cell) {
        cell.textContent = computed.text;
        cell.classList.toggle('error', computed.error);
        cell.title = computed.title;
      }
    }
    this.refreshComputedFilterOptions();
    if (this.columnFilters.computed.size > 0) this.updateFilters();
  }

  private handleUnitInput(input: HTMLInputElement): void {
    const key = input.dataset.unitKey ?? '';
    if (!key) return;
    const value = input.value;
    if (value.trim() === '') this.units.delete(key);
    else this.units.set(key, value);
    this.persistUnit(key, value);
    for (const tr of this.tbody.querySelectorAll<HTMLElement>('tr[data-formula-key]')) {
      if (tr.dataset.formulaKey !== key) continue;
      const other = tr.querySelector<HTMLInputElement>('.unit-input');
      if (other && other !== input) other.value = value;
    }
    this.refreshUnitFilterOptions();
    if (this.columnFilters.unit.size > 0) this.updateFilters();
  }

  private refreshUnitFilterOptions(): void {
    const data = this.data;
    if (!data) return;
    const map = new Map<string, string>();
    for (const row of data.rows) {
      const value = this.filterValue('unit', row);
      if (!map.has(value)) map.set(value, this.filterLabel('unit', row));
    }
    const entries = [...map.entries()].sort((a, b) => {
      if (a[0] === EMPTY_FILTER) return 1;
      if (b[0] === EMPTY_FILTER) return -1;
      return a[1].localeCompare(b[1], 'fr', { numeric: true, sensitivity: 'base' });
    });
    const previous = this.columnFilters.unit;
    const allowed = new Set(entries.map(([value]) => value));
    for (const value of [...previous]) if (!allowed.has(value)) previous.delete(value);
    this.filterOptions.unit = entries;
    const button = this.filterButtons.get('unit');
    if (button) button.disabled = entries.length === 0;
    if (this.filterPopoverKey === 'unit') this.closeFilterPopover();
    this.refreshFilterButton('unit');
  }

  private filterValue(key: LogFilterKey, row: LogRow): string {
    switch (key) {
      case 'event':
        return row.event || EMPTY_FILTER;
      case 'ecuAddress':
        return row.ecuAddress || EMPTY_FILTER;
      case 'ecuName':
        return row.ecuName || EMPTY_FILTER;
      case 'did':
        return row.did || EMPTY_FILTER;
      case 'parameterName':
        return row.parameterName || EMPTY_FILTER;
      case 'hex':
        return dataDisplay(row.data).hex || EMPTY_FILTER;
      case 'decimal':
        return dataDisplay(row.data).decimal || EMPTY_FILTER;
      case 'computed': {
        const text = this.computeRowFormula(row).text;
        return text === '' ? EMPTY_FILTER : text;
      }
      case 'unit': {
        const key = this.rowFormulaKey(row);
        const unit = key ? (this.units.get(key) ?? '').trim() : '';
        return unit === '' ? EMPTY_FILTER : unit;
      }
      case 'nrc':
        return row.nrc || EMPTY_FILTER;
      case 'duration':
        return row.durationMs != null ? String(row.durationMs) : EMPTY_FILTER;
      case 'sentFrame':
        return row.sentFrame || EMPTY_FILTER;
      case 'receivedFrame':
        return row.receivedFrame || EMPTY_FILTER;
      case 'message':
        return row.message || EMPTY_FILTER;
    }
  }

  private filterLabel(key: LogFilterKey, row: LogRow): string {
    switch (key) {
      case 'event':
        return eventLabel(row.event);
      case 'ecuAddress':
        return row.ecuAddress || '—';
      case 'ecuName':
        return row.ecuName || '—';
      case 'did':
        return row.did || '—';
      case 'parameterName':
        return row.parameterName || '—';
      case 'hex':
        return dataDisplay(row.data).hex || '—';
      case 'decimal':
        return dataDisplay(row.data).decimal || '—';
      case 'computed': {
        const text = this.computeRowFormula(row).text;
        return text === '' ? '—' : text;
      }
      case 'unit': {
        const key = this.rowFormulaKey(row);
        const unit = key ? (this.units.get(key) ?? '').trim() : '';
        return unit === '' ? '—' : unit;
      }
      case 'nrc':
        return row.nrc || '—';
      case 'duration':
        return row.durationMs != null ? `${formatNumber(row.durationMs)} ms` : '—';
      case 'sentFrame':
        return row.sentFrame || '—';
      case 'receivedFrame':
        return row.receivedFrame || '—';
      case 'message':
        return row.message || '—';
    }
  }

  private buildFilterOptions(): void {
    const data = this.data;
    if (!data) return;
    for (const key of LOG_FILTER_KEYS) {
      const map = new Map<string, string>();
      for (const row of data.rows) {
        const value = this.filterValue(key, row);
        if (!map.has(value)) map.set(value, this.filterLabel(key, row));
      }
      const entries = [...map.entries()].sort((a, b) => {
        if (a[0] === EMPTY_FILTER) return 1;
        if (b[0] === EMPTY_FILTER) return -1;
        if (key === 'duration') {
          const na = Number(a[0]);
          const nb = Number(b[0]);
          if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
        }
        return a[1].localeCompare(b[1], 'fr', { numeric: true });
      });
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
  }

  private refreshFilterButton(key: LogFilterKey): void {
    const button = this.filterButtons.get(key);
    if (!button) return;
    const entries = this.filterOptions[key];
    const selected = this.columnFilters[key];
    const labelByValue = new Map(entries);
    const selectedLabels = [...selected].map((value) => labelByValue.get(value) ?? value);
    button.classList.toggle('active', selectedLabels.length > 0);
    button.parentElement?.classList.toggle('filtered', selectedLabels.length > 0);
    button.title =
      `${LOG_FILTER_TITLES[key]} : ` +
      (selectedLabels.length === 0 ? 'toutes les valeurs' : selectedLabels.join(', '));
    button.setAttribute(
      'aria-label',
      `${LOG_FILTER_TITLES[key]} — ${selectedLabels.length === 0 ? 'toutes les valeurs' : selectedLabels.join(', ')}`,
    );
  }

  private visibleFilterOptionInputs(): HTMLInputElement[] {
    return Array.from(
      this.filterPopoverListEl.querySelectorAll<HTMLElement>('.filter-option'),
    )
      .filter((option) => !option.classList.contains('hidden'))
      .map((option) => option.querySelector<HTMLInputElement>('[data-log-filter-option]'))
      .filter((input): input is HTMLInputElement => input != null);
  }

  private updateSelectAllState(): void {
    const visible = this.visibleFilterOptionInputs();
    const checked = visible.filter((input) => input.checked).length;
    this.filterSelectAllInput.checked = visible.length > 0 && checked === visible.length;
    this.filterSelectAllInput.indeterminate = checked > 0 && checked < visible.length;
  }

  private openFilterPopover(key: LogFilterKey, anchor: HTMLElement): void {
    const entries = this.filterOptions[key];
    if (!entries || entries.length === 0) return;
    if (this.filterPopoverKey != null) this.closeFilterPopover();
    this.filterPopoverKey = key;
    this.filterPopoverTitleEl.textContent = `${LOG_FILTER_TITLES[key]} (${entries.length})`;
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
      input.dataset.logFilterOption = '';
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
        this.filterPopoverListEl.querySelectorAll<HTMLInputElement>('[data-log-filter-option]:checked'),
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

  private renderSummary(): void {
    const data = this.data;
    if (!data) return;
    const rows = data.rows;
    const requests = rows.filter((row) => row.event === 'requete_uds22');
    const positives = requests.filter((row) => isPositiveResponse(row)).length;
    const anomalies = requests.filter((row) => !isPositiveResponse(row));
    const durations = rows
      .map((row) => row.durationMs)
      .filter((value): value is number => value != null);
    const average =
      durations.length > 0 ? durations.reduce((sum, value) => sum + value, 0) / durations.length : null;
    const minDuration = durations.length > 0 ? Math.min(...durations) : null;
    const maxDuration = durations.length > 0 ? Math.max(...durations) : null;
    const periodMs = rows[rows.length - 1].timestampMs - rows[0].timestampMs;
    const positiveRate = requests.length > 0 ? Math.round((positives / requests.length) * 100) : 0;
    const anomalyParts =
      anomalies.length > 0 ? [`${anomalies.length} sans réponse positive`] : [];

    const card = (label: string, value: string, sub: string): string =>
      `<div class="stat-card"><span class="stat-label">${escapeHtml(label)}</span>` +
      `<span class="stat-value">${escapeHtml(value)}</span>` +
      `<span class="stat-sub">${escapeHtml(sub)}</span></div>`;

    this.statsEl.innerHTML = [
      card(
        'Entrées',
        String(rows.length),
        data.ignoredRows > 0 ? `${data.ignoredRows} ligne(s) ignorée(s)` : 'lignes valides',
      ),
      card(
        'Requêtes UDS 0x22',
        String(requests.length),
        rows.length > 0 ? `${Math.round((requests.length / rows.length) * 100)} % des entrées` : '—',
      ),
      card(
        'Réponses positives',
        String(positives),
        requests.length > 0 ? `${positiveRate} % des requêtes` : '—',
      ),
      card(
        'Anomalies',
        String(anomalies.length),
        anomalyParts.length > 0 ? anomalyParts.join(' · ') : 'aucune',
      ),
      card(
        'Durée moyenne',
        average != null ? `${formatNumber(Math.round(average))} ms` : '—',
        minDuration != null && maxDuration != null
          ? `min ${formatNumber(minDuration)} ms · max ${formatNumber(maxDuration)} ms`
          : 'aucune durée renseignée',
      ),
      card(
        'Période',
        formatClock(Math.max(0, periodMs) / 1000),
        `${formatTimeLocal(rows[0].timestampMs)} → ${formatTimeLocal(rows[rows.length - 1].timestampMs)}`,
      ),
    ].join('');
  }

  private renderWarnings(warnings: string[]): void {
    if (warnings.length === 0) {
      this.warningsEl.classList.add('hidden');
      this.warningsEl.replaceChildren();
      return;
    }
    this.warningsEl.classList.remove('hidden');
    this.warningsEl.innerHTML = warnings
      .map((warning) => `<div>${escapeHtml(warning)}</div>`)
      .join('');
  }

  private rowMatchesSearch(row: LogRow, needle: string): boolean {
    const data = this.data;
    if (!data || needle === '') return true;
    const startMs = data.rows[0]?.timestampMs ?? 0;
    const dataValue = dataDisplay(row.data);
    const formulaKey = this.rowFormulaKey(row);
    const formula = formulaKey ? (this.formulas.get(formulaKey) ?? '') : '';
    const computed = formulaKey ? this.computeRowFormula(row).text : '';
    const unit = formulaKey ? (this.units.get(formulaKey) ?? '') : '';
    const rel = (row.timestampMs - startMs) / 1000;
    const haystack = [
      formatRelative(rel),
      formatTimestampLocal(row.timestampMs),
      eventLabel(row.event),
      row.ecuAddress,
      row.ecuName,
      row.did,
      row.parameterName,
      row.nrc,
      row.durationMs != null ? `${row.durationMs} ms` : '',
      row.sentFrame,
      row.receivedFrame,
      dataValue.hex,
      dataValue.decimal,
      formula,
      computed,
      unit,
      row.message,
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(needle);
  }

  private hasActiveLogFilters(): boolean {
    return (
      this.searchQuery !== '' ||
      LOG_FILTER_KEYS.some((key) => this.columnFilters[key].size > 0)
    );
  }

  private updateFilters(): void {
    const data = this.data;
    if (!data) return;
    const filters = this.columnFilters;
    const search = this.searchQuery;
    this.filtered = data.rows.filter((row) => {
      for (const key of LOG_FILTER_KEYS) {
        const selected = filters[key];
        if (selected.size > 0 && !selected.has(this.filterValue(key, row))) return false;
      }
      if (search !== '' && !this.rowMatchesSearch(row, search)) return false;
      return true;
    });
    if (
      this.selectedIndex != null &&
      !this.filtered.some((row) => row.index === this.selectedIndex)
    ) {
      this.selectedIndex = null;
    }
    const hasActiveFilters = this.hasActiveLogFilters();
    this.exportFilteredBtn.disabled = !hasActiveFilters || this.filtered.length === 0;
    this.exportFilteredBtn.title = hasActiveFilters
      ? `Exporter les ${this.filtered.length} entrée(s) affichée(s) après filtres`
      : 'Aucun filtre actif';
    this.renderActiveFilters();
    this.renderTable();
    this.renderDetail();
    this.updateSelectionUi();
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
      this.callbacks.onToast?.(
        result.direct
          ? `${label} enregistré : ${result.name} (${count} entrée(s)).`
          : `${label} : ${result.name} (${count} entrée(s)).`,
        'success',
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : "Échec de l'enregistrement.";
      this.callbacks.onToast?.(`${label} : ${message}`, 'error');
    }
  }

  async exportCsv(): Promise<void> {
    const data = this.data;
    if (!data) return;
    const content = buildLogExportCsv(data.rows, {
      formulas: this.formulas,
      units: this.units,
    });
    await this.saveCsvExport(
      content,
      logExportFileName(data.fileName),
      data.rows.length,
      'Export Mesures',
    );
  }

  async exportCsvFiltered(): Promise<void> {
    const data = this.data;
    if (!data) return;
    const hasActiveFilters = this.hasActiveLogFilters();
    if (!hasActiveFilters) return;
    const content = buildLogExportCsv(this.filtered, {
      formulas: this.formulas,
      units: this.units,
    });
    await this.saveCsvExport(
      content,
      logExportFileName(data.fileName, true),
      this.filtered.length,
      'Export Mesures (filtrées)',
    );
  }

  private renderActiveFilters(): void {
    const chips: HTMLElement[] = [];
    for (const key of LOG_FILTER_KEYS) {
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
      text.textContent = `${LOG_FILTER_TITLES[key]} : ${display}`;
      text.title = `${LOG_FILTER_TITLES[key]} : ${labels.join(', ')}`;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'active-filter-remove';
      remove.textContent = '×';
      remove.title = 'Retirer ce filtre';
      remove.dataset.clearLogFilter = key;
      remove.setAttribute('aria-label', `Retirer le filtre ${LOG_FILTER_TITLES[key]}`);
      chip.append(text, remove);
      chips.push(chip);
    }
    if (chips.length === 0) {
      this.activeFiltersEl.classList.add('hidden');
      this.activeFiltersEl.replaceChildren();
      return;
    }
    this.activeFiltersEl.classList.remove('hidden');
    this.activeFiltersEl.replaceChildren(...chips);
  }

  private renderTable(): void {
    if (this.filtered.length === 0) {
      this.tbody.innerHTML =
        '<tr><td colspan="18" class="empty-cell">Aucune entrée ne correspond aux filtres.</td></tr>';
      return;
    }
    const startMs = this.data?.rows[0]?.timestampMs ?? 0;
    this.tbody.innerHTML = this.filtered
      .map((row) => {
        const selected = row.index === this.selectedIndex ? ' class="selected"' : '';
        const rel = (row.timestampMs - startMs) / 1000;
        const data = dataDisplay(row.data);
        const checked = this.selectedForDelete.has(row.index) ? ' checked' : '';
        const formulaKey = this.rowFormulaKey(row);
        const formula = formulaKey ? (this.formulas.get(formulaKey) ?? '') : '';
        const unit = formulaKey ? (this.units.get(formulaKey) ?? '') : '';
        const computed = this.computeRowFormula(row);
        const disabled = formulaKey ? '' : ' disabled';
        const cells = [
          `<td class="mono nowrap">${escapeHtml(formatRelative(rel))}</td>`,
          `<td class="mono nowrap">${escapeHtml(formatTimestampLocal(row.timestampMs))}</td>`,
          `<td><span class="badge ${eventTone(row.event)}">${escapeHtml(eventLabel(row.event))}</span></td>`,
          `<td class="mono">${escapeHtml(row.ecuAddress || '—')}</td>`,
          `<td>${escapeHtml(row.ecuName || '—')}</td>`,
          `<td class="mono">${escapeHtml(row.did || '—')}</td>`,
          `<td>${escapeHtml(row.parameterName || '—')}</td>`,
          `<td class="mono">${escapeHtml(row.nrc || '—')}</td>`,
          `<td class="mono right nowrap">${row.durationMs != null ? `${escapeHtml(formatNumber(row.durationMs))} ms` : '—'}</td>`,
          `<td class="mono">${escapeHtml(row.sentFrame || '—')}</td>`,
          `<td class="mono">${escapeHtml(row.receivedFrame || '—')}</td>`,
          `<td class="mono">${escapeHtml(data.hex || '—')}</td>`,
          `<td class="mono right">${escapeHtml(data.decimal || '—')}</td>`,
          `<td class="formula-cell"><input type="text" class="formula-input${computed.error ? ' invalid' : ''}" value="${escapeHtml(formula)}" placeholder="ex. raw * 0.01" list="log-formula-presets" data-formula-key="${escapeHtml(formulaKey)}" data-row-index="${row.index}" title="${computed.error ? escapeHtml(computed.title) : ''}" aria-label="Formule pour ce couple ECU/DID" spellcheck="false" autocomplete="off"${disabled} /></td>`,
          `<td class="computed-cell${computed.error ? ' error' : ''}"${computed.title ? ` title="${escapeHtml(computed.title)}"` : ''}>${escapeHtml(computed.text)}</td>`,
          `<td class="unit-cell"><input type="text" class="unit-input" value="${escapeHtml(unit)}" placeholder="ex. %" data-unit-key="${escapeHtml(formulaKey)}" data-row-index="${row.index}" title="Unité associée à ce couple ECU/DID" spellcheck="false" autocomplete="off"${disabled} /></td>`,
          `<td>${escapeHtml(row.message || '')}</td>`,
        ];
        return (
          `<tr data-row-index="${row.index}" data-formula-key="${escapeHtml(formulaKey)}"${selected}>` +
          `<td class="select-cell"><input type="checkbox" class="row-select-input" data-row-index="${row.index}"${checked} aria-label="Sélectionner l'entrée ${row.index + 1}" /></td>` +
          this.logColumnOrder.map((column) => cells[column]).join('') +
          `</tr>`
        );
      })
      .join('');
    this.applyLogHiddenToRows();
  }

  private enterSelectionForRow(index: number): void {
    this.selectionMode = true;
    this.selectedForDelete.add(index);
    this.applyColumnWidths();
    this.renderTable();
    this.updateSelectionUi();
  }

  private exitSelectionMode(): void {
    this.selectionMode = false;
    this.selectedForDelete.clear();
    this.applyColumnWidths();
    this.renderTable();
    this.updateSelectionUi();
  }

  private updateSelectionUi(): void {
    const count = this.selectedForDelete.size;
    this.deleteSelectedBtn.classList.toggle('hidden', count === 0);
    this.deleteSelectedBtn.textContent = count > 0 ? `Supprimer (${count})` : 'Supprimer';
    this.cancelSelectionBtn.classList.toggle('hidden', !this.selectionMode);
    const selectAll = this.theadEl.querySelector<HTMLInputElement>('.select-all-input');
    if (selectAll) {
      const visible = this.filtered;
      const selectedVisible = visible.filter((row) => this.selectedForDelete.has(row.index)).length;
      selectAll.checked = visible.length > 0 && selectedVisible === visible.length;
      selectAll.indeterminate = selectedVisible > 0 && selectedVisible < visible.length;
    }
  }

  private openDeleteDialog(): void {
    const data = this.data;
    if (!data) return;
    const indexes = [...this.selectedForDelete]
      .filter((index) => index >= 0 && index < data.rows.length)
      .sort((a, b) => a - b);
    if (indexes.length === 0) return;
    this.pendingDeleteIndexes = indexes;
    const onlyRow = data.rows.length <= 1 || indexes.length >= data.rows.length;
    this.dialogTitleEl.textContent =
      indexes.length === 1 ? 'Supprimer la ligne' : `Supprimer ${indexes.length} lignes`;
    let fields: Array<[string, string]>;
    if (indexes.length === 1) {
      const row = data.rows[indexes[0]];
      const startMs = data.rows[0]?.timestampMs ?? 0;
      const rel = (row.timestampMs - startMs) / 1000;
      fields = [
        ['Ligne', `#${row.index + 1}`],
        ['Temps relatif', formatRelative(rel)],
        ['Horodatage', formatTimestampLocal(row.timestampMs)],
        ['Événement', eventLabel(row.event)],
        ['ECU (0x)', row.ecuAddress || '—'],
        ['Nom ECU', row.ecuName || '—'],
        ['DID (0x)', row.did || '—'],
        ['Nom DID', row.parameterName || '—'],
      ];
    } else {
      fields = [
        ['Entrées sélectionnées', String(indexes.length)],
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
        ? '<div class="dialog-note">Impossible de supprimer toutes les entrées de la capture.</div>'
        : `<div class="dialog-note">La suppression retire ${indexes.length === 1 ? 'cette entrée' : `ces ${indexes.length} entrées`} de l’affichage (le fichier importé n’est pas modifié).</div>`);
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
    const data = this.data;
    if (!data) return;
    const toRemove = new Set(indexes);
    const remaining = data.rows.filter((row) => !toRemove.has(row.index));
    if (remaining.length === 0 || remaining.length === data.rows.length) {
      this.callbacks.onToast?.('Suppression impossible pour cette sélection.', 'error');
      return;
    }
    const deletedCount = data.rows.length - remaining.length;
    const rows = remaining.map((row, index) => ({ ...row, index }));
    this.data = { ...data, rows };
    this.selectedIndex = null;
    this.selectionMode = false;
    this.selectedForDelete.clear();
    this.applyColumnWidths();
    this.updateSelectionUi();
    this.buildFilterOptions();
    this.renderSummary();
    this.updateFilters();
    this.renderDetail();
    this.callbacks.onToast?.(
      `${deletedCount} entrée(s) supprimée(s) de l'affichage (${rows.length} restantes).`,
      'info',
    );
  }

  private renderDetail(): void {
    const data = this.data;
    if (!data || this.selectedIndex == null) {
      this.detailEl.classList.add('hidden');
      this.detailEl.replaceChildren();
      return;
    }
    const row = data.rows.find((entry) => entry.index === this.selectedIndex);
    if (!row) {
      this.detailEl.classList.add('hidden');
      return;
    }
    const startMs = data.rows[0]?.timestampMs ?? 0;
    const rel = (row.timestampMs - startMs) / 1000;
    const dataCell = dataDisplay(row.data);
    const formulaKey = this.rowFormulaKey(row);
    const computed = this.computeRowFormula(row);
    const unit = formulaKey ? (this.units.get(formulaKey) ?? '').trim() : '';
    const computedText = computed.text ? `${computed.text}${unit ? ` ${unit}` : ''}` : '—';
    const fields: Array<[string, string]> = [
      ['Temps relatif', formatRelative(rel)],
      ['Horodatage', formatTimestampLocal(row.timestampMs)],
      ['Événement', eventLabel(row.event)],
      ['ECU (0x)', row.ecuAddress || '—'],
      ['Nom ECU', row.ecuName || '—'],
      ['DID (0x)', row.did || '—'],
      ['Nom DID', row.parameterName || '—'],
      ['NRC', row.nrc || '—'],
      ['Durée', row.durationMs != null ? `${formatNumber(row.durationMs)} ms` : '—'],
      ['Trame envoyée (0x)', row.sentFrame || '—'],
      ['Trame reçue (0x)', row.receivedFrame || '—'],
      ['Data brute (0x)', dataCell.hex || '—'],
      ['Data brute (0d)', dataCell.decimal || '—'],
      ['Formule', formulaKey ? (this.formulas.get(formulaKey) ?? '—') || '—' : '—'],
      ['Data calculé', computedText],
      ['Unité', unit || '—'],
      ['Message', row.message || '—'],
    ];
    this.detailEl.classList.remove('hidden');
    this.detailEl.innerHTML =
      `<div class="panel-head"><h3>Détail de l'entrée #${row.index + 1}</h3>` +
      `<button type="button" class="btn small" data-action="close-detail">Fermer</button></div>` +
      `<div class="detail-grid">` +
      fields
        .map(
          ([label, value]) =>
            `<div class="detail-item"><span class="detail-label">${escapeHtml(label)}</span>` +
            `<span class="detail-value mono">${escapeHtml(value)}</span></div>`,
        )
        .join('') +
      `</div>`;
    const close = this.detailEl.querySelector<HTMLButtonElement>('[data-action="close-detail"]');
    close?.addEventListener('click', () => {
      this.selectedIndex = null;
      this.renderTable();
      this.renderDetail();
    });
  }

  destroy(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    document.removeEventListener('pointerdown', this.onDocumentPointerDown);
    this.container.replaceChildren();
    this.selectedIndex = null;
    this.selectionMode = false;
    this.selectedForDelete.clear();
    this.pendingDeleteIndexes = null;
    this.data = null;
    this.filtered = [];
  }
}
