# EV Data Viewer

Application web locale pour lire et analyser les fichiers générés par **EV Data**
(captures OBD UDS `0x22`) :

- **capture simple** : évènements de connexion et requêtes UDS ;
- **capture continue** : CSV série + fichier audio et/ou trace GPS GPX associés, avec
  lecture synchronisée.

Traitement **100 % local dans le navigateur** : aucun fichier n'est envoyé sur Internet.
Seul le fond de carte routier du bloc GPS charge des tuiles OpenStreetMap en ligne ;
sans réseau, le trajet s'affiche automatiquement sur le quadrillage local.

## Format reconnu

### Format unifié EV Data

Séparateur `;`, BOM UTF-8, 12 colonnes :

`horodatage;evenement;nom_calculateur;adresse_ecu;did;nom_parametre;nrc;duree_ms;trame_envoyee;trame_recue;message;data`

- Fichier contenant des lignes `evenement = lecture_continue` → **capture continue**
  (les autres évènements sont ignorés avec un avertissement). La courbe et la valeur
  brute sont calculées **uniquement depuis `data`** (hexadécimal, un ou plusieurs
  octets), sans reconstruction depuis `trame_recue`. Les lignes sans `data`
  (ex. `NO DATA`, réponse négative) restent présentes dans le tableau avec la valeur
  `—` et forment un trou sur la courbe.
- Fichier sans `lecture_continue` (connexion, requêtes UDS, erreurs…) → **capture
  simple** : le tableau affiche les colonnes `Paramètre` et `Data` du format unifié.
- Horodatage ISO 8601 avec fuseau et fraction de seconde variable (`.45` = 450 ms) ;
  plusieurs paramètres possibles (`adresse_ecu` + `did`).
- **Nouveau standard** : `adresse_ecu` sans préfixe `0x` (`DA`), `did` en octets
  espacés (`02 D2`, `01 38`) et `trame_envoyee` / `trame_recue` en octets séparés
  (`22 02 D2`, `62 02 D2 00`). L'ancien format (`0xDA`, `02D2`, `22 02D2`) reste
  accepté à l'import et normalisé automatiquement.
- Le format d'export CSV (`…_export.csv`) reprend ces 12 colonnes au nouveau standard
  et ajoute `formule`, `valeur_calculee` et `unite` ; il est directement réimportable.
- Les anciens formats (6 colonnes `valeur_brute/trame_brute` et 12 colonnes avec
  `requete/resultat`) ne sont plus supportés.

### Audio — `…_OBDCaptureAudio.m4a` (ou MP3 / WAV / OGG / FLAC…)

Le fichier audio est associé au CSV continu ; son onde est décodée via Web Audio.

### GPS — `…_Continue.gpx` (GPX 1.1 standard)

Le fichier GPX est nommé comme le CSV continu avec l'extension `.gpx` (par exemple
`20261229-175116_Continue.gpx` pour `20261229-175116_Continue.csv`). Il est importé
séparément (bouton **Importer**, glisser-déposer ou bouton **Changer le GPX**) et
associé au CSV affiché. Les points horodatés (`<trkpt><time>…</time>`) sont lus en
UTC et alignés sur les horodatages du CSV ; les `<trkseg>` multiples ne sont pas
reliés entre eux.

## Fonctionnalités

### Capture continue

- Graphique temporel Canvas multi-paramètres avec zoom molette, déplacement par
  glisser, double-clic pour la vue complète, survol avec valeurs et trames.
- **Zoom temporel synchronisé** : la même fenêtre visible s'applique aux
  graphiques (brut et par unité), à l'onde audio, au tableau des mesures et à
  la carte GPS. On peut zoomer depuis n'importe lequel :
  - graphiques : molette, glisser, double-clic ou boutons `−` / `+` / `Vue complète` ;
  - audio : molette sur l'onde (zoom centré sous le curseur), glisser pour
    déplacer, clic pour la lecture, double-clic pour la vue complète ;
  - carte GPS : glisser pour déplacer la carte librement (sans changer la
    lecture), molette pour zoomer temporairement autour du point survolé,
    clic sur le trajet pour la lecture, double-clic pour la vue complète ; la
    carte se recadre automatiquement sur l'emprise du trajet correspondant à la
    fenêtre temporelle visible (tout déplacement manuel est réinitialisé au
    prochain zoom ou double-clic) ;
  - mesures : boutons `−` / `+` / `Vue complète` dans l'en-tête du panneau,
    le tableau n'affichant que les mesures de la fenêtre visible (les filtres
    de colonnes restent appliqués aux graphiques).
- Échelle en valeurs réelles (bornes communes aux courbes affichées), sans
  normalisation en pourcentage ; cases **brut** / **calc** par paramètre. Les
  échelles Y utilise une plage robuste par courbe : les valeurs extrêmes
  isolées (sentinelles, trames corrompues, pics uniques) n'écrasent plus la
  courbe, tout en restant intactes dans le tableau et les info-bulles. Les
  `data` composés uniquement d'octets `FF` sont exclus de l'échelle Y, et les
  courbes calculées comportant peu de points (dont un seul) affichent des
  marqueurs pour rester visibles.
- **Panneau Graphiques** : il regroupe deux sous-sections repliables avec un
  bouton `+` / `−` devant leur titre, comme **Analyse** : **Graphique brut**
  (graphique principal, zoom et sélecteur de paramètres) et **Graphiques par
  unité** (deux colonnes sur écran large). Le graphique brut n'affiche que les
  valeurs brutes ; les courbes **calculées** sont tracées uniquement dans un
  graphique par unité (`V`, `A`, `%`, **Sans unité**…), avec sa propre échelle Y
  et l'unité rappelée une seule fois dans l'en-tête du graphique. Un graphique
  d'unité est ajouté dès qu'une courbe calculée est sélectionnée, même si une
  seule unité est présente. Les valeurs brutes ne sont pas réparties par unité
  et restent uniquement sur le graphique brut. Le curseur de lecture, le
  survol, le clic de positionnement ainsi que le zoom et le déplacement de la
  fenêtre temporelle sont synchronisés sur tous les graphiques ; chaque
  graphique dispose sur son bord droit d'un sélecteur compact à cases à cocher
  (`ECU-DID`) avec ascenseur et case « Tout » pour masquer ou afficher ses
  courbes ; l'état replié/déplié de la sous-section par unité est mémorisé et
  chaque graphique d'unité peut aussi être replié individuellement avec le
  bouton `+` / `−` placé devant son titre.
- **Transcription et interprétation** : le rapport d'interprétation éditable est
  affiché en texte intégral (tous les paramètres, un tableau texte aligné des
  valeurs moyennes analogiques avec en-têtes de colonnes, tous les changements
  et toutes les annonces sans troncature) ; les volets **Transcription** et
  **Interprétation** se replient et se déplient avec le bouton `+` / `−` placé
  devant leur titre. Ils sont repliés par défaut et s'ouvrent automatiquement
  lorsqu'un transcript ou une interprétation est généré ou importé. Pendant la
  transcription locale Whisper, une **barre de progression avec pourcentage**
  s'affiche juste à côté du statut « Transcription en cours… » : pourcentage de
  téléchargement du modèle puis progression de la transcription calculée à
  partir de la durée audio et des horodatages des segments Whisper (état
  indéterminé animé tant que le pourcentage n'est pas disponible). Dans la
  transcription, une croix `×` en fin de séquence (visible au survol) supprime
  la ligne complète, horodatage compris, sans confirmation ; l'export et
  l'interprétation tiennent compte de cette suppression.
- **Interprétation avancée** (100 % locale, sans appel réseau) : détection des
  annonces négatives (« je n'allume pas ») et du futur, normalisation du texte
  et des nombres en lettres, appariement global par score avec niveau de
  **confiance** (élevée/moyenne/faible), fenêtre de corrélation adaptative
  (5 à 15 s selon la cadence des mesures), anti-rebond des oscillations
  inférieures à 1 s, dictionnaire d'objets intégré (warning → feux de détresse,
  clim, chauffage, essuie-glace, phares, freins, portes, batterie, vitesse…)
  complétable dans **Outils → Dictionnaire d'objets pour l'interprétation**, consignes numériques
  (« monte à 3 ») et ordre des actions d'un même segment. Le rapport ajoute les
  **états et durées**, les **effets sur les paramètres analogiques**
  (moyenne 5 s avant / 10 s après), les **latences de réaction** (min/médiane/
  max global et par type), la **synthèse des associations** en tableau, les
  **vérifications de cohérence** (plages capture/GPX, offsets audio/GPS,
  transitions ignorées, confiance faible, éléments inexpliqués) et une
  **synthèse en langage naturel** déterministe. L'interprétation intègre le
  **trajet GPS** lorsqu'un GPX synchronisé est chargé (distance, durée,
  vitesses, altitude, arrêts détectés, coordonnées départ/arrivée, décalage de
  synchronisation) et qualifie le mouvement à chaque annonce (« à l'arrêt » ou
  « en roulant à X km/h ») avec position interpolée. Une **synthèse cliquable**
  (cartes colorées par confiance, éléments non expliqués) et le clic sur une
  ligne horodatée du rapport positionnent la lecture et la carte GPS.
- **Rapport PDF** : le bouton ouvre une fenêtre permettant de choisir les
  éléments inclus : **Graphiques** (graphique principal des valeurs brutes,
  graphiques par unité et onde audio), **GPS** (trajet, drapeaux
  départ/arrivée, distance et durée, uniquement si un GPX est chargé),
  **Transcription**, **Interprétation** et **Mesures** (synthèse des données,
  valeurs moyennes et chronologie des changements). Les sections **Véhicule**,
  **Fichiers analysés** et **Calculateurs concernés** restent toujours incluses. Le rapport
  ajoute une annexe **D – Trajet GPS** lorsque l’option GPS est cochée : elle
  reprend la carte avec son **fond de carte routier OpenStreetMap** (capture en
  thème clair, haute résolution) et les repères départ/arrivée/position, ou à
  défaut le tracé vectoriel avec quadrillage local si le fond de carte n’est pas
  disponible ; les options sans contenu disponible (GPS sans GPX, Transcription
  sans transcript) sont désactivées.
- **Curseurs** : le curseur bleu sert à la lecture et à la synchronisation
  (graphiques, audio, carte GPS). Deux curseurs fixes gris de type oscilloscope
  (**A** pointillé court, **B** tiret-point) sont affichés sur les graphiques,
  l’onde audio et la carte GPS (marqueurs A/B) ; ils se déplacent par glisser
  sur leur ligne comme le curseur bleu, indépendamment de lui et sans curseur
  accroché à la souris ; une info-bulle s’affiche uniquement pendant le
  déplacement d’un curseur : valeur temporelle et valeurs des courbes pour V1/V2,
  valeur Y pour H1/H2. L’encadré **Curseurs** dans l’en-tête Graphiques contient
  les cases **H1**, **H2**, **V1** et **V2** ; H1/H2 sont des curseurs
  horizontaux propres à chaque graphique, déplaçables verticalement et
  indépendants l’un de l’autre. Aucune info-bulle n’est affichée au simple
  survol de la souris sur les graphiques.
- **Masquage de courbe** : un clic droit sur le tracé d'une courbe (graphique
  principal ou graphique par unité) la désélectionne, comme un clic droit sur sa
  ligne dans le sélecteur du graphique par unité ; la case correspondante est
  décochée.
- Tableau virtuel (jusqu'à 100 000 lignes) avec filtres type Excel (y compris sur
  la colonne **Unité**) : une flèche dans
  l'en-tête des colonnes (ECU, DID, Paramètre, Valeur brute, Hex, Trame brute, Valeur
  calculée) ouvre un menu avec recherche, « Tout sélectionner », cases à cocher et
  boutons OK / Annuler / Effacer ; les filtres actifs et leurs valeurs multiples sont
  affichés dans une barre au-dessus du tableau ; colonnes valeur brute décimale /
  hex / trame. Les filtres actifs s'appliquent aussi aux graphiques (principal
  et par unité) : les courbes brutes du graphique principal restent complètes,
  seules les courbes calculées des graphiques par unité sont restreintes aux
  lignes visibles (échelles Y recalculées en conséquence). Une mention dans l'en-tête
  **Mesures** et dans la barre des filtres actifs le rappelle à l'utilisateur.
  Le bouton **Retirer tous les filtres**, placé dans la barre des filtres
  actifs juste avant la mention, les efface tous en une fois.
- Champ **Recherche** générique dans l’en-tête **Mesures** : filtre les lignes sur
  l’ensemble des colonnes affichées (texte, ECU, DID, valeurs, formule, unité…),
  combiné aux filtres par colonne et pris en compte par l’export filtré et les
  courbes.
- Colonnes du tableau **Mesures** : largeurs redimensionnables (poignée sur le
  bord droit de l’en-tête), réordonnables par glisser-déposer sur l’en-tête, et
  masquables par clic droit sur l’en-tête (**Masquer la colonne** / **Afficher
  toutes les colonnes masquées**). L’ordre, le masquage et les largeurs n’impactent
  pas l’export.
- Bouton **Export** (avant le compteur) : télécharge toutes les lignes et colonnes
  du tableau en CSV (`<nom-import>_export.csv`, séparateur `;`, BOM UTF-8), avec
  formule, valeur calculée et unité. Ce fichier est directement réimportable dans
  l'application (les formules et unités qu'il contient sont restaurées).
- Clic droit sur une ligne : boîte de dialogue permettant de supprimer la mesure
  de l'affichage (tableau, graphique, filtres et calculs ; les fichiers importés ne
  sont pas modifiés et recharger le CSV restaure les lignes supprimées).
- Colonne **Unité** éditable à la fin du tableau, mémorisée par couple ECU/DID.
- Colonnes **Formule** et **Valeur calculée** : la formule saisie s'applique à tout
  le **couple ECU + DID** (`DA/02D2` et `DB/02D2` sont indépendants) et est mémorisée
  dans le navigateur. L'aide de la formule (variables, opérateurs, fonctions,
  exemples) s'affiche au survol du titre de colonne **Formule**. Le tableau des
  paramètres à droite du graphique propose deux cases **Brut** (trait plein) et
  **Calc** (trait pointillé) pour afficher la valeur brute, la valeur calculée, ou
  les deux ; le choix est mémorisé. Variables : `raw`
  (valeur brute décimale) et `hex` (même valeur en hexadécimal) ; opérateurs
  `+ - * / % ** & | ^ << >> ~`, parenthèses, littéraux `0x…`, fonctions `abs`,
  `round(x[, n])`, `floor`, `ceil`, `trunc`, `sqrt`, `sign`, `min`, `max`,
  `clamp(x, min, max)`, `pow`, `byte(n)` ou `raw(n)` (octet `n` de `data`, 0 = premier octet),
  `signed8(x)`, `signed16(x)`, `signed32(x)`, `float32(b0, b1, b2, b3)`. Exemples : `(raw - 300) * 0.01`,
  `(hex >> 8) & 0xFF`, `round(raw / 10, 1)`, `byte(1) * 0.4`. Une formule invalide
  affiche `Erreur` avec le détail au survol ; une ligne sans valeur brute affiche `—`.
- Ligne courante surlignée pendant la lecture, défilement automatique optionnel
  (« Suivre le tableau »).
- Statistiques : nombre de mesures, durée, paramètres/ECU, cadence, audio, offset.

### Audio et synchronisation

- **Panneau Synchronisation** commun à l'audio et au GPS, placé juste avant
  **Lecture**, avec deux sous-blocs repliables (`+` / `−` devant leur titre)
  affichés uniquement si le fichier correspondant est chargé : **Synchro Data –
  Audio** et **Synchro Data – GPS**. Le bouton **Export Synchronisation** de
  l'en-tête enregistre un unique fichier `.sync.json` contenant l'offset audio et
  l'offset GPS.
- **Lecture** : titre de panneau identique aux autres panneaux, boutons de
  transport centrés (retour au début, reculer 5 s, lecture/pause,
  avancer 5 s), vitesse et « Suivre le tableau ».
- **Panneaux repliables** : les grands panneaux **Graphiques**, **Audio**,
  **GPS**, **Synchronisation**, **Lecture**, **Analyse** et **Mesures** se
  replient individuellement avec le bouton `+` / `−` placé devant leur titre ;
  l'état replié/déplié est mémorisé dans le navigateur.
- Lecteur avec onde sonore, clic/glisser pour se déplacer, vitesse 0,5× à 2×, volume.
- Clic sur une ligne du tableau = saut audio à l'horodatage de la mesure.
- Curseur synchronisé sur le graphique et l'onde pendant la lecture.
- **Calage manuel** : offset audio en millisecondes (boutons ±10 ms / ±100 ms / ±1 s
  ou saisie directe) dans le sous-bloc **Synchro Data – Audio**.
- Offset mémorisé dans le `localStorage` pour chaque paire CSV + audio.

> **Pourquoi un calage manuel ?** À l'export, EV Data nomme le CSV et l'audio avec
> l'heure d'export (et non l'heure de début de capture). L'heure de départ réelle de
> l'enregistrement audio n'est donc pas dans les fichiers : l'offset démarre à 0
> puis s'ajuste manuellement.

Convention : `tempsAudio = tempsCSV_relatif + offset`, où `tempsCSV_relatif` est
écoulé depuis la première ligne du CSV et `offset` est la position audio (en secondes)
de cette première ligne.

L'axe temporel du graphique reste calé sur la plage du CSV : régler l'offset déplace
uniquement la bande son (l'onde glisse horizontalement), les courbes et le tableau
restent fixes.

**Procédure de calage conseillée**

1. Positionnez la lecture sur un instant repère (ligne du tableau, onde audio ou
   graphique).
2. Ajustez l'offset audio avec les boutons ±10 ms / ±100 ms / ±1 s ou la saisie
   directe jusqu'à ce que l'audio corresponde aux mesures.
3. L'offset est sauvegardé automatiquement.

**Sauvegarde de la synchronisation**

- **Automatique dans le navigateur** : l'offset est enregistré dans le `localStorage`
  dès sa modification, par empreinte du contenu CSV (nombre de lignes + premier et
  dernier horodatage) et de l'audio (taille). Recharger la même paire de fichiers dans
  le même navigateur restaure l'offset sans rien faire (même après renommage des
  fichiers).
- **Portable avec les fichiers** : le bouton **Export Synchronisation** télécharge
  un petit fichier `<nom-du-csv>.sync.json` à conserver à côté du CSV, de l'audio
  et du GPX. Il contient l'offset audio et l'offset GPS. Pour restaurer les calages,
  déposez/importez ce JSON avec les fichiers correspondants (ou après les avoir
  chargés) : chaque offset est appliqué dès que le CSV et le fichier audio/GPX
  correspondent. Le JSON est reconnu par glisser-déposer ou via **Importer**
  (`.json`). Les fichiers CSV, audio et GPX ne sont jamais modifiés.

### GPS et synchronisation

- **Infos du fichier GPX en haut** dans le bandeau commun Data / Audio / GPS : nom du
  fichier, taille, nombre de points, distance totale et durée (le bloc est cliquable
  pour changer de GPX).
- **Bloc GPS** (affiché dès qu'un fichier GPX est chargé) : carte du trajet avec
  **fond de carte routier OpenStreetMap** automatique (tuiles claires, assombries
  en thème sombre ; attribution OpenStreetMap en bas de carte), échelle métrique,
  flèche du nord, drapeau vert au départ, drapeau damier à l'arrivée, et point mobile
  représentant la position au temps courant. Si les tuiles sont indisponibles
  (hors-ligne), le trajet et les repères restent affichés sur un quadrillage
  latitude/longitude local.
- Le point GPS suit le **temps relatif maître** : il se déplace avec la lecture et les
  déplacements de la timeline, en même temps que les courbes et l'audio.
- **Zoom automatique** : lorsque la fenêtre temporelle est zoomée (depuis les
  graphiques, l'audio, le tableau ou la carte), la carte se recadre
  automatiquement sur la portion du trajet comprise dans la fenêtre ; au
  dézoom complet, elle réaffiche tout le trajet. La fenêtre active est rappelée
  dans les informations du bloc GPS.
- **Synchronisation** : les horodatages absolus du GPX sont comparés à ceux du CSV
  (`tempsGPX = tempsCSV_relatif + offset`). L'offset GPS en millisecondes se règle
  dans le sous-bloc **Synchro Data – GPS** du panneau Synchronisation (boutons
  ±10 ms / ±100 ms / ±1 s, saisie directe, remise à 0), est mémorisé dans le
  `localStorage` pour le couple CSV + GPX et est inclus dans l'export
  `.sync.json`.
- **Clic sur le trajet** : place la lecture à l'instant du point GPX le plus proche
  (même principe que le clic sur l'onde audio).
- Informations affichées : coordonnées et altitude courantes, distance parcourue
  sur la carte ; fichier GPX, taille, nombre de points, distance totale et durée
  dans le bandeau d'en-tête.
- Un GPX sans horodatage reste affiché (tracé, drapeaux) mais la synchronisation
  temporelle est désactivée.

### Capture simple

- Cartes de synthèse : entrées, requêtes UDS `0x22`, réponses positives, anomalies,
  durée moyenne, période.
- Tableau filtrable par évènement, ECU et **recherche générique** (toutes les
  colonnes, y compris message/data/formule/unité) ; colonnes `Paramètre` et
  `Data`. Colonnes masquables par clic droit sur l’en-tête et réordonnables par
  glisser-déposer, sans impact sur l’export au format unifié.
- Détail complet d'une entrée au clic (trames envoyée/reçue, NRC, data, message…).

### Panneau Outils

Le bouton **Outils** de l’en-tête regroupe cinq sections, dans cet ordre :

- **Transcription** : qualité du modèle Whisper (Rapide/Équilibré/Précis), réglage
  global repris par la section Transcription de la capture continue.
- **Interprétation** : dictionnaire d’objets pour l’interprétation.
- **Unités** : bouton **Choisir un fichier Unités** (`.json`) dont le nom
  s’affiche et reste cliquable pour rouvrir le tableau **Formules et unités** ;
  bouton **Importer les unités depuis un fichier DID** (`.csp` ou CSV de PID) ;
  le dernier fichier sélectionné est mémorisé et rechargé au démarrage ;
  bouton **Exporter la bibliothèque** placé au-dessus du tableau **Formules et
  unités**.
- **Calculateur (ECU)** : ouverture d’un fichier des calculateurs (`.txt` généré
  par OBD Scanner), affichage dans un tableau élargi sans scroll horizontal
  (nom, adresse/CAN, bus, fournisseur, version logicielle, référence pièce),
  filtres par colonne (▾), cellules éditables en cliquant dedans, bouton
  « Ajouter une ligne » (modifications enregistrées localement) et export `.txt`
  réimportable via le bouton « Choisir un fichier ECU ».
- **Générateur de fichier d’input** : choix d’un fichier primaire (type `pids-29bit.csv`),
  affichage plein écran dans un tableau filtrable colonne par colonne (filtres
  type Excel), tableau récapitulatif des calculateurs présents dans le fichier
  (colonne `ecu`) enrichi avec les informations de la section Calculateur (ECU)
  — nom, bus, fournisseur, version logicielle, référence pièce, nombre de lignes
  — dont une ou plusieurs lignes peuvent être sélectionnées pour filtrer le tableau principal,
  largeurs de colonnes ajustées automatiquement et redimensionnables
  (poignée sur le bord droit de chaque en-tête), colonnes réordonnables par
  glisser-déposer, masquage d’une colonne par clic droit sur son en-tête (avec
  option pour tout réafficher), cellules éditables en cliquant dedans, bouton
  « Ajouter une ligne » pour ajouter un DID, puis export des seules
  lignes filtrées au même format que le fichier primaire (même en-tête, ordre des
  colonnes, séparateur, fins de ligne et BOM — l’ordre d’affichage et les largeurs
  ne modifient pas l’export). Le bouton d’export propose l’emplacement
  d’enregistrement via le sélecteur natif du navigateur (ou une boîte de dialogue
  de téléchargement).

### Analyse IA locale (interprétation)

- Le bouton **Analyse IA** dans la section **Interprétation** lance un LLM local
  (Qwen2.5 1.5B Instruct via transformers.js, WebGPU avec repli WASM, téléchargé
  à la demande puis mis en cache par le navigateur). En cas de mémoire
  insuffisante (`std::bad_alloc`) ou sans WebGPU, le moteur bascule
  automatiquement sur le modèle léger Qwen2.5 0.5B (WebGPU/WASM) compatible.
- Le modèle reçoit uniquement les faits calculés localement (véhicule,
  paramètres, actions du transcript, associations, transitions, statistiques et
  impacts analogiques, corrélations entre paramètres, changements simultanés,
  latences, GPS, contrôles de cohérence) et produit une analyse causale
  structurée en français (résumé exécutif, chronologie, relations entre
  paramètres, anomalies, hypothèses classées, conclusion et limites).
- La section **Analyse IA locale** est insérée dans le rapport d'interprétation
  éditable, exportable en `.txt` et reprise dans le rapport PDF. En cas d'échec
  du modèle, le rapport déterministe reste affiché.

### Bibliothèque de formules et import Car Scanner (`.csp`) / PID CSV

- Dans **Outils → Unités**, le bouton **Choisir un fichier Unités** charge une
  bibliothèque JSON et affiche son nom ; cliquer sur ce nom rouvre le tableau
  éditable **Formules et unités** (colonnes **ECU**, **DID**, **Formule** et
  **Unité**). Les en-têtes se trient par clic (▲/▼), les formules invalides sont
  signalées en direct (bordure rouge + message au survol) et les unités déjà
  utilisées sont proposées en autocomplétion. Le bouton **Vider la bibliothèque**
  demande confirmation ; **Exporter la bibliothèque** se trouve au-dessus du
  tableau. Un fichier `.json`, `.csp` ou `.csv` peut être glissé-déposé sur la
  section Unités ou sur la modale.
  Chaque colonne dispose d’un filtre type Excel et la recherche filtre les lignes.
  Toute modification d’une formule ou d’une unité est enregistrée immédiatement et
  appliquée en direct aux captures ouvertes (tableaux et graphiques) ; il est
  possible d’ajouter une entrée `ECU` + `DID` ou de supprimer une ligne.
- Le bouton **Importer les unités depuis un fichier DID** accepte les fichiers
  `.csp` de **Car Scanner ELM OBD2** (tableau JSON, BOM UTF-8 toléré) et les
  listes de PID CSV (`ecu,request_id,did,status,meaning_fr,decoding_fr,…`
  comme `pids-29bit.csv`). La barre d’outils propose **Sélectionner les
  manquantes** et **Remplacer les existantes**, et le résumé indique les
  remplacements, conservations et doublons ECU-DID avant export.
- Un fichier `.csp` ou un CSV de PID ouvre le même tableau de prévisualisation avec,
  pour chaque ligne : clé `ECU-DID` (extraite de `NM`, ou à défaut de `HDR`/`CMD` ;
  pour le CSV `ecu-did`), paramètre, commande, **formule de base**, **formule
  convertie**, **formule actuelle**
  (celle déjà présente dans la bibliothèque pour ce couple, avec choix
  **Garder l’actuelle** / **Remplacer par la convertie**), **unité éditable**
  (préremplie d’après le code `UN` quand la correspondance est connue), statut et
  colonne **Exporter vers la bibliothèque** avec une case à cocher par ligne.
  Les lignes dont le couple `ECU-DID` possède déjà une formule sont surlignées et
  leur formule actuelle est affichée. Chaque colonne dispose d’un filtre type Excel
  (`▾` dans l’en-tête : recherche, cases à cocher, tout sélectionner, OK / Annuler /
  Effacer) avec rappel des filtres actifs au-dessus du tableau. Le sélecteur
  **Déjà dans la bibliothèque** de la barre d’outils permet d’isoler les lignes
  **Déjà présentes** ou **Pas encore présentes** dans la bibliothèque.
- La conversion `.csp` traduit les octets Car Scanner en `byte(n)` (`A` = `byte(0)`,
  `B` = `byte(1)`, …, `AA` = `byte(26)`), `SIGNED(x)` en `signed8(x)`,
  `FLOAT32(A,B,C,D)` en `float32(byte(0), byte(1), byte(2), byte(3))` et les
  opérateurs bit à bit `@&`, `@^`, `@|`, `@<<`, `@>>`, `@~`. Les références croisées
  `{…}` ne sont pas convertibles et restent désactivées.
- Pour un CSV de PID, la commande est `22<DID>`, la formule de base reprend
  `decoding_fr` (ou `decoding_en`), et les décodages numériques simples sont convertis
  vers la syntaxe de l'application : `raw`, `int8` → `signed8(raw)`, `int16` →
  `signed16(raw)`, `int32` → `signed32(raw)`, `x`/`×` → `*`, virgule décimale → point.
  L'unité entre crochets (`[V]`, `[%]`, `[°C]`, `[Nm]`…) est proposée dans la colonne
  **Unité**. Les lignes sans description ni décodage (DID inconnus non suivis) sont
  ignorées ; les décodages textuels (états, énumérations, plusieurs octets) restent
  visibles mais marqués non convertibles et désactivés.
- Le bouton **Exporter** (en haut) écrit les formules et unités des lignes cochées
  dans la bibliothèque locale (`localStorage`) et met à jour les tableaux des captures
  ouvertes. Les cases sont décochées par défaut ; **Tout sélectionner** /
  **Tout désélectionner** sont disponibles. Pour une formule déjà présente, le choix
  par défaut est **Garder l’actuelle** ; sélectionner **Remplacer par la convertie**
  coche automatiquement la ligne. En cas de doublon `ECU-DID`, la dernière ligne
  cochée l'emporte.
- La colonne **Unité** est préremplie avec l'unité déjà enregistrée dans la
  bibliothèque pour ce couple `ECU-DID`, sinon avec la correspondance connue
  `UN → unité` (km/h, km, tr/min, °, V, Nm, %, °C, s, min, kΩ, Hz, m/s², kW, bar,
  mV, W, h, A, kWh, Wh, Ah, hPa, °/s). Le champ reste modifiable ; les codes `UN`
  génériques (`0`) ou inconnus laissent le champ vide. Seuls les champs non vides
  sont exportés.

### Interface

- Import par glisser-déposer ou sélection de fichiers ; détection du type par
  l'en-tête CSV, pas seulement par l'extension.
- Un exemple complet est inclus (bouton **Exemple**, format unifié avec audio :
  capture simple `20261230-203828_Simple.csv` et capture continue
  `20261229-175116_OBDCaptureSeries.csv`) ; d'autres fichiers d'exemple
  (`20261230-101600_OBDCaptureSeries.csv`) sont aussi disponibles dans
  `public/examples/`.
- Thème clair/sombre, interface française.

## Démarrage

Prérequis : Node.js 22+ (testé avec Node 22.12, Vite 8, Vitest 5).

```bash
npm install
npm run dev       # serveur de développement (http://localhost:5173)
npm test          # tests unitaires Vitest
npm run build     # vérification TypeScript + build statique dans dist/
npm run preview   # sert le build statique (http://localhost:4173)
npm run preview -- --host 127.0.0.1 --port 5173   # build statique sur 5173
```

Le dossier `dist/` est un site statique (chemins relatifs) déployable sur n'importe
quel hébergement statique. Servez-le via HTTP(S) ; ouvert directement en `file://`,
le bouton **Exemple** ne peut pas charger les fichiers (restriction CORS du
navigateur), mais l'import manuel de fichiers fonctionne.

### Déploiement GitHub Pages

Chaque push sur `main` exécute les tests, construit le site et le déploie sur
GitHub Pages via `.github/workflows/deploy.yml` :
https://activa73.github.io/ev-data-viewer/

`scripts/finish.sh <none|patch|minor|major|X.Y.Z> "<message>"` automatise le bump
de version (`package.json`, cache du service worker), les tests, le build, le commit,
le push et la vérification du déploiement. Options : `--preview` (vérification locale
via `vite preview`), `--publish` (release GitHub avec archive zip de `dist/`),
`--no-push`, `--strict`.

## Raccourcis clavier (vue continue)

| Touche | Action |
| --- | --- |
| `Espace` | Lecture / pause |
| `←` / `→` | Reculer / avancer de 1 s |
| `Maj` + `←` / `→` | Reculer / avancer de 5 s |
| `Alt` + `←` / `→` | Reculer / avancer de 50 ms |
| `,` / `.` | Offset audio −50 ms / +50 ms |

## Structure du projet

```
src/
  lib/          parseurs CSV, .csp et GPX, horodatage, formules, export CSV, édition, synchro, onde, maths graphique
  workers/      parsing CSV et calcul des pics audio hors thread principal
  audio/        lecteur audio HTML5 et décodage de l'onde
  ui/           application, capture continue, capture simple, graphique Canvas, onde, carte GPS
tests/          tests unitaires Vitest + fixtures CSV réelles EV Data
public/examples/ exemple chargeable depuis l'application (CSV simple, CSV série, audio)
```

Les fixtures de `tests/fixtures/` (CSV réels au format unifié) servent à valider
les parseurs ; `public/examples/` contient l'exemple complet (capture simple, capture
continue et audio) chargé par le bouton **Exemple**, ainsi qu'un autre fichier
d'exemple du format unifié. Les captures de référence sont conservées hors versionnement
dans `OBD2_decriptage/` (ignoré par Git) ; les exemples publiés en sont copiés à
l'identique.

## Dépannage du glisser-déposer

Si le glisser-déposer affiche une erreur du type « A requested file or directory could not
be found… » ou « fichier inaccessible », le navigateur est probablement exécuté dans un
bac à sable sans accès au dossier source (cas fréquent de **Brave en Flatpak** : seuls
`~/Téléchargements` et `~/Bureau` sont accessibles par défaut, le sélecteur de fichiers
passant par le portail).

Solutions :

- cliquer sur **Importer** pour choisir les fichiers (fonctionne toujours) ;
- déposer les fichiers depuis `~/Téléchargements` ou `~/Bureau` ;
- ou autoriser Brave à accéder à vos fichiers, puis redémarrer Brave :

```bash
flatpak override --user --filesystem=home com.brave.Browser
# ou seulement un dossier :
flatpak override --user --filesystem=~/Documents com.brave.Browser
```

## Limites connues (v1)

- Le décodage métier n'est pas automatique : il se fait via les formules et unités
  définies par l'utilisateur dans le tableau.
- Les formats audio dépendent du support du navigateur (AAC/M4A OK sur Chromium,
  Firefox et Safari récents). Si le décodage de l'onde échoue, la lecture et la
  synchronisation restent disponibles.
- Un seul CSV série, un seul CSV de capture simple, un seul audio et un seul GPX sont
  chargés à la fois (le dernier fichier importé remplace le précédent du même type).
- Le fond de carte routier du bloc GPS utilise les tuiles OpenStreetMap en ligne
  (nécessite Internet, conformément à l'attribution affichée). Sans réseau, le
  trajet, les drapeaux et le point synchronisé restent disponibles sur le
  quadrillage local.
