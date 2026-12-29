import { formatNumber } from '../lib/format';
import { formatClock, formatTimeLocal, formatTimestampLocal } from '../lib/time';
import type { LogData, LogRow } from '../lib/types';
import { escapeHtml, query } from './dom';

const EVENT_LABELS: Record<string, string> = {
  connexion: 'Connexion',
  requete_uds22: 'Requête UDS 0x22',
  erreur: 'Erreur',
};

const RESULT_LABELS: Record<string, string> = {
  reponse_positive: 'Réponse positive',
  reponse_negative: 'Réponse négative',
  aucune_reponse: 'Aucune réponse',
  timeout: 'Timeout',
  erreur: 'Erreur',
  connecte: 'Connecté',
  deconnecte: 'Déconnecté',
  bloque: 'Bloqué',
};

function eventLabel(event: string): string {
  return EVENT_LABELS[event] ?? (event || '—');
}

function resultLabel(result: string): string {
  return RESULT_LABELS[result] ?? (result || '—');
}

function eventTone(event: string): string {
  if (event === 'erreur') return 'error';
  if (event === 'connexion') return 'neutral';
  return 'info';
}

function resultTone(result: string): string {
  if (result === 'reponse_positive' || result === 'connecte') return 'ok';
  if (result === 'reponse_negative' || result === 'erreur') return 'error';
  if (result === 'aucune_reponse' || result === 'timeout' || result === 'bloque') return 'warn';
  return 'neutral';
}

const ANOMALY_RESULTS = new Set([
  'reponse_negative',
  'aucune_reponse',
  'timeout',
  'erreur',
  'bloque',
]);

export class LogView {
  private readonly container: HTMLElement;
  private data: LogData | null = null;
  private filtered: LogRow[] = [];
  private selectedIndex: number | null = null;

  private readonly statsEl: HTMLElement;
  private readonly warningsEl: HTMLElement;
  private readonly eventFilter: HTMLSelectElement;
  private readonly resultFilter: HTMLSelectElement;
  private readonly ecuFilter: HTMLSelectElement;
  private readonly searchInput: HTMLInputElement;
  private readonly countEl: HTMLElement;
  private readonly tbody: HTMLElement;
  private readonly detailEl: HTMLElement;

  constructor(container: HTMLElement) {
    this.container = container;
    container.innerHTML = `
      <div class="stats-row" data-log-stats></div>
      <div class="warnings hidden" data-warnings></div>
      <section class="panel">
        <div class="panel-head table-head">
          <div class="filters">
            <label class="filter-field">Événement
              <select data-filter-event><option value="">Tous</option></select>
            </label>
            <label class="filter-field">Résultat
              <select data-filter-result><option value="">Tous</option></select>
            </label>
            <label class="filter-field">ECU
              <select data-filter-ecu><option value="">Tous</option></select>
            </label>
            <label class="filter-field">Recherche
              <input type="search" data-filter-search placeholder="DID, trame, message, NRC…" />
            </label>
          </div>
          <div class="table-count" data-count></div>
        </div>
        <div class="log-table-wrap">
          <table class="log-table">
            <thead>
              <tr>
                <th>Horodatage</th>
                <th>Événement</th>
                <th>ECU</th>
                <th>Calculateur</th>
                <th>DID</th>
                <th>Requête</th>
                <th>Résultat</th>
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
    `;

    this.statsEl = query(container, '[data-log-stats]');
    this.warningsEl = query(container, '[data-warnings]');
    this.eventFilter = query(container, '[data-filter-event]');
    this.resultFilter = query(container, '[data-filter-result]');
    this.ecuFilter = query(container, '[data-filter-ecu]');
    this.searchInput = query(container, '[data-filter-search]');
    this.countEl = query(container, '[data-count]');
    this.tbody = query(container, '[data-log-body]');
    this.detailEl = query(container, '[data-detail]');

    this.eventFilter.addEventListener('change', () => this.updateFilters());
    this.resultFilter.addEventListener('change', () => this.updateFilters());
    this.ecuFilter.addEventListener('change', () => this.updateFilters());
    this.searchInput.addEventListener('input', () => this.updateFilters());
    this.tbody.addEventListener('click', (event) => {
      const tr = (event.target as HTMLElement).closest<HTMLElement>('tr[data-row-index]');
      if (!tr) return;
      const index = Number(tr.dataset.rowIndex);
      if (!Number.isFinite(index)) return;
      this.selectedIndex = this.selectedIndex === index ? null : index;
      this.renderTable();
      this.renderDetail();
    });
  }

  setData(data: LogData): void {
    this.data = data;
    this.selectedIndex = null;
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
    const results = [...new Set(data.rows.map((row) => row.result))].sort();
    const ecus = [...new Set(data.rows.map((row) => row.ecuAddress))].sort();
    fill(this.eventFilter, events, eventLabel);
    fill(this.resultFilter, results, resultLabel);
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
    const positives = requests.filter((row) => row.result === 'reponse_positive').length;
    const anomalies = requests.filter((row) => ANOMALY_RESULTS.has(row.result));
    const durations = rows
      .map((row) => row.durationMs)
      .filter((value): value is number => value != null);
    const average =
      durations.length > 0 ? durations.reduce((sum, value) => sum + value, 0) / durations.length : null;
    const minDuration = durations.length > 0 ? Math.min(...durations) : null;
    const maxDuration = durations.length > 0 ? Math.max(...durations) : null;
    const periodMs = rows[rows.length - 1].timestampMs - rows[0].timestampMs;
    const positiveRate = requests.length > 0 ? Math.round((positives / requests.length) * 100) : 0;
    const anomalyParts = [
      ['négative', 'reponse_negative'],
      ['sans réponse', 'aucune_reponse'],
      ['timeout/erreur', 'timeout'],
      ['erreur', 'erreur'],
      ['bloqué', 'bloque'],
    ]
      .map(([label, key]) => {
        const count = anomalies.filter((row) => row.result === key).length;
        return count > 0 ? `${count} ${label}` : null;
      })
      .filter((part): part is string => part != null);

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
    const result = this.resultFilter.value;
    const ecu = this.ecuFilter.value;
    const needle = this.searchInput.value.trim().toLowerCase();
    this.filtered = data.rows.filter((row) => {
      if (event && row.event !== event) return false;
      if (result && row.result !== result) return false;
      if (ecu && row.ecuAddress !== ecu) return false;
      if (needle) {
        const haystack = [
          row.ecuAddress,
          row.ecuName,
          row.did,
          row.request,
          row.result,
          row.nrc,
          row.sentFrame,
          row.receivedFrame,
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
  }

  private renderTable(): void {
    if (this.filtered.length === 0) {
      this.tbody.innerHTML =
        '<tr><td colspan="12" class="empty-cell">Aucune entrée ne correspond aux filtres.</td></tr>';
      return;
    }
    this.tbody.innerHTML = this.filtered
      .map((row) => {
        const selected = row.index === this.selectedIndex ? ' class="selected"' : '';
        return (
          `<tr data-row-index="${row.index}"${selected}>` +
          `<td class="mono nowrap">${escapeHtml(formatTimestampLocal(row.timestampMs))}</td>` +
          `<td><span class="badge ${eventTone(row.event)}">${escapeHtml(eventLabel(row.event))}</span></td>` +
          `<td class="mono">${escapeHtml(row.ecuAddress || '—')}</td>` +
          `<td>${escapeHtml(row.ecuName || '—')}</td>` +
          `<td class="mono">${escapeHtml(row.did || '—')}</td>` +
          `<td class="mono">${escapeHtml(row.request || '—')}</td>` +
          `<td><span class="badge ${resultTone(row.result)}">${escapeHtml(resultLabel(row.result))}</span></td>` +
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
    const fields: Array<[string, string]> = [
      ['Horodatage', formatTimestampLocal(row.timestampMs)],
      ['Événement', eventLabel(row.event)],
      ['ECU', row.ecuAddress || '—'],
      ['Calculateur', row.ecuName || '—'],
      ['DID', row.did || '—'],
      ['Requête', row.request || '—'],
      ['Résultat', resultLabel(row.result)],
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
    this.container.replaceChildren();
    this.selectedIndex = null;
    this.data = null;
    this.filtered = [];
  }
}
