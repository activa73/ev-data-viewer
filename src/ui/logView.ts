import {
  attachResizeHandle,
  loadColumnWidths,
  saveColumnWidths,
} from '../lib/columnSizing';
import { decimalToHex, formatNumber } from '../lib/format';
import { parseHexData } from '../lib/parseSeries';
import { formatClock, formatTimeLocal, formatTimestampLocal } from '../lib/time';
import type { LogData, LogRow } from '../lib/types';
import { ICONS, escapeHtml, query } from './dom';

function formatRelative(relSec: number): string {
  return relSec < 0 ? `-${formatClock(-relSec)}` : formatClock(relSec);
}

const LOG_COLUMNS_KEY = 'ev-data-viewer.log-column-widths';
const LOG_COLUMN_DEFAULTS = [
  78, 162, 120, 48, 96, 56, 140, 110, 96, 52, 64, 140, 140, 220,
];
const LOG_SELECT_COLUMN_WIDTH = 34;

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

  private readonly statsEl: HTMLElement;
  private readonly warningsEl: HTMLElement;
  private readonly eventFilter: HTMLSelectElement;
  private readonly ecuFilter: HTMLSelectElement;
  private readonly searchInput: HTMLInputElement;
  private readonly countEl: HTMLElement;
  private readonly tbody: HTMLElement;
  private readonly detailEl: HTMLElement;
  private readonly tableEl: HTMLTableElement;
  private readonly theadEl: HTMLElement;
  private readonly headerCells: HTMLTableCellElement[];
  private readonly colElements: HTMLTableColElement[];
  private readonly selectCol: HTMLTableColElement;
  private readonly deleteSelectedBtn: HTMLButtonElement;
  private readonly cancelSelectionBtn: HTMLButtonElement;
  private readonly dialogEl: HTMLElement;
  private readonly dialogTitleEl: HTMLElement;
  private readonly dialogBodyEl: HTMLElement;
  private readonly dialogConfirmBtn: HTMLButtonElement;
  private readonly dialogCancelBtn: HTMLButtonElement;
  private logColumnWidths: number[] = [...LOG_COLUMN_DEFAULTS];

  constructor(container: HTMLElement, callbacks: LogViewCallbacks = {}) {
    this.container = container;
    this.callbacks = callbacks;
    container.innerHTML = `
      <div class="stats-row" data-log-stats></div>
      <div class="warnings hidden" data-warnings></div>
      <section class="panel">
        <div class="panel-head table-head">
          <div class="filters">
            <label class="filter-field">Événement
              <select data-filter-event><option value="">Tous</option></select>
            </label>
            <label class="filter-field">ECU
              <select data-filter-ecu><option value="">Tous</option></select>
            </label>
            <label class="filter-field">Recherche
              <input type="search" data-filter-search placeholder="DID, trame, message, NRC…" />
            </label>
          </div>
          <div class="table-head-right">
            <button type="button" class="btn small hidden" data-log-action="cancel-selection" title="Quitter le mode sélection">Annuler</button>
            <button type="button" class="btn small danger hidden" data-log-action="delete-selected" title="Supprimer les entrées sélectionnées de l’affichage">Supprimer</button>
            <div class="table-count" data-count></div>
          </div>
        </div>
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
                <th>Événement</th>
                <th>ECU</th>
                <th>Nom ECU</th>
                <th>DID</th>
                <th>Nom DID</th>
                <th>Data brute (hex)</th>
                <th>Data brute (d)</th>
                <th>NRC</th>
                <th class="right">Durée</th>
                <th>Trame envoyée</th>
                <th>Trame reçue</th>
                <th>Message</th>
              </tr>
            </thead>
            <tbody data-log-body></tbody>
          </table>
        </div>
      </section>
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
    this.eventFilter = query(container, '[data-filter-event]');
    this.ecuFilter = query(container, '[data-filter-ecu]');
    this.searchInput = query(container, '[data-filter-search]');
    this.countEl = query(container, '[data-count]');
    this.tbody = query(container, '[data-log-body]');
    this.detailEl = query(container, '[data-detail]');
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
    this.dialogEl = query(container, '[data-log-delete-dialog]');
    this.dialogTitleEl = query(container, '[data-log-dialog-title]');
    this.dialogBodyEl = query(container, '[data-log-dialog-body]');
    this.dialogConfirmBtn = query(container, '[data-log-dialog-confirm]');
    this.dialogCancelBtn = query(container, '[data-log-dialog-cancel]');

    this.initColumnResizing();
    this.updateSelectionUi();
    this.eventFilter.addEventListener('change', () => this.updateFilters());
    this.ecuFilter.addEventListener('change', () => this.updateFilters());
    this.searchInput.addEventListener('input', () => this.updateFilters());
    this.container.addEventListener('click', (event) => {
      const action = (event.target as HTMLElement).closest<HTMLElement>('[data-log-action]');
      if (!action) return;
      if (action.dataset.logAction === 'delete-selected') {
        this.openDeleteDialog();
      } else if (action.dataset.logAction === 'cancel-selection') {
        this.exitSelectionMode();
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
    if (this.selectionMode) {
      event.preventDefault();
      this.exitSelectionMode();
    }
  };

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
      const width = this.logColumnWidths[index] ?? LOG_COLUMN_DEFAULTS[index];
      col.style.width = `${width}px`;
    });
    const selectWidth = this.selectionMode ? LOG_SELECT_COLUMN_WIDTH : 0;
    this.selectCol.style.width = `${selectWidth}px`;
    this.tableEl.classList.toggle('selection-mode', this.selectionMode);
    const total =
      this.logColumnWidths.reduce((sum, width) => sum + width, 0) + selectWidth;
    this.tableEl.style.width = `${total}px`;
    this.tableEl.style.minWidth = `${total}px`;
  }

  setData(data: LogData): void {
    this.data = data;
    this.selectedIndex = null;
    this.selectionMode = false;
    this.selectedForDelete.clear();
    this.pendingDeleteIndexes = null;
    this.applyColumnWidths();
    this.updateSelectionUi();
    this.searchInput.placeholder = 'DID, paramètre, trame, data, message, NRC…';
    this.buildFilters();
    this.renderSummary();
    this.renderWarnings(data.warnings);
    this.updateFilters();
    this.renderDetail();
  }

  private buildFilters(): void {
    const data = this.data;
    if (!data) return;
    const fill = (select: HTMLSelectElement, values: string[], label: (value: string) => string) => {
      select.innerHTML = '<option value="">Tous</option>';
      for (const value of values) {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = label(value);
        select.appendChild(option);
      }
      select.value = '';
    };
    const events = [...new Set(data.rows.map((row) => row.event))].sort();
    const ecus = [...new Set(data.rows.map((row) => row.ecuAddress))].sort();
    fill(this.eventFilter, events, eventLabel);
    fill(this.ecuFilter, ecus, (value) => {
      if (!value) return '— (sans ECU)';
      const name = data.rows.find((row) => row.ecuAddress === value)?.ecuName;
      return name ? `${value} · ${name}` : value;
    });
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

  private updateFilters(): void {
    const data = this.data;
    if (!data) return;
    const event = this.eventFilter.value;
    const ecu = this.ecuFilter.value;
    const needle = this.searchInput.value.trim().toLowerCase();
    this.filtered = data.rows.filter((row) => {
      if (event && row.event !== event) return false;
      if (ecu && row.ecuAddress !== ecu) return false;
      if (needle) {
        const haystack = [
          row.ecuAddress,
          row.ecuName,
          row.did,
          row.parameterName,
          row.nrc,
          row.sentFrame,
          row.receivedFrame,
          row.data,
          row.message,
          row.event,
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(needle)) return false;
      }
      return true;
    });
    if (
      this.selectedIndex != null &&
      !this.filtered.some((row) => row.index === this.selectedIndex)
    ) {
      this.selectedIndex = null;
    }
    this.countEl.textContent = `${this.filtered.length} / ${data.rows.length} entrée(s)`;
    this.renderTable();
    this.renderDetail();
    this.updateSelectionUi();
  }

  private renderTable(): void {
    if (this.filtered.length === 0) {
      this.tbody.innerHTML =
        '<tr><td colspan="15" class="empty-cell">Aucune entrée ne correspond aux filtres.</td></tr>';
      return;
    }
    const startMs = this.data?.rows[0]?.timestampMs ?? 0;
    this.tbody.innerHTML = this.filtered
      .map((row) => {
        const selected = row.index === this.selectedIndex ? ' class="selected"' : '';
        const rel = (row.timestampMs - startMs) / 1000;
        const data = dataDisplay(row.data);
        const checked = this.selectedForDelete.has(row.index) ? ' checked' : '';
        return (
          `<tr data-row-index="${row.index}"${selected}>` +
          `<td class="select-cell"><input type="checkbox" class="row-select-input" data-row-index="${row.index}"${checked} aria-label="Sélectionner l'entrée ${row.index + 1}" /></td>` +
          `<td class="mono nowrap">${escapeHtml(formatRelative(rel))}</td>` +
          `<td class="mono nowrap">${escapeHtml(formatTimestampLocal(row.timestampMs))}</td>` +
          `<td><span class="badge ${eventTone(row.event)}">${escapeHtml(eventLabel(row.event))}</span></td>` +
          `<td class="mono">${escapeHtml(row.ecuAddress || '—')}</td>` +
          `<td>${escapeHtml(row.ecuName || '—')}</td>` +
          `<td class="mono">${escapeHtml(row.did || '—')}</td>` +
          `<td>${escapeHtml(row.parameterName || '—')}</td>` +
          `<td class="mono">${escapeHtml(data.hex || '—')}</td>` +
          `<td class="mono right">${escapeHtml(data.decimal || '—')}</td>` +
          `<td class="mono">${escapeHtml(row.nrc || '—')}</td>` +
          `<td class="mono right nowrap">${row.durationMs != null ? `${escapeHtml(formatNumber(row.durationMs))} ms` : '—'}</td>` +
          `<td class="mono">${escapeHtml(row.sentFrame || '—')}</td>` +
          `<td class="mono">${escapeHtml(row.receivedFrame || '—')}</td>` +
          `<td>${escapeHtml(row.message || '')}</td>` +
          `</tr>`
        );
      })
      .join('');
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
        ['ECU', row.ecuAddress || '—'],
        ['Nom ECU', row.ecuName || '—'],
        ['DID', row.did || '—'],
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
    const fields: Array<[string, string]> = [
      ['Temps relatif', formatRelative(rel)],
      ['Horodatage', formatTimestampLocal(row.timestampMs)],
      ['Événement', eventLabel(row.event)],
      ['ECU', row.ecuAddress || '—'],
      ['Nom ECU', row.ecuName || '—'],
      ['DID', row.did || '—'],
      ['Nom DID', row.parameterName || '—'],
      ['Data brute (hex)', dataCell.hex || '—'],
      ['Data brute (d)', dataCell.decimal || '—'],
      ['NRC', row.nrc || '—'],
      ['Durée', row.durationMs != null ? `${formatNumber(row.durationMs)} ms` : '—'],
      ['Trame envoyée', row.sentFrame || '—'],
      ['Trame reçue', row.receivedFrame || '—'],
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
    this.container.replaceChildren();
    this.selectedIndex = null;
    this.selectionMode = false;
    this.selectedForDelete.clear();
    this.pendingDeleteIndexes = null;
    this.data = null;
    this.filtered = [];
  }
}
