import { ECUS_FILE_ACCEPT, VEHICLE_BATTERIES, VEHICLE_COUNTRIES, VEHICLE_MODELS, VEHICLE_TRIMS, VEHICLE_VERSIONS } from '../lib/vehicleSettings';
import { ICONS, escapeHtml } from './dom';

function formatReleaseDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'date inconnue';
  return date.toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' });
}

function optionList(values: readonly string[]): string {
  return (
    '<option value="">—</option>' +
    values
      .map(
        (value) =>
          `<option value="${escapeHtml(value)}">${escapeHtml(value)}</option>`,
      )
      .join('')
  );
}

/** Gabarit HTML principal de l'application. */
export function renderAppTemplate(): string {
  return `
      <header class="app-header">
        <div class="brand">
          <div class="brand-mark" aria-hidden="true">
            <svg viewBox="0 0 32 32" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 21 L10 11 L15 17 L20 8 L28 21"/></svg>
          </div>
          <div class="brand-text">
            <div class="brand-title">EV Data Viewer</div>
            <div class="brand-sub">Captures OBD · CSV, audio &amp; GPX synchronisés</div>
          </div>
        </div>
        <div class="header-actions">
          <button type="button" class="btn" data-action="demo" title="Charger les fichiers d'exemple inclus">Exemple</button>
          <button type="button" class="btn" data-action="tools" title="Formules, unités et dictionnaire d’objets">Outils</button>
          <button type="button" class="btn" data-action="settings" title="Paramètres du véhicule et des calculateurs">Paramètres</button>
          <button type="button" class="btn primary" data-action="import">${ICONS.upload}<span>Importer</span></button>
          <button type="button" class="btn icon-only" data-action="help" title="Aide et raccourcis clavier" aria-label="Aide et raccourcis clavier">?</button>
          <button type="button" class="btn icon-only" data-action="theme" title="Changer de thème"></button>
        </div>
      </header>
      <div class="file-bar hidden" data-file-bar></div>
      <nav class="tabs hidden" data-tabs aria-label="Vues">
        <button type="button" class="tab" data-tab="log">Capture simple <span class="badge-count" data-tab-count="log"></span></button>
        <button type="button" class="tab" data-tab="series">Capture continue <span class="badge-count" data-tab-count="series"></span></button>
      </nav>
      <main class="main">
        <section class="empty-state" data-empty>
          <div class="empty-hero">
            <h1>Lisez vos captures OBD EV Data</h1>
            <p>Captures simples, séries continues, audio et trace GPS (GPX) associés — analysés et synchronisés localement dans votre navigateur.</p>
            <div class="dropzone" data-dropzone>
              <div class="dropzone-icon" aria-hidden="true">${ICONS.upload}</div>
              <div class="dropzone-text">
                <strong>Glissez-déposez vos fichiers ici</strong>
                <span>CSV capture simple · CSV série continu · audio M4A / MP3 / WAV · GPX 1.1 · synchro .sync.json</span>
              </div>
              <button type="button" class="btn primary" data-action="import-empty">Choisir des fichiers</button>
            </div>
            <div class="empty-actions">
              <button type="button" class="btn ghost" data-action="demo-empty">Ou charger l'exemple inclus (continu + journal + audio)</button>
            </div>
            <div class="format-cards">
              <div class="format-card">
                <h3>Capture simple</h3>
                <code>…_OBDCapture.csv</code>
                <p>Connexions, requêtes UDS 0x22, résultats, NRC, durées et trames envoyées / reçues, avec filtres et synthèse.</p>
              </div>
              <div class="format-card">
                <h3>Capture continue</h3>
                <code>…_OBDCaptureSeries.csv</code> + <code>…_OBDCaptureAudio.m4a</code> + <code>…_OBDCaptureSeries.gpx</code> + <code>…_OBDCaptureSeries.sync.json</code>
                <p>Séries temporelles par paramètre (ECU + DID), trames, graphique zoomable et tableau virtuel, avec onde sonore, trace GPS (départ, arrivée et position synchronisée), lecture synchronisée et calage manuel (offset / ancrage). Le fichier .sync.json exporté par « Export Synchronisation » se dépose avec le CSV, l'audio et le GPX pour restaurer automatiquement les offsets audio et GPS.</p>
              </div>
            </div>
            <p class="privacy-note">🔒 Aucun fichier n'est envoyé sur Internet — tout est traité localement dans le navigateur.</p>
          </div>
        </section>
        <div class="view-host">
          <div class="view hidden" data-view="series"></div>
          <div class="view hidden" data-view="log"></div>
        </div>
      </main>
      <input type="file" hidden multiple data-file-input accept=".csv,.json,.txt,.gpx,.m4a,.mp3,.wav,.ogg,.aac,.flac,.opus,text/csv,text/plain,application/json,application/gpx+xml,audio/*" />
      <div class="drop-overlay hidden" data-drop-overlay><div class="drop-card">Déposez vos fichiers CSV, audio, GPX, synchro (.sync.json) et transcript (.txt)<small>Si le dépôt échoue (Brave Flatpak), utilisez le bouton Importer</small></div></div>
      <div class="toasts" data-toasts></div>
      <div class="busy-overlay hidden" data-busy><div class="busy-card"><div class="spinner"></div><span data-busy-text>Analyse des fichiers…</span></div></div>
      <div class="settings-overlay hidden" data-settings-overlay>
        <div class="settings-dialog" role="dialog" aria-modal="true" aria-labelledby="settings-title">
          <div class="panel-head settings-head">
            <h3 id="settings-title">Paramètres</h3>
            <button type="button" class="btn small icon-btn" data-action="close-settings" title="Fermer" aria-label="Fermer">${ICONS.close}</button>
          </div>
          <div class="settings-body" data-settings-body>
            <section class="settings-section" data-settings-main>
              <h4>Paramètres véhicule</h4>
              <div class="settings-group-title">Voiture</div>
              <div class="settings-grid">
                <label class="settings-field">Année
                  <input type="text" data-setting="year" placeholder="2025" autocomplete="off" inputmode="numeric" maxlength="4" pattern="[0-9]{4}" title="Année sur 4 chiffres" />
                </label>
                <label class="settings-field">Modèle
                  <select data-setting="model">${optionList(VEHICLE_MODELS)}</select>
                </label>
                <label class="settings-field">Finition
                  <select data-setting="trim">${optionList(VEHICLE_TRIMS)}</select>
                </label>
                <label class="settings-field">Version
                  <select data-setting="version">${optionList(VEHICLE_VERSIONS)}</select>
                </label>
                <label class="settings-field">Batterie
                  <select data-setting="battery">${optionList(VEHICLE_BATTERIES)}</select>
                </label>
                <label class="settings-field">Pays
                  <select data-setting="country">${optionList(VEHICLE_COUNTRIES)}</select>
                </label>
              </div>
              <label class="settings-field">Nom du dongle OBD2
                <input type="text" data-setting="dongle" placeholder="Vgate vLinker MC" autocomplete="off" />
              </label>
              <div class="settings-actions">
                <span class="settings-saved" data-settings-saved>Enregistré localement</span>
                <button type="button" class="btn small primary" data-action="close-settings">Fermer</button>
              </div>
            </section>
          </div>
        </div>
      </div>
      <div class="settings-overlay tools-overlay hidden" data-tools-overlay>
        <div class="settings-dialog tools-dialog" role="dialog" aria-modal="true" aria-labelledby="tools-title">
          <div class="panel-head settings-head">
            <h3 id="tools-title">Outils</h3>
            <button type="button" class="btn small icon-btn" data-action="close-tools" title="Fermer" aria-label="Fermer">${ICONS.close}</button>
          </div>
          <div class="settings-body">
            <div data-tools-main>
            <section class="settings-section">
              <h4>Transcription</h4>
              <label class="settings-field">Qualité du modèle Whisper
                <select data-tools-transcribe-model aria-label="Qualité du modèle de transcription">
                  <option value="Xenova/whisper-tiny">Rapide (tiny)</option>
                  <option value="Xenova/whisper-base">Équilibré (base)</option>
                  <option value="Xenova/whisper-small">Précis (small)</option>
                </select>
              </label>
              <span class="settings-hint">Réglage global repris par la section Transcription de la capture continue.</span>
            </section>
            <section class="settings-section">
              <h4>Interprétation</h4>
              <div class="settings-field settings-field-wide">
                <span class="settings-label">Dictionnaire d’objets pour l’interprétation</span>
                <textarea class="settings-textarea" data-object-dictionary rows="4" spellcheck="false" placeholder="warning, clignotant = feux de détresse&#10;clim, climatisation = compresseur"></textarea>
                <span class="settings-hint">Une entrée par ligne : termes entendus dans le transcript = mots-clés attendus dans le libellé du paramètre OBD (séparés par des virgules). Complète le dictionnaire intégré.</span>
              </div>
            </section>
            <section class="settings-section" data-units-section>
              <h4>Unités</h4>
              <div class="settings-field settings-field-wide">
                <span class="settings-label">Bibliothèque de formules et unités</span>
                <div class="ecu-file-row">
                  <input type="file" hidden accept=".json,application/json" data-library-input />
                  <input type="file" hidden accept=".csp,.csv,application/json,text/csv" data-library-did-input />
                  <button type="button" class="btn small" data-action="choose-library-file">Choisir un fichier Unités</button>
                  <button type="button" class="link-btn hidden" data-action="open-library-file"></button>
                  <button type="button" class="btn small" data-action="import-library">Importer les unités depuis un fichier DID</button>
                </div>
                <span class="settings-hint">Choisissez un fichier de bibliothèque (.json) : son nom s’affiche et reste cliquable pour rouvrir le tableau des formules et unités. Le bouton « Importer les unités depuis un fichier DID » accepte un fichier Car Scanner (.csp) ou une liste de PID CSV (type pids-29bit.csv).</span>
              </div>
            </section>
            <section class="settings-section">
              <h4>Calculateur (ECU)</h4>
              <div class="settings-field settings-field-wide">
                <span class="settings-label">Fichier des calculateurs</span>
                <div class="ecu-file-row">
                  <input type="file" hidden accept="${ECUS_FILE_ACCEPT}" data-ecu-file-input />
                  <button type="button" class="link-btn" data-action="pick-ecu-file">Ouvrir un fichier .txt…</button>
                  <button type="button" class="btn small hidden" data-action="change-ecu-file">Choisir un fichier ECU</button>
                  <button type="button" class="link-btn hidden" data-action="view-ecu-file"></button>
                </div>
                <span class="settings-hint">Extrait des calculateurs généré par OBD Scanner (nom, adresse/CAN, bus, fournisseur, version logicielle, référence pièce).</span>
              </div>
            </section>
            <section class="settings-section">
              <h4>Générateur de fichier d’input</h4>
              <div class="settings-field settings-field-wide">
                <span class="settings-label">Fichier primaire (type pids-29bit.csv)</span>
                <div class="ecu-file-row">
                  <input type="file" hidden accept=".csv,text/csv" data-gen-input />
                  <button type="button" class="btn small" data-action="pick-gen-file">Choisir un fichier DID</button>
                </div>
                <span class="settings-hint">Le fichier s’ouvre dans un tableau filtrable colonne par colonne ; vous pouvez ensuite exporter uniquement les lignes filtrées, au même format que le fichier primaire, vers l’emplacement de votre choix.</span>
              </div>
            </section>
            <div class="settings-actions">
              <button type="button" class="btn small primary" data-action="close-tools">Fermer</button>
            </div>
            </div>
            <section class="settings-section hidden" data-ecu-viewer-section>
              <div class="ecu-viewer-head">
                <h4 data-ecu-viewer-title>Calculateurs</h4>
                <div class="ecu-viewer-actions">
                  <button type="button" class="btn small" data-ecu-add-row>Ajouter une ligne</button>
                  <button type="button" class="btn small" data-ecu-clear-filters disabled>Effacer les filtres</button>
                  <button type="button" class="btn small" data-ecu-export>Exporter (.txt)</button>
                  <button type="button" class="btn small" data-action="close-ecu-viewer">Retour</button>
                </div>
              </div>
              <div class="ecu-table-wrap">
                <table class="ecu-table">
                  <thead data-ecu-table-head></thead>
                  <tbody data-ecu-table-body></tbody>
                </table>
              </div>
              <div class="settings-hint" data-ecu-count></div>
            </section>
          </div>
        </div>
      </div>
      <div class="modal-overlay hidden" data-help-overlay>
        <div class="modal-card help-card" role="dialog" aria-modal="true" aria-labelledby="help-title">
          <div class="modal-head">
            <h3 id="help-title">Aide et raccourcis</h3>
            <button type="button" class="btn icon-btn" data-action="close-help" title="Fermer" aria-label="Fermer">${ICONS.close}</button>
          </div>
          <div class="modal-body help-body">
            <section class="help-section">
              <h4>Lecture et temps relatif</h4>
              <ul class="help-list">
                <li><strong>Espace</strong> : lecture / pause (même sans audio)</li>
                <li><strong>← / →</strong> : reculer / avancer de 1 s (Maj : 5 s, Alt : 0,05 s)</li>
                <li><strong>, / .</strong> : offset audio −50 ms / +50 ms</li>
                <li>Le temps relatif des mesures est maître ; l’audio suit avec l’offset.</li>
              </ul>
            </section>
            <section class="help-section">
              <h4>Graphique et onde</h4>
              <ul class="help-list">
                <li><strong>Molette</strong> : zoom ; <strong>glisser</strong> : déplacer la vue ; <strong>double-clic</strong> : vue complète</li>
                <li><strong>Glisser le curseur bleu ou noir</strong> : déplacer le temps relatif (audio asservi)</li>
                <li><strong>Clic</strong> : positionner la lecture / le temps relatif</li>
              </ul>
            </section>
            <section class="help-section">
              <h4>Tableaux de mesures</h4>
              <ul class="help-list">
                <li><strong>Double-clic sur une ligne</strong> : active les cases à cocher pour supprimer une ou plusieurs lignes</li>
                <li><strong>Échap</strong> ou <strong>Annuler</strong> : quitter le mode sélection</li>
                <li><strong>▾ dans un en-tête</strong> : filtre type Excel (recherche, cases, tout sélectionner)</li>
                <li><strong>Glisser le bord d’une colonne</strong> : ajuster sa largeur ; double-clic : réinitialiser</li>
                <li>Les suppressions n’altèrent jamais les fichiers importés.</li>
              </ul>
            </section>
            <section class="help-section">
              <h4>GPS (GPX 1.1)</h4>
              <ul class="help-list">
                <li><strong>Importer</strong> : fichier GPX nommé comme le CSV (<code>…_Continue.gpx</code>) ; le bloc GPS affiche le trajet, le départ (drapeau vert) et l’arrivée (damier).</li>
                <li>Le point GPS suit le temps relatif des mesures et de l’audio ; <strong>cliquer sur le trajet</strong> positionne la lecture.</li>
                <li><strong>Fond de carte</strong> : tuiles routières OpenStreetMap automatiques (nécessite Internet) ; si les tuiles sont indisponibles, repli automatique sur le quadrillage local.</li>
                <li><strong>Offset</strong> : ajuster le calage GPS dans le panneau Synchronisation (mémorisé pour le couple CSV + GPX).</li>
                <li><strong>Export Synchronisation</strong> : enregistre un fichier <code>.sync.json</code> contenant les calages audio et GPS.</li>
              </ul>
            </section>
            <section class="help-section">
              <h4>Analyse</h4>
              <ul class="help-list">
                <li><strong>Analyser</strong> : transcription audio puis interprétation</li>
                <li><strong>Clic sur une séquence du transcript</strong> : aller à son temps relatif</li>
                <li>Les volets Transcription et Interprétation sont repliés par défaut et s’ouvrent à la génération.</li>
                <li><strong>Rapport PDF</strong> : choisir les sections incluses (GPS, transcription, interprétation, mesures, graphiques) ; véhicule, fichiers analysés et calculateurs concernés restent toujours inclus.</li>
                <li>Le transcript et l’interprétation sont éditables ; exports en .txt / PDF.</li>
              </ul>
            </section>
          </div>
          <div class="modal-actions">
            <span class="help-version" data-help-version>Version ${escapeHtml(__APP_VERSION__)} · release du ${escapeHtml(formatReleaseDateTime(__BUILD_TIME__))}</span>
            <button type="button" class="btn small primary" data-action="close-help">Fermer</button>
          </div>
        </div>
      </div>
      <div class="modal-overlay csp-overlay hidden" data-csp-overlay>
        <div class="modal-card csp-card" role="dialog" aria-modal="true" aria-labelledby="csp-title">
          <div class="modal-head">
            <h3 id="csp-title">Importer une liste de formules (.csp ou .csv)</h3>
            <button type="button" class="btn icon-btn" data-action="close-csp" title="Fermer" aria-label="Fermer">${ICONS.close}</button>
          </div>
          <div class="csp-toolbar">
            <div class="csp-toolbar-info">
              <span data-csp-summary></span>
              <span class="csp-hint">Cochez les lignes à exporter ; pour une formule déjà présente, choisissez de la garder ou de la remplacer.</span>
            </div>
            <div class="csp-toolbar-actions">
              <label class="csp-presence-filter" title="Filtrer les lignes selon leur présence dans la bibliothèque">
                <span>Déjà dans la bibliothèque</span>
                <select data-csp-presence-filter>
                  <option value="all">Toutes</option>
                  <option value="existing">Déjà présentes</option>
                  <option value="missing">Pas encore présentes</option>
                </select>
              </label>
              <button type="button" class="btn small" data-action="csp-select-all">Tout sélectionner</button>
              <button type="button" class="btn small" data-action="csp-select-none">Tout désélectionner</button>
              <button type="button" class="btn small" data-action="csp-select-missing">Sélectionner les manquantes</button>
              <button type="button" class="btn small" data-action="csp-select-existing">Remplacer les existantes</button>
              <button type="button" class="btn small primary" data-action="csp-export" data-csp-export disabled>Exporter</button>
            </div>
          </div>
          <div class="active-filters hidden" data-csp-active-filters></div>
          <div class="csp-table-wrap">
            <table class="csp-table">
              <thead>
                <tr>
                  <th><div class="csp-th-inner"><span class="table-header-label">ECU-DID</span><button type="button" class="header-filter-btn" data-csp-filter-button="key" title="Filtrer par ECU-DID" aria-label="Filtrer par ECU-DID">▾</button></div></th>
                  <th><div class="csp-th-inner"><span class="table-header-label">Paramètre</span><button type="button" class="header-filter-btn" data-csp-filter-button="name" title="Filtrer par paramètre" aria-label="Filtrer par paramètre">▾</button></div></th>
                  <th><div class="csp-th-inner"><span class="table-header-label">Commande</span><button type="button" class="header-filter-btn" data-csp-filter-button="command" title="Filtrer par commande" aria-label="Filtrer par commande">▾</button></div></th>
                  <th><div class="csp-th-inner"><span class="table-header-label">Formule CSP</span><button type="button" class="header-filter-btn" data-csp-filter-button="baseFormula" title="Filtrer par formule CSP" aria-label="Filtrer par formule CSP">▾</button></div></th>
                  <th><div class="csp-th-inner"><span class="table-header-label">Formule convertie</span><button type="button" class="header-filter-btn" data-csp-filter-button="convertedFormula" title="Filtrer par formule convertie" aria-label="Filtrer par formule convertie">▾</button></div></th>
                  <th><div class="csp-th-inner"><span class="table-header-label">Formule actuelle</span><button type="button" class="header-filter-btn" data-csp-filter-button="existing" title="Filtrer par formule actuelle" aria-label="Filtrer par formule actuelle">▾</button></div></th>
                  <th><div class="csp-th-inner"><span class="table-header-label">Unité</span><button type="button" class="header-filter-btn" data-csp-filter-button="unit" title="Filtrer par unité" aria-label="Filtrer par unité">▾</button></div></th>
                  <th><div class="csp-th-inner"><span class="table-header-label">Statut</span><button type="button" class="header-filter-btn" data-csp-filter-button="status" title="Filtrer par statut" aria-label="Filtrer par statut">▾</button></div></th>
                  <th class="csp-check-col">Exporter vers la bibliothèque</th>
                </tr>
              </thead>
              <tbody data-csp-tbody></tbody>
            </table>
          </div>
          <div class="modal-actions csp-actions">
            <span class="csp-foot-note">Les formules déjà présentes restent inchangées par défaut ; choisissez « Remplacer par la convertie » pour les mettre à jour. Les unités saisies sont exportées avec les formules (les champs vides sont ignorés). En cas de doublon ECU-DID, la dernière ligne cochée est retenue.</span>
            <button type="button" class="btn small" data-action="close-csp">Fermer</button>
          </div>
        </div>
      </div>
      <div class="filter-popover csp-filter-popover hidden" data-csp-filter-popover>
        <div class="filter-popover-head">
          <span class="filter-popover-title" data-csp-popover-title></span>
          <button type="button" class="btn small icon-btn" data-csp-popover-close title="Fermer" aria-label="Fermer">${ICONS.close}</button>
        </div>
        <div class="filter-popover-search" data-csp-popover-search-wrap><input type="search" data-csp-popover-search placeholder="Rechercher une valeur…" /></div>
        <label class="filter-option filter-select-all"><input type="checkbox" data-csp-filter-select-all /><span>Tout sélectionner</span></label>
        <div class="filter-popover-list" data-csp-popover-list></div>
        <div class="filter-popover-foot">
          <button type="button" class="btn small" data-csp-popover-clear>Effacer</button>
          <span class="filter-popover-spacer"></span>
          <button type="button" class="btn small" data-csp-popover-cancel>Annuler</button>
          <button type="button" class="btn small primary" data-csp-popover-ok>OK</button>
        </div>
      </div>
      <div class="modal-overlay library-overlay hidden" data-library-overlay>
        <div class="modal-card library-card" role="dialog" aria-modal="true" aria-labelledby="library-title">
          <div class="modal-head">
            <h3 id="library-title">Formules et unités</h3>
            <button type="button" class="btn icon-btn" data-action="close-library" title="Fermer" aria-label="Fermer">${ICONS.close}</button>
          </div>
          <div class="library-toolbar">
            <div class="library-toolbar-info">
              <span data-library-summary></span>
              <span class="csp-hint">Modifiez une formule ou une unité : l’enregistrement et l’application aux tableaux et graphiques ouverts sont immédiats.</span>
            </div>
            <div class="library-toolbar-actions">
              <button type="button" class="btn small danger" data-action="clear-library">Vider la bibliothèque</button>
              <button type="button" class="btn small" data-action="export-library">Exporter la bibliothèque</button>
              <div class="library-search">
                <input type="search" data-library-search placeholder="Rechercher ECU, DID, formule, unité…" aria-label="Rechercher dans la bibliothèque" />
              </div>
            </div>
          </div>
          <div class="library-add-row">
            <input type="text" data-library-new-ecu placeholder="ECU (ex. DA)" aria-label="ECU" autocomplete="off" spellcheck="false" />
            <input type="text" data-library-new-did placeholder="DID (ex. 02D2)" aria-label="DID" autocomplete="off" spellcheck="false" />
            <input type="text" data-library-new-formula placeholder="Formule (ex. (raw - 300) * 0.01)" aria-label="Formule" autocomplete="off" spellcheck="false" />
            <input type="text" data-library-new-unit placeholder="Unité (ex. km/h)" aria-label="Unité" autocomplete="off" list="library-unit-presets" />
            <button type="button" class="btn small primary" data-action="library-add">Ajouter</button>
          </div>
          <div class="active-filters hidden" data-library-active-filters></div>
          <div class="library-table-wrap">
            <table class="library-table">
              <thead>
                <tr>
                  <th data-library-sort="ecu" title="Trier par ECU"><div class="csp-th-inner"><span class="table-header-label">ECU</span><button type="button" class="header-filter-btn" data-library-filter-button="ecu" title="Filtrer par ECU" aria-label="Filtrer par ECU">▾</button><span class="library-sort-indicator" data-library-sort-indicator="ecu"></span></div></th>
                  <th data-library-sort="did" title="Trier par DID"><div class="csp-th-inner"><span class="table-header-label">DID</span><button type="button" class="header-filter-btn" data-library-filter-button="did" title="Filtrer par DID" aria-label="Filtrer par DID">▾</button><span class="library-sort-indicator" data-library-sort-indicator="did"></span></div></th>
                  <th data-library-sort="formula" title="Trier par formule"><div class="csp-th-inner"><span class="table-header-label">Formule</span><button type="button" class="header-filter-btn" data-library-filter-button="formula" title="Filtrer par formule" aria-label="Filtrer par formule">▾</button><span class="library-sort-indicator" data-library-sort-indicator="formula"></span></div></th>
                  <th data-library-sort="unit" title="Trier par unité"><div class="csp-th-inner"><span class="table-header-label">Unité</span><button type="button" class="header-filter-btn" data-library-filter-button="unit" title="Filtrer par unité" aria-label="Filtrer par unité">▾</button><span class="library-sort-indicator" data-library-sort-indicator="unit"></span></div></th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody data-library-tbody></tbody>
            </table>
          </div>
          <div class="modal-actions library-actions">
            <span class="csp-foot-note">Les modifications sont appliquées en direct aux captures ouvertes et conservées localement. Utilisez « Exporter la bibliothèque » ci-dessus pour sauvegarder un fichier JSON.</span>
            <button type="button" class="btn small primary" data-action="close-library">Fermer</button>
          </div>
        </div>
      </div>
      <datalist id="library-unit-presets"></datalist>
      <div class="filter-popover library-filter-popover hidden" data-library-filter-popover>
        <div class="filter-popover-head">
          <span class="filter-popover-title" data-library-popover-title></span>
          <button type="button" class="btn small icon-btn" data-library-popover-close title="Fermer" aria-label="Fermer">${ICONS.close}</button>
        </div>
        <div class="filter-popover-search" data-library-popover-search-wrap><input type="search" data-library-popover-search placeholder="Rechercher une valeur…" /></div>
        <label class="filter-option filter-select-all"><input type="checkbox" data-library-filter-select-all /><span>Tout sélectionner</span></label>
        <div class="filter-popover-list" data-library-popover-list></div>
        <div class="filter-popover-foot">
          <button type="button" class="btn small" data-library-popover-clear>Effacer</button>
          <span class="filter-popover-spacer"></span>
          <button type="button" class="btn small" data-library-popover-cancel>Annuler</button>
          <button type="button" class="btn small primary" data-library-popover-ok>OK</button>
        </div>
      </div>
  `;
}
