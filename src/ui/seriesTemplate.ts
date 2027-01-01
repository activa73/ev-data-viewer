import { ICONS } from './dom';

/** Gabarit HTML de la vue « Capture continue ». */
export function renderSeriesTemplate(): string {
  return `
      <div class="dataset-row" data-dataset-row>
        <div class="dataset-block" data-action="change-data" role="button" tabindex="0" title="Cliquer pour changer le fichier CSV">
          <div class="dataset-title">Data</div>
          <div class="dataset-grid">
            <div class="stat-card"><span class="stat-label">Fichier</span><span class="stat-value stat-text" data-stat="file-name" title="">—</span></div>
            <div class="stat-card"><span class="stat-label">Taille</span><span class="stat-value" data-stat="file-size">—</span></div>
            <div class="stat-card"><span class="stat-label">Mesures</span><span class="stat-value" data-stat="rows">—</span></div>
            <div class="stat-card"><span class="stat-label">Paramètres</span><span class="stat-value" data-stat="params">—</span></div>
            <div class="stat-card"><span class="stat-label">Cadence globale</span><span class="stat-value" data-stat="rate">—</span></div>
            <div class="stat-card"><span class="stat-label">Durée</span><span class="stat-value" data-stat="duration">—</span></div>
          </div>
        </div>
        <div class="dataset-block" data-audio-block data-action="change-audio" role="button" tabindex="0" title="Cliquer pour changer le fichier audio">
          <div class="dataset-title">Audio</div>
          <div class="dataset-grid dataset-grid-audio">
            <div class="stat-card"><span class="stat-label">Fichier</span><span class="stat-value stat-text" data-stat="audio-name" title="">—</span></div>
            <div class="stat-card"><span class="stat-label">Taille</span><span class="stat-value" data-stat="audio-size">—</span></div>
            <div class="stat-card"><span class="stat-label">Durée</span><span class="stat-value" data-stat="audio">—</span></div>
          </div>
        </div>
        <div class="dataset-block hidden" data-gpx-block data-action="change-gpx" role="button" tabindex="0" title="Cliquer pour changer le fichier GPX">
          <div class="dataset-title">GPS</div>
          <div class="dataset-grid">
            <div class="stat-card"><span class="stat-label">Fichier</span><span class="stat-value stat-text" data-gps-stat="file-name" title="">—</span></div>
            <div class="stat-card"><span class="stat-label">Taille</span><span class="stat-value" data-gps-stat="file-size">—</span></div>
            <div class="stat-card"><span class="stat-label">Points</span><span class="stat-value" data-gps-stat="points">—</span></div>
            <div class="stat-card"><span class="stat-label">Distance</span><span class="stat-value" data-gps-stat="distance">—</span></div>
            <div class="stat-card"><span class="stat-label">Durée</span><span class="stat-value" data-gps-stat="duration">—</span></div>
          </div>
        </div>
      </div>
      <div class="warnings hidden" data-warnings></div>
      <section class="panel charts-panel">
        <div class="panel-head charts-head">
          <button type="button" class="panel-collapse-toggle" data-action="toggle-panel" data-panel="charts" aria-expanded="true" aria-label="Replier Graphiques" title="Replier Graphiques">
            <span class="analysis-collapse-icon" aria-hidden="true">−</span>
            <h3>Graphiques</h3>
          </button>
          <div class="cursors-box" role="group" aria-label="Affichage des curseurs">
            <span class="cursors-box-title">Curseurs</span>
            <label class="cursor-check"><input type="checkbox" data-cursor-visible="H1" checked /> H1</label>
            <label class="cursor-check"><input type="checkbox" data-cursor-visible="H2" checked /> H2</label>
            <label class="cursor-check"><input type="checkbox" data-cursor-visible="A" checked /> V1</label>
            <label class="cursor-check"><input type="checkbox" data-cursor-visible="B" checked /> V2</label>
          </div>
        </div>
        <div class="charts-body" data-panel-body="charts">
          <section class="analysis-section">
            <div class="analysis-section-head">
              <div class="analysis-section-title-group">
                <button type="button" class="analysis-collapse-toggle" data-action="toggle-main-chart" aria-expanded="true" aria-controls="main-chart-body" aria-label="Replier le graphique brut" title="Replier le graphique brut">
                  <span class="analysis-collapse-icon" aria-hidden="true">−</span>
                  <span class="analysis-section-title">Graphique brut</span>
                </button>
              </div>
              <div class="analysis-actions">
                <div class="btn-group chart-actions">
                  <button type="button" class="btn icon-btn" data-action="zoom-out" title="Dézoomer">−</button>
                  <button type="button" class="btn icon-btn" data-action="zoom-in" title="Zoomer">+</button>
                  <button type="button" class="btn small" data-action="zoom-reset" title="Vue complète (double-clic sur le graphique)">Vue complète</button>
                </div>
              </div>
            </div>
            <div class="analysis-section-body" id="main-chart-body" data-main-chart-body>
              <div class="chart-layout">
                <div class="chart-main">
                  <div class="chart-wrap" data-chart-wrap></div>
                  <div class="chart-hint">Molette : zoom synchronisé (graphiques, audio, mesures, carte) · glisser : déplacer · clic : positionner la lecture · clic droit sur une courbe : la masquer · double-clic : vue complète</div>
                </div>
                <aside class="param-sidebar">
                  <div class="param-chips" data-param-chips></div>
                </aside>
              </div>
            </div>
          </section>
          <section class="analysis-section hidden" data-unit-charts-panel>
            <div class="analysis-section-head">
              <div class="analysis-section-title-group">
                <button type="button" class="analysis-collapse-toggle" data-action="toggle-unit-charts" aria-expanded="true" aria-controls="unit-charts-grid" aria-label="Replier les graphiques par unité" title="Replier les graphiques par unité">
                  <span class="analysis-collapse-icon" data-unit-charts-toggle-icon aria-hidden="true">−</span>
                  <span class="analysis-section-title">Graphiques par unité</span>
                </button>
              </div>
            </div>
            <div class="analysis-section-body">
              <span class="unit-charts-sub">Une échelle par unité · curseur synchronisé · clic droit sur une courbe : la masquer</span>
              <div class="unit-charts-grid" id="unit-charts-grid" data-unit-charts-grid></div>
            </div>
          </section>
        </div>
      </section>
      <section class="panel audio-panel">
        <div class="panel-head audio-head">
          <button type="button" class="panel-collapse-toggle" data-action="toggle-panel" data-panel="audio" aria-expanded="true" aria-label="Replier Audio" title="Replier Audio">
            <span class="analysis-collapse-icon" aria-hidden="true">−</span>
            <h3>Audio</h3>
          </button>
        </div>
        <div class="audio-layout" data-panel-body="audio">
          <div class="audio-main">
            <div class="waveform-wrap" data-waveform-wrap></div>
          </div>
          <aside class="param-sidebar audio-sidebar">
            <div class="transport-options">
              <label class="field-inline">Volume
                <input type="range" data-volume min="0" max="1" step="0.05" value="1" />
              </label>
            </div>
            <div class="time-readouts">
              <div class="time-line"><span class="time-label">Audio</span><span class="time-value mono" data-time-audio>—</span></div>
            </div>
          </aside>
        </div>
      </section>
      <section class="panel gps-panel hidden" data-gps-panel>
        <div class="panel-head gps-head">
          <button type="button" class="panel-collapse-toggle" data-action="toggle-panel" data-panel="gps" aria-expanded="true" aria-label="Replier GPS" title="Replier GPS">
            <span class="analysis-collapse-icon" aria-hidden="true">−</span>
            <h3>GPS</h3>
          </button>
          <div class="analysis-actions">
            <button type="button" class="btn small" data-action="change-gpx" title="Importer ou remplacer le fichier GPX">Changer le GPX</button>
          </div>
        </div>
        <div class="gps-main" data-panel-body="gps">
          <div class="gps-map-wrap" data-gps-map-wrap></div>
          <div class="gps-under">
            <div class="gps-readouts">
              <span class="gps-readout"><span class="gps-readout-label">Position</span> <span class="mono" data-gps-position>—</span></span>
              <span class="gps-readout"><span class="gps-readout-label">Altitude</span> <span class="mono" data-gps-elevation>—</span></span>
              <span class="gps-readout"><span class="gps-readout-label">Distance parcourue</span> <span class="mono" data-gps-distance>—</span></span>
              <span class="gps-readout"><span class="gps-readout-label">Fenêtre</span> <span class="mono" data-gps-window>Vue complète</span></span>
            </div>
            <div class="gps-legend">
              <span><span class="gps-flag gps-flag-start"></span> Départ</span>
              <span><span class="gps-flag gps-flag-finish"></span> Arrivée</span>
              <span><span class="gps-dot"></span> Position</span>
            </div>
          </div>
        </div>
      </section>
      <section class="panel sync-panel hidden" data-sync-panel>
        <div class="panel-head sync-panel-head">
          <div class="sync-head-main">
            <button type="button" class="panel-collapse-toggle" data-action="toggle-panel" data-panel="sync" aria-expanded="true" aria-label="Replier Synchronisation" title="Replier Synchronisation">
              <span class="analysis-collapse-icon" aria-hidden="true">−</span>
              <h3>Synchronisation</h3>
            </button>
            <span class="sync-sub">Audio ↔ CSV · GPS ↔ CSV</span>
          </div>
          <div class="analysis-actions">
            <button type="button" class="btn small" data-action="export-sync" disabled title="Enregistre un fichier .sync.json contenant les calages audio et GPS">Export Synchronisation</button>
          </div>
        </div>
        <div class="sync-body" data-panel-body="sync">
          <section class="sync-section" data-audio-sync-section>
            <div class="analysis-section-head">
              <div class="analysis-section-title-group">
                <button type="button" class="analysis-collapse-toggle" data-action="toggle-audio-sync" aria-expanded="true" aria-controls="sync-audio-body" aria-label="Replier Synchro Data – Audio" title="Replier Synchro Data – Audio">
                  <span class="analysis-collapse-icon" aria-hidden="true">−</span>
                  <span class="analysis-section-title">Synchro Data – Audio</span>
                </button>
              </div>
            </div>
            <div class="analysis-section-body" id="sync-audio-body">
              <div class="sync-controls">
                <button type="button" class="btn small" data-nudge="-1000">−1 s</button>
                <button type="button" class="btn small" data-nudge="-100">−100 ms</button>
                <button type="button" class="btn small" data-nudge="-10">−10 ms</button>
                <label class="offset-field">Offset
                  <input type="text" inputmode="decimal" data-offset-input value="0" aria-label="Offset audio en millisecondes" />
                  <span>ms</span>
                </label>
                <button type="button" class="btn small" data-nudge="10">+10 ms</button>
                <button type="button" class="btn small" data-nudge="100">+100 ms</button>
                <button type="button" class="btn small" data-nudge="1000">+1 s</button>
                <button type="button" class="btn small" data-action="reset-offset" title="Remet l'offset à 0">0</button>
              </div>
              <div class="sync-hint" data-sync-hint></div>
            </div>
          </section>
          <section class="sync-section" data-gps-sync-section>
            <div class="analysis-section-head">
              <div class="analysis-section-title-group">
                <button type="button" class="analysis-collapse-toggle" data-action="toggle-gps-sync" aria-expanded="true" aria-controls="sync-gps-body" aria-label="Replier Synchro Data – GPS" title="Replier Synchro Data – GPS">
                  <span class="analysis-collapse-icon" aria-hidden="true">−</span>
                  <span class="analysis-section-title">Synchro Data – GPS</span>
                </button>
              </div>
            </div>
            <div class="analysis-section-body" id="sync-gps-body">
              <div class="sync-controls">
                <button type="button" class="btn small" data-gpx-nudge="-1000">−1 s</button>
                <button type="button" class="btn small" data-gpx-nudge="-100">−100 ms</button>
                <button type="button" class="btn small" data-gpx-nudge="-10">−10 ms</button>
                <label class="offset-field">Offset
                  <input type="text" inputmode="decimal" data-gpx-offset-input value="0" aria-label="Offset GPS en millisecondes" />
                  <span>ms</span>
                </label>
                <button type="button" class="btn small" data-gpx-nudge="10">+10 ms</button>
                <button type="button" class="btn small" data-gpx-nudge="100">+100 ms</button>
                <button type="button" class="btn small" data-gpx-nudge="1000">+1 s</button>
                <button type="button" class="btn small" data-action="reset-gpx-offset" title="Remet l'offset GPS à 0">0</button>
              </div>
              <div class="sync-hint" data-gps-hint></div>
            </div>
          </section>
        </div>
      </section>
      <section class="panel playback-panel">
        <div class="panel-head playback-head">
          <button type="button" class="panel-collapse-toggle" data-action="toggle-panel" data-panel="playback" aria-expanded="true" aria-label="Replier Lecture" title="Replier Lecture">
            <span class="analysis-collapse-icon" aria-hidden="true">−</span>
            <h3>Lecture</h3>
          </button>
        </div>
        <div class="playback-body" data-panel-body="playback">
          <div class="playback-controls">
            <div class="transport-buttons" role="group" aria-label="Commandes de lecture">
              <button type="button" class="btn icon-btn" data-action="play-restart" title="Retour au début" aria-label="Retour au début">${ICONS.replay}</button>
              <button type="button" class="btn icon-btn" data-action="play-back" title="Reculer de 5 s (Maj + ←)" aria-label="Reculer de 5 secondes">${ICONS.rewind}</button>
              <button type="button" class="play-btn" data-action="play" title="Lecture / pause (Espace)" disabled>${ICONS.play}</button>
              <button type="button" class="btn icon-btn" data-action="play-forward" title="Avancer de 5 s (Maj + →)" aria-label="Avancer de 5 secondes">${ICONS.forward}</button>
            </div>
            <div class="sync-controls">
              <label class="field-inline sync-field">Vitesse
                <select data-rate>
                  <option value="0.5">0,5×</option>
                  <option value="0.75">0,75×</option>
                  <option value="1" selected>1×</option>
                  <option value="1.25">1,25×</option>
                  <option value="1.5">1,5×</option>
                  <option value="2">2×</option>
                </select>
              </label>
              <label class="check-inline"><input type="checkbox" data-follow checked /> Suivre le tableau</label>
            </div>
          </div>
          <div class="sync-hint" data-playback-hint>Lecture sur le temps relatif des mesures. Chargez un fichier audio pour activer la synchronisation audio ↔ CSV.</div>
        </div>
      </section>
      <section class="panel analysis-panel">
        <div class="panel-head analysis-head">
          <button type="button" class="panel-collapse-toggle" data-action="toggle-panel" data-panel="analysis" aria-expanded="true" aria-label="Replier Analyse" title="Replier Analyse">
            <span class="analysis-collapse-icon" aria-hidden="true">−</span>
            <h3>Analyse</h3>
          </button>
          <div class="analysis-actions">
            <button type="button" class="btn small primary" data-action="analyse" disabled title="Lancer la transcription puis l’interprétation">Analyser</button>
            <button type="button" class="btn small" data-action="export-pdf" disabled title="Choisir le contenu et générer le rapport PDF">Rapport PDF</button>
          </div>
        </div>
        <div class="analysis-body" data-panel-body="analysis">
          <section class="analysis-section">
            <div class="analysis-section-head">
              <div class="analysis-section-title-group">
                <button type="button" class="analysis-collapse-toggle" data-action="toggle-transcript" aria-expanded="false" aria-controls="analysis-transcript-body" aria-label="Déplier la section Transcription" title="Déplier la section Transcription">
                  <span class="analysis-collapse-icon" aria-hidden="true">+</span>
                  <span class="analysis-section-title">Transcription</span>
                </button>
              </div>
              <div class="analysis-actions">
                <label class="analysis-model">Qualité
                  <select data-transcribe-model aria-label="Qualité du modèle de transcription">
                    <option value="Xenova/whisper-tiny">Rapide (tiny)</option>
                    <option value="Xenova/whisper-base" selected>Équilibré (base)</option>
                    <option value="Xenova/whisper-small">Précis (small)</option>
                  </select>
                </label>
                <button type="button" class="btn small primary" data-action="transcribe" disabled title="Transcrire le fichier audio localement avec Whisper">Transcrire</button>
                <button type="button" class="btn small" data-action="export-transcript" disabled title="Exporter le transcript à côté des fichiers CSV et audio">Export Transcription</button>
              </div>
            </div>
            <div class="analysis-section-body hidden" id="analysis-transcript-body" data-transcript-body>
              <div class="analysis-status-row">
                <div class="analysis-status" data-transcript-status>Chargez un fichier audio pour lancer la transcription.</div>
                <div class="transcript-progress hidden" data-transcript-progress role="progressbar" aria-label="Progression de la transcription" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">
                  <div class="transcript-progress-track"><div class="transcript-progress-bar" data-transcript-progress-bar></div></div>
                  <span class="transcript-progress-label mono" data-transcript-progress-label>0 %</span>
                </div>
              </div>
              <div class="transcript-search-wrap hidden" data-transcript-search-wrap>
                <input type="search" class="transcript-search" data-transcript-search placeholder="Rechercher dans le transcript…" aria-label="Rechercher dans le transcript" />
                <span class="transcript-search-count" data-transcript-search-count></span>
              </div>
              <div class="transcript hidden" data-transcript aria-label="Transcript par séquence"></div>
            </div>
          </section>
          <section class="analysis-section">
            <div class="analysis-section-head">
              <div class="analysis-section-title-group">
                <button type="button" class="analysis-collapse-toggle" data-action="toggle-interpretation" aria-expanded="false" aria-controls="analysis-interpretation-body" aria-label="Déplier la section Interprétation" title="Déplier la section Interprétation">
                  <span class="analysis-collapse-icon" aria-hidden="true">+</span>
                  <span class="analysis-section-title">Interprétation</span>
                </button>
              </div>
              <div class="analysis-actions">
                <button type="button" class="btn small primary" data-action="interpret" disabled title="Interpréter le test à partir des données et du transcript">Interpréter</button>
                <button type="button" class="btn small" data-action="interpret-ai" disabled title="Analyse locale par IA (Qwen2.5 1.5B téléchargé à la demande)">Analyse IA</button>
                <button type="button" class="btn small" data-action="export-interpretation" disabled title="Exporter le rapport d’interprétation">Export Interprétation</button>
              </div>
            </div>
            <div class="analysis-section-body hidden" id="analysis-interpretation-body" data-interpretation-body>
              <div class="analysis-status-row">
                <div class="analysis-status hidden" data-interpretation-status></div>
                <div class="transcript-progress hidden" data-ai-progress role="progressbar" aria-label="Progression de l’analyse IA" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">
                  <div class="transcript-progress-track"><div class="transcript-progress-bar" data-ai-progress-bar></div></div>
                  <span class="transcript-progress-label mono" data-ai-progress-label>0 %</span>
                </div>
              </div>
              <div class="interpretation-wrap hidden" data-interpretation-wrap>
                <div class="interpretation-hint">Cliquez sur une ligne horodatée du rapport ou sur une carte ci-dessous pour positionner la lecture et la carte GPS.</div>
                <div class="interpretation-synthesis hidden" data-interpretation-synthesis></div>
                <textarea class="interpretation-report" data-interpretation rows="4" spellcheck="false" aria-label="Interprétation éditable" title="Cliquez sur une ligne horodatée pour positionner la lecture et la carte GPS"></textarea>
              </div>
            </div>
          </section>
        </div>
      </section>
      <section class="panel table-panel">
        <div class="panel-head table-head">
          <div class="table-head-title">
            <button type="button" class="panel-collapse-toggle" data-action="toggle-panel" data-panel="measures" aria-expanded="true" aria-label="Replier Mesures" title="Replier Mesures">
              <span class="analysis-collapse-icon" aria-hidden="true">−</span>
              <h3>Mesures</h3>
            </button>
            <span class="filter-scope-note" title="Les filtres du tableau s’appliquent aux courbes calculées des graphiques par unité ; les courbes brutes restent complètes">Les filtres s’appliquent aux courbes calculées</span>
            <div class="table-zoom-controls" role="group" aria-label="Zoom temporel synchronisé">
              <button type="button" class="btn icon-btn" data-action="zoom-out" title="Dézoomer (mesures, graphiques, audio, carte)" aria-label="Dézoomer">−</button>
              <button type="button" class="btn icon-btn" data-action="zoom-in" title="Zoomer (mesures, graphiques, audio, carte)" aria-label="Zoomer">+</button>
              <button type="button" class="btn small" data-action="zoom-reset" title="Vue complète synchronisée (mesures, graphiques, audio, carte)">Vue complète</button>
              <span class="table-window-label mono" data-table-window-label>Vue complète</span>
            </div>
          </div>
          <div class="table-head-right">
            <div class="measure-search">
              <input type="search" data-series-search placeholder="Rechercher dans les lignes…" aria-label="Rechercher dans les lignes" />
            </div>
            <button type="button" class="btn small hidden" data-action="cancel-selection" title="Quitter le mode sélection">Annuler</button>
            <button type="button" class="btn small danger hidden" data-action="delete-selected" title="Supprimer les mesures sélectionnées de l’affichage">Supprimer</button>
            <button type="button" class="btn small" data-action="export-filtered" disabled title="Exporter uniquement les mesures affichées après filtres">Export Mesures (filtrées)</button>
            <button type="button" class="btn small" data-action="export-csv" title="Exporter toutes les lignes et colonnes en CSV">Export Mesures</button>
          </div>
        </div>
        <div class="measure-body" data-panel-body="measures">
        <div class="active-filters hidden" data-active-filters></div>
        <div class="table-scroll" data-table-scroll>
          <div class="table-row table-header-row" data-table-header>
            <div class="select-cell"><input type="checkbox" class="select-all-input" title="Tout sélectionner" aria-label="Tout sélectionner les lignes affichées" /></div>
            <div>Temps relatif</div><div>Horodatage</div>
            <div><span class="table-header-label">ECU <span class="label-lower">(0x)</span></span><button type="button" class="header-filter-btn" data-filter-button="ecu" title="Filtrer par ECU (0x)" aria-label="Filtrer par ECU (0x)">▾</button></div>
            <div>Nom ECU</div>
            <div><span class="table-header-label">DID <span class="label-lower">(0x)</span></span><button type="button" class="header-filter-btn" data-filter-button="did" title="Filtrer par DID (0x)" aria-label="Filtrer par DID (0x)">▾</button></div>
            <div><span class="table-header-label">Nom DID</span><button type="button" class="header-filter-btn" data-filter-button="parameterKey" title="Filtrer par nom DID" aria-label="Filtrer par nom DID">▾</button></div>
            <div><span class="table-header-label">Data brute <span class="label-lower">(0x)</span></span><button type="button" class="header-filter-btn" data-filter-button="hex" title="Filtrer par data brute (0x)" aria-label="Filtrer par data brute (0x)">▾</button></div>
            <div><span class="table-header-label">Data brute <span class="label-lower">(0d)</span></span><button type="button" class="header-filter-btn" data-filter-button="rawValue" title="Filtrer par data brute (0d)" aria-label="Filtrer par data brute (0d)">▾</button></div>
            <div class="formula-header" data-formula-help>Formule</div>
            <div><span class="table-header-label">Data calculé</span><button type="button" class="header-filter-btn" data-filter-button="computed" title="Filtrer par data calculé" aria-label="Filtrer par data calculé">▾</button></div>
            <div><span class="table-header-label">Unité</span><button type="button" class="header-filter-btn" data-filter-button="unit" title="Filtrer par unité" aria-label="Filtrer par unité">▾</button></div>
          </div>
          <div class="table-spacer" data-table-spacer>
            <div class="table-rows" data-table-rows></div>
          </div>
        </div>
        </div>
      </section>
      <div class="formula-tooltip hidden" data-formula-tooltip></div>
      <datalist id="formula-presets">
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
      <div class="filter-popover hidden" data-filter-popover>
        <div class="filter-popover-head">
          <span class="filter-popover-title" data-popover-title></span>
          <button type="button" class="btn small icon-btn" data-popover-close title="Fermer" aria-label="Fermer">${ICONS.close}</button>
        </div>
        <div class="filter-popover-search" data-popover-search-wrap><input type="search" data-popover-search placeholder="Rechercher une valeur…" /></div>
        <label class="filter-option filter-select-all"><input type="checkbox" data-filter-select-all /><span>Tout sélectionner</span></label>
        <div class="filter-popover-list" data-popover-list></div>
        <div class="filter-popover-foot">
          <button type="button" class="btn small" data-popover-clear>Effacer</button>
          <span class="filter-popover-spacer"></span>
          <button type="button" class="btn small" data-popover-cancel>Annuler</button>
          <button type="button" class="btn small primary" data-popover-ok>OK</button>
        </div>
      </div>
      <div class="modal-overlay hidden" data-delete-dialog>
        <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="delete-dialog-title">
          <div class="modal-head">
            <h3 id="delete-dialog-title">Supprimer la ligne</h3>
            <button type="button" class="btn icon-btn" data-dialog-close title="Fermer" aria-label="Fermer">${ICONS.close}</button>
          </div>
          <div class="modal-body" data-dialog-body></div>
          <div class="modal-actions">
            <button type="button" class="btn" data-dialog-cancel>Annuler</button>
            <button type="button" class="btn danger" data-dialog-confirm>Supprimer la ligne</button>
          </div>
        </div>
      </div>
      <div class="modal-overlay hidden" data-pdf-dialog>
        <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="pdf-dialog-title">
          <div class="modal-head">
            <h3 id="pdf-dialog-title">Contenu du rapport PDF</h3>
            <button type="button" class="btn icon-btn" data-pdf-dialog-close title="Fermer" aria-label="Fermer">${ICONS.close}</button>
          </div>
          <div class="modal-body">
            <div class="pdf-options">
              <label class="pdf-option">
                <input type="checkbox" data-pdf-option="charts" checked />
                <span><strong>Graphiques</strong><small data-pdf-hint="Graphique principal, graphiques par unité et onde audio">Graphique principal, graphiques par unité et onde audio</small></span>
              </label>
              <label class="pdf-option">
                <input type="checkbox" data-pdf-option="gps" checked />
                <span><strong>GPS</strong><small data-pdf-hint="Trajet, drapeaux départ/arrivée, distance et durée">Trajet, drapeaux départ/arrivée, distance et durée</small></span>
              </label>
              <label class="pdf-option">
                <input type="checkbox" data-pdf-option="transcript" checked />
                <span><strong>Transcription</strong><small data-pdf-hint="Texte du transcript synchronisé">Texte du transcript synchronisé</small></span>
              </label>
              <label class="pdf-option">
                <input type="checkbox" data-pdf-option="interpretation" checked />
                <span><strong>Interprétation</strong><small data-pdf-hint="Rapport d’interprétation rédigé">Rapport d’interprétation rédigé</small></span>
              </label>
              <label class="pdf-option">
                <input type="checkbox" data-pdf-option="measures" checked />
                <span><strong>Mesures</strong><small data-pdf-hint="Synthèse des données, valeurs moyennes et chronologie des changements">Synthèse des données, valeurs moyennes et chronologie des changements</small></span>
              </label>
            </div>
            <div class="dialog-note" data-pdf-options-note></div>
          </div>
          <div class="modal-actions">
            <button type="button" class="btn" data-pdf-dialog-cancel>Annuler</button>
            <button type="button" class="btn primary" data-pdf-dialog-confirm>Générer le PDF</button>
          </div>
        </div>
      </div>
  `;
}
