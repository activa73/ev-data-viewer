import { ICONS } from './dom';
import { LOG_COLUMN_DEFAULTS } from '../lib/logLayout';

/** Gabarit HTML de la vue « Capture simple ». */
export function renderLogTemplate(): string {
  return `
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
}
