import { formatNumber } from './format';
import { evaluateFormula, formatComputedValue } from './formula';
import {
  gpxPositionAt,
  haversineMeters,
  type GpxTrack,
  type GpxTimedPoint,
} from './gpx';
import { formatClock, formatTimestampLocal } from './time';
import type { TranscriptSegment } from './transcript';
import type { SeriesData, SeriesRow } from './types';
import type { EcuEntry, VehicleSettings } from './vehicleSettings';

/** Reconnaît un rapport d'interprétation exporté (`_Interpretation.txt`). */
export function isInterpretationReport(fileName: string, content: string): boolean {
  if (/_Interpretation\.txt$/i.test(fileName)) return true;
  return content.replace(/^\uFEFF/, '').trimStart().startsWith('Interprétation du test');
}

export interface InterpretationGpsInput {
  fileName: string;
  track: GpxTrack;
  /** Décalage appliqué : temps GPX = début CSV + (temps relatif CSV + offsetSec). */
  offsetSec?: number;
}

export interface ObjectDictionaryEntry {
  /** Termes entendus dans le transcript (ex. `warning`). */
  terms: string[];
  /** Mots-clés attendus dans le libellé du paramètre OBD. */
  labelKeywords: string[];
}

export interface InterpretationContext {
  vehicle?: VehicleSettings;
  ecus?: EcuEntry[];
  /** Formules par clé de paramètre (ECU/DID). */
  formulas?: Record<string, string>;
  /** Unités par clé de paramètre (ECU/DID). */
  units?: Record<string, string>;
  /** Trace GPS synchronisée avec la capture. */
  gps?: InterpretationGpsInput | null;
  /** Offset audio appliqué (audio = CSV + offset), pour les vérifications. */
  audioOffsetSec?: number;
  /** Fenêtre de corrélation manuelle en secondes (sinon fenêtre adaptative). */
  windowSec?: number;
  /** Dictionnaire d'objets complémentaire (fusionné avec le dictionnaire par défaut). */
  objectDictionary?: ObjectDictionaryEntry[];
  /** Synonymes par clé de paramètre (ECU/DID), ex. `0xDA/02D2: ['warning']`. */
  objectSynonyms?: Record<string, string[]>;
}

export type TransitionKind = 'on' | 'off' | 'up' | 'down' | 'change';
export type ActionKind = 'on' | 'off' | 'up' | 'down';
export type ActionTense = 'present' | 'future' | 'past';
export type MatchConfidence = 'high' | 'medium' | 'low';

export interface DetectedTransition {
  timeSec: number;
  parameterKey: string;
  /** Identifiant ECU/DID (ex. `0xDA/02D2`). */
  parameterDid: string;
  /** Nom du DID (paramètre). */
  parameterName: string;
  /** Libellé complet « ECU/DID Nom DID ». */
  parameterLabel: string;
  from: string;
  to: string;
  kind: TransitionKind;
}

export interface DetectedAction {
  timeSec: number;
  kind: ActionKind;
  token: string;
  segmentText: string;
  negated: boolean;
  tense: ActionTense;
  orderInSegment: number;
  segmentIndex: number;
  targetValue: number | null;
}

export interface InterpretationMatch {
  action: DetectedAction;
  transition: DetectedTransition;
  deltaSec: number;
  score: number;
  confidence: MatchConfidence;
}

export interface AnalogSummary {
  label: string;
  parameterDid: string;
  name: string;
  mean: number;
  min: number;
  max: number;
  count: number;
  unit: string;
}

export interface ParameterCorrelation {
  keyA: string;
  labelA: string;
  parameterDidA: string;
  nameA: string;
  keyB: string;
  labelB: string;
  parameterDidB: string;
  nameB: string;
  coefficient: number;
  sampleCount: number;
}

export interface AnalogImpact {
  timeSec: number;
  actionKind: ActionKind;
  actionSegment: string;
  parameterDid: string;
  parameterName: string;
  parameterLabel: string;
  unit: string;
  beforeMean: number;
  afterMean: number;
  delta: number;
  countBefore: number;
  countAfter: number;
}

export interface StateDuration {
  state: string;
  totalSec: number;
  episodes: number;
  averageSec: number;
}

export interface StateSummary {
  label: string;
  parameterDid: string;
  name: string;
  states: StateDuration[];
}

export interface LatencyStat {
  label: string;
  count: number;
  minSec: number;
  medianSec: number;
  maxSec: number;
}

export interface GpsStop {
  startSec: number;
  endSec: number;
  durationSec: number;
  lat: number;
  lon: number;
}

export interface CoherenceCheck {
  level: 'ok' | 'warn';
  message: string;
}

export interface MatchTableRow {
  actionTimeSec: number;
  actionKind: ActionKind;
  actionLabel: string;
  segmentText: string;
  matched: boolean;
  negated: boolean;
  parameterDid: string;
  parameterName: string;
  parameterLabel: string;
  reactionTimeSec: number | null;
  deltaSec: number | null;
  confidence: MatchConfidence | null;
  gpsContext: string;
}

export interface InterpretationResult {
  text: string;
  transitions: DetectedTransition[];
  actions: DetectedAction[];
  matches: InterpretationMatch[];
  analogSummaries: AnalogSummary[];
  analogImpacts: AnalogImpact[];
  analogCorrelations: ParameterCorrelation[];
  simultaneousGroups: DetectedTransition[][];
  stateSummaries: StateSummary[];
  latencies: LatencyStat[];
  gpsStops: GpsStop[];
  coherenceChecks: CoherenceCheck[];
  tableRows: MatchTableRow[];
  narrative: string;
  unexplainedTransitions: DetectedTransition[];
  adaptiveWindowSec: number;
  ignoredDebounces: number;
  negatedActions: number;
}

const CORRELATION_TOLERANCE_BEFORE_SEC = 1;
const MIN_WINDOW_SEC = 5;
const MAX_WINDOW_SEC = 15;
const DEBOUNCE_SEC = 1;
const ANALOG_BEFORE_SEC = 5;
const ANALOG_AFTER_SEC = 10;
const GPS_STOP_SPEED_MPS = 1 / 3.6;
const GPS_STOP_MIN_SEC = 3;
const SIMULTANEOUS_WINDOW_SEC = 0.75;
const CORRELATION_MIN_ABS = 0.65;
const CORRELATION_MIN_SAMPLES = 8;

const ACTION_RE =
  /\b(?:on|off|allume\w*|allum[ée]\w*|[eé]teins?|[eé]teint\w*|[eé]teindre|eteins?|eteint\w*|coupe\w*|active\w*|désactive\w*|desactive\w*|ouvre\w*|ferme\w*|arrête\w*|arrete\w*|monte\w*|augmente\w*|baisse\w*|diminue\w*|stop|marche|pousse\w*|regle\w*|mets|met|mettre|passe|branch\w*|d[eé]branch\w*|verrouill\w*|d[eé]verrouill\w*|enclench\w*|d[eé]senclench\w*|klaxonn\w*|acc[eé]l[eè]r\w*|freine\w*|freiner|ralenti\w*|braqu\w*|s[eé]lectionn\w*|choisi\w*|appui\w*|rel[aâ]ch\w*|d[eé]clench\w*|d[eé]marre\w*)\b/gi;

const ANALOG_NAME_RE =
  /%|°[CF]|\b(?:V|mV|A|mA|W|kW|kWh|Ah|Nm|bar|Hz|Pa|tr\/min)\b|\b(?:vitesse|tension|température|temperature|courant|puissance|autonomie|pression|régime|regime|niveau batterie|soc)\b/i;

const TARGET_RE =
  /\b(?:a|au|sur|en|niveau|position|reglage|consigne|vitesse|temperature|temp|clim|chauffage|ventilation|volume|charge|pourcentage|limite|max(?:imum)?|min(?:imum)?)\s+(\d+(?:[.,]\d+)?|zero|une?|deux|trois|quatre|cinq|six|sept|huit|neuf|dix|onze|douze|treize|quatorze|quinze|seize|vingt|trente|quarante|cinquante|cent)\b/i;

const NUMBER_WORDS: Record<string, number> = {
  zero: 0,
  un: 1,
  une: 1,
  deux: 2,
  trois: 3,
  quatre: 4,
  cinq: 5,
  six: 6,
  sept: 7,
  huit: 8,
  neuf: 9,
  dix: 10,
  onze: 11,
  douze: 12,
  treize: 13,
  quatorze: 14,
  quinze: 15,
  seize: 16,
  vingt: 20,
  trente: 30,
  quarante: 40,
  cinquante: 50,
  cent: 100,
};

const LABEL_STOPWORDS = new Set([
  'etat',
  'mode',
  'valeur',
  'valeurs',
  'parameter',
  'parametre',
  'capteur',
  'signal',
  'donnee',
  'donnees',
  'actif',
  'actifs',
  'actifve',
  'allume',
  'allumes',
  'allumee',
  'allumees',
  'present',
  'presente',
  'disponible',
  'niveau',
  'pourcentage',
  'status',
  'information',
  'informations',
  'mesure',
  'mesures',
  'commande',
  'commandes',
  'requete',
  'requetes',
  'demande',
  'demandes',
  'active',
  'actives',
  'allume',
  'allumee',
  'allumees',
  'allumes',
  'ouvert',
  'ouverte',
  'ouvertes',
  'ouverts',
  'ferme',
  'fermee',
  'fermees',
  'fermes',
  'presente',
  'presentes',
  'disponible',
  'disponibles',
  'valeur',
  'valeurs',
  'reelle',
  'reel',
  'estime',
  'estimee',
  'calcule',
  'calculee',
]);

const DEFAULT_OBJECT_DICTIONARY: ObjectDictionaryEntry[] = [
  {
    terms: ['warning', 'warnings', 'feux de detresse', 'feu de detresse', 'clignotant', 'clignotants', 'detresse'],
    labelKeywords: ['detresse', 'warning', 'clignotant'],
  },
  {
    terms: ['clim', 'climatisation', 'climatiseur', 'froid'],
    labelKeywords: ['climatisation', 'clim', 'compresseur'],
  },
  {
    terms: ['chauffage', 'chauffer', 'chaud', 'degivrage', 'degivre', 'degivrant'],
    labelKeywords: ['chauffage', 'degivrage', 'chauffant'],
  },
  {
    terms: ['essuie glace', 'essuie glaces', 'essuie'],
    labelKeywords: ['essuie'],
  },
  {
    terms: ['phare', 'phares', 'feux', 'eclairage', 'lumieres', 'lumiere'],
    labelKeywords: ['phare', 'feux', 'eclairage', 'lumiere'],
  },
  {
    terms: ['frein', 'freins', 'freinage'],
    labelKeywords: ['frein'],
  },
  {
    terms: ['siege', 'sieges', 'siege chauffant'],
    labelKeywords: ['siege'],
  },
  {
    terms: ['portiere', 'portieres', 'porte', 'portes', 'coffre', 'verrou', 'verrouillage'],
    labelKeywords: ['portiere', 'porte', 'coffre', 'verrou'],
  },
  {
    terms: ['batterie', 'charge', 'recharge', 'rechargement'],
    labelKeywords: ['batterie', 'charge', 'recharge'],
  },
  {
    terms: ['vitesse', 'allure', 'roule', 'roulement', 'avance', 'accelere', 'accelerer', 'freine', 'freiner', 'ralentis', 'ralentir'],
    labelKeywords: ['vitesse', 'allure'],
  },
  {
    terms: ['feux de croisement', 'feu de croisement', 'feux de route', 'feu de route', 'plein phare', 'pleins phares', 'feux de position', 'feu de position', 'veilleuse', 'veilleuses', 'feux stop', 'feu stop', 'feux de recul', 'feu de recul', 'anti brouillard', 'antibrouillard', 'antibrouillards', 'feux de plaque', 'eclairage plaque', 'code', 'codes'],
    labelKeywords: ['croisement', 'route', 'position', 'stop', 'recul', 'brouillard', 'plaque', 'phare', 'feux', 'eclairage'],
  },
  {
    terms: ['clignotant', 'clignotants', 'clignote', 'clignotement', 'indicateur', 'indicateurs', 'direction'],
    labelKeywords: ['clignotant', 'clignotants', 'indicateur', 'direction'],
  },
  {
    terms: ['ventilation', 'ventilateur', 'soufflerie', 'souffle', 'ventilo', 'air', 'soufflage'],
    labelKeywords: ['ventilation', 'ventilateur', 'soufflerie', 'air', 'soufflage'],
  },
  {
    terms: ['temperature', 'temperatures', 'temp', 'degres', 'thermometre'],
    labelKeywords: ['temperature', 'temp', 'thermique'],
  },
  {
    terms: ['essuie glace', 'essuie glaces', 'essuie', 'wiper', 'balai', 'balais'],
    labelKeywords: ['essuie', 'wiper', 'balai'],
  },
  {
    terms: ['coffre', 'hayon', 'malle'],
    labelKeywords: ['coffre', 'hayon', 'malle'],
  },
  {
    terms: ['capot', 'capot moteur'],
    labelKeywords: ['capot'],
  },
  {
    terms: ['vitre', 'vitres', 'fenetre', 'fenetres', 'leve vitre', 'leve vitres'],
    labelKeywords: ['vitre', 'vitres', 'fenetre', 'fenetres', 'leve'],
  },
  {
    terms: ['toit ouvrant', 'toit', 'ouvrant'],
    labelKeywords: ['toit', 'ouvrant'],
  },
  {
    terms: ['retroviseur', 'retroviseurs', 'miroir', 'miroirs', 'rétroviseur', 'rétroviseurs'],
    labelKeywords: ['retroviseur', 'retroviseurs', 'miroir', 'miroirs'],
  },
  {
    terms: ['verrouillage', 'verrouille', 'verrouiller', 'deverrouillage', 'deverrouille', 'deverrouiller', 'centralisation', 'serrure', 'serrures'],
    labelKeywords: ['verrou', 'verrouillage', 'serrure', 'centralisation'],
  },
  {
    terms: ['siege', 'sieges', 'siege chauffant', 'sieges chauffants', 'assise'],
    labelKeywords: ['siege', 'sieges', 'assise'],
  },
  {
    terms: ['volant', 'volant chauffant'],
    labelKeywords: ['volant'],
  },
  {
    terms: ['frein de parking', 'frein a main', 'frein de stationnement', 'frein electrique', 'epb'],
    labelKeywords: ['parking', 'stationnement', 'frein', 'epb'],
  },
  {
    terms: ['prise', 'cable', 'cable de recharge', 'connecteur', 'trappe', 'trappe de recharge', 'bouchon', 'charge', 'recharge', 'recharger', 'soc'],
    labelKeywords: ['prise', 'cable', 'connecteur', 'trappe', 'charge', 'recharge', 'soc'],
  },
  {
    terms: ['preconditionnement', 'preconditionner', 'prechauffage', 'prechauffer', 'prechauffage batterie'],
    labelKeywords: ['preconditionnement', 'prechauffage', 'batterie'],
  },
  {
    terms: ['regulateur', 'regulateur de vitesse', 'limiteur', 'limiteur de vitesse', 'cruise', 'limite'],
    labelKeywords: ['regulateur', 'limiteur', 'consigne'],
  },
  {
    terms: ['rapport', 'rapports', 'boite', 'boite de vitesses', 'embrayage', 'clutch', 'gear', 'vitesse engagee'],
    labelKeywords: ['rapport', 'boite', 'embrayage', 'gear'],
  },
  {
    terms: ['accelerateur', 'pedale', 'pedale d accelerateur', 'gaz'],
    labelKeywords: ['accelerateur', 'pedale', 'gaz'],
  },
  {
    terms: ['regime', 'regime moteur', 'tours', 'tr min', 'rpm'],
    labelKeywords: ['regime', 'tr/min', 'rpm', 'moteur'],
  },
  {
    terms: ['puissance', 'couple', 'watt', 'watts', 'kw', 'nm'],
    labelKeywords: ['puissance', 'couple'],
  },
  {
    terms: ['direction', 'braquage', 'braquer', 'angle volant'],
    labelKeywords: ['direction', 'braquage', 'volant'],
  },
  {
    terms: ['suspension', 'amortisseur', 'amortisseurs', 'hauteur de caisse'],
    labelKeywords: ['suspension', 'amortisseur', 'hauteur'],
  },
  {
    terms: ['audio', 'son', 'volume', 'radio', 'musique', 'enceinte', 'enceintes', 'media'],
    labelKeywords: ['audio', 'son', 'volume', 'radio', 'musique', 'media'],
  },
  {
    terms: ['navigation', 'gps', 'carte', 'itineraire', 'destination', 'nav'],
    labelKeywords: ['navigation', 'gps', 'itineraire', 'destination'],
  },
  {
    terms: ['camera', 'cameras', 'radar', 'radars', 'aide au stationnement', 'capteur de recul', 'stationnement'],
    labelKeywords: ['camera', 'radar', 'stationnement', 'recul'],
  },
  {
    terms: ['klaxon', 'klaxonne', 'klaxonner', 'avertisseur', 'trompe'],
    labelKeywords: ['klaxon', 'avertisseur', 'trompe'],
  },
  {
    terms: ['mode de conduite', 'mode', 'eco', 'sport', 'confort', 'personnalise', 'driving'],
    labelKeywords: ['mode', 'eco', 'sport', 'confort', 'personnalise'],
  },
  {
    terms: ['consommation', 'conso', 'autonomie', 'range', 'energie', 'kwh'],
    labelKeywords: ['consommation', 'autonomie', 'energie', 'kwh'],
  },
  {
    terms: ['temperature batterie', 'temp batterie', 'temperature pack', 'temperature cellule', 'temperature cellules'],
    labelKeywords: ['batterie', 'temperature', 'pack', 'cellule', 'cellules'],
  },
];

function normalizeText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[’']/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function classifyAction(token: string, context = ''): ActionKind | null {
  const value = normalizeText(token);
  const ctx = normalizeText(context);
  if (
    value === 'mets' ||
    value === 'met' ||
    value === 'mettre' ||
    value === 'passe'
  ) {
    if (
      /\b(?:off|stop|arret|arrete|ferme|desactive|debranche|deverrouille|baisse|diminue|moins|non|0)\b/.test(
        ctx,
      )
    ) {
      return 'off';
    }
    if (
      /\b(?:plus|haut|monte|augmente|max|maximum|up)\b/.test(ctx) ||
      /\b(?:a|au|sur|niveau)\s+\d+/.test(ctx)
    ) {
      return 'up';
    }
    return 'on';
  }
  if (
    value === 'on' ||
    value.startsWith('allum') ||
    value.startsWith('active') ||
    value.startsWith('ouvre') ||
    value === 'marche' ||
    value.startsWith('branche') ||
    value.startsWith('verrouill') ||
    value.startsWith('enclench') ||
    value.startsWith('selectionn') ||
    value.startsWith('choisi') ||
    value.startsWith('appui') ||
    value.startsWith('klaxonn') ||
    value.startsWith('declench') ||
    value.startsWith('demarr')
  ) {
    return 'on';
  }
  if (
    value === 'off' ||
    value === 'stop' ||
    value.startsWith('ete') ||
    value.startsWith('coupe') ||
    value.startsWith('desactive') ||
    value.startsWith('ferme') ||
    value.startsWith('arret') ||
    value.startsWith('arrete') ||
    value.startsWith('debranche') ||
    value.startsWith('deverrouill') ||
    value.startsWith('desenclench') ||
    value.startsWith('relach')
  ) {
    return 'off';
  }
  if (
    value.startsWith('monte') ||
    value.startsWith('augmente') ||
    value.startsWith('pousse') ||
    value.startsWith('accelere') ||
    value.startsWith('acceler')
  ) {
    return 'up';
  }
  if (
    value.startsWith('baisse') ||
    value.startsWith('diminue') ||
    value.startsWith('freine') ||
    value.startsWith('ralenti') ||
    value.startsWith('braqu')
  ) {
    return 'down';
  }
  if (value.startsWith('regle')) return 'up';
  return null;
}

function classifyTransition(
  from: string,
  to: string,
  fromValue: number | null,
  toValue: number | null,
): TransitionKind {
  const fromNum = fromValue ?? Number(from.replace(',', '.'));
  const toNum = toValue ?? Number(to.replace(',', '.'));
  if (Number.isFinite(fromNum) && Number.isFinite(toNum)) {
    if (fromNum === 0 && toNum !== 0) return 'on';
    if (fromNum !== 0 && toNum === 0) return 'off';
    if (toNum > fromNum) return 'up';
    if (toNum < fromNum) return 'down';
  }
  return 'change';
}

function kindCompatibilityScore(action: ActionKind, transition: TransitionKind): number | null {
  if (transition === 'change') return 12;
  if (action === 'on') {
    if (transition === 'on') return 30;
    if (transition === 'up') return 18;
    return null;
  }
  if (action === 'off') {
    if (transition === 'off') return 30;
    if (transition === 'down') return 18;
    return null;
  }
  if (action === 'up') {
    if (transition === 'up') return 30;
    if (transition === 'on') return 18;
    return null;
  }
  if (transition === 'down') return 30;
  if (transition === 'off') return 18;
  return null;
}

function actionLabel(kind: ActionKind): string {
  switch (kind) {
    case 'on':
      return 'ON';
    case 'off':
      return 'OFF';
    case 'up':
      return 'HAUSSE';
    default:
      return 'BAISSE';
  }
}

function confidenceLabel(confidence: MatchConfidence): string {
  switch (confidence) {
    case 'high':
      return 'élevée';
    case 'medium':
      return 'moyenne';
    default:
      return 'faible';
  }
}

function formatSigned(seconds: number): string {
  const sign = seconds >= 0 ? '+' : '';
  return `${sign}${seconds.toFixed(2).replace('.', ',')} s`;
}

function formatRate(value: number): string {
  return value.toLocaleString('fr-FR', { maximumFractionDigits: 1 });
}

function formatGpsDistance(meters: number): string {
  if (meters < 1000) {
    return `${Math.round(meters).toLocaleString('fr-FR')} m`;
  }
  return `${(meters / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 2 })} km`;
}

function formatGpsSpeed(metersPerSecond: number): string {
  const kmh = metersPerSecond * 3.6;
  return `${kmh.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} km/h`;
}

function formatCoordinate(lat: number, lon: number): string {
  return `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
}

function parseNumericValue(value: string): number | null {
  const match = /-?\d+(?:[.,]\d+)?/.exec(value);
  if (!match) return null;
  const parsed = Number(match[0].replace(',', '.'));
  return Number.isFinite(parsed) ? parsed : null;
}

function extractTargetValue(normalizedText: string): number | null {
  const match = TARGET_RE.exec(normalizedText);
  if (!match) return null;
  const raw = match[1].toLowerCase();
  if (raw in NUMBER_WORDS) return NUMBER_WORDS[raw];
  const parsed = Number(raw.replace(',', '.'));
  return Number.isFinite(parsed) ? parsed : null;
}

function detectTense(prefixNormalized: string): ActionTense {
  const tail = prefixNormalized
    .split(/\s+/)
    .filter(Boolean)
    .slice(-6)
    .join(' ');
  if (/\b(?:vais|va|allons|allez|dois|doit|devons|devez|faut|faut-il)\b/.test(tail)) {
    return 'future';
  }
  if (
    /\b(?:j ai|j avais|viens de|vient de|vient d|a ete|etait|avais|ai)\b/.test(tail) &&
    /\b(?:j ai|j avais|viens de|vient de|avais)\b/.test(tail)
  ) {
    return 'past';
  }
  return 'present';
}

function detectNegation(prefixNormalized: string, suffixNormalized: string): boolean {
  const prefixTail = prefixNormalized
    .split(/\s+/)
    .filter(Boolean)
    .slice(-4)
    .join(' ');
  const suffixHead = suffixNormalized
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 3)
    .join(' ');
  if (/^(?:pas|plus|jamais|rien|point)\b/.test(suffixHead)) return true;
  if (/\bsans$/.test(prefixTail)) return true;
  if (/\b(?:sans|aucun|aucune|jamais|non)\b/.test(prefixTail)) return true;
  if (/\b(?:ne|n)\b/.test(prefixTail) && /\b(?:pas|plus|jamais|rien)\b/.test(suffixHead)) {
    return true;
  }
  return false;
}

function extractActions(segments: TranscriptSegment[]): DetectedAction[] {
  const actions: DetectedAction[] = [];
  const sortedSegments = [...segments].sort((a, b) => a.startSec - b.startSec);
  sortedSegments.forEach((segment, segmentIndex) => {
    const text = segment.text.trim();
    if (!text) return;
    const actionRe = new RegExp(ACTION_RE.source, 'gi');
    let order = 0;
    let previousEnd = -1;
    let previousKind: ActionKind | null = null;
    let match: RegExpExecArray | null;
    while ((match = actionRe.exec(text)) !== null) {
      const start = match.index;
      const end = start + match[0].length;
      const context = text.slice(Math.max(0, start - 20), Math.min(text.length, end + 45));
      const kind = classifyAction(match[0], context);
      if (!kind) continue;
      // Évite de compter deux fois la même action dans une expression redondante
      // comme « coupe OFF », « allume ON » ou « mettre … à ON ».
      if (previousKind === kind && previousEnd >= 0 && start - previousEnd <= 25) {
        previousEnd = end;
        continue;
      }
      const prefixNormalized = normalizeText(text.slice(Math.max(0, start - 50), start));
      const suffixNormalized = normalizeText(text.slice(end, end + 35));
      const negated = detectNegation(prefixNormalized, suffixNormalized);
      const tense = detectTense(prefixNormalized);
      const targetValue = extractTargetValue(normalizeText(text));
      actions.push({
        timeSec: segment.startSec,
        kind,
        token: match[0],
        segmentText: text,
        negated,
        tense,
        orderInSegment: order,
        segmentIndex,
        targetValue,
      });
      previousEnd = end;
      previousKind = kind;
      order++;
      if (match[0].length === 0) actionRe.lastIndex++;
    }
  });
  return actions;
}

export function computeAdaptiveWindowSec(
  series: SeriesData,
  override?: number,
): number {
  if (override != null && Number.isFinite(override) && override > 0) {
    return Math.min(MAX_WINDOW_SEC, Math.max(MIN_WINDOW_SEC, override));
  }
  const times = series.rows
    .map((row) => row.timestampMs)
    .filter((value) => Number.isFinite(value))
    .sort((a, b) => a - b);
  const diffs: number[] = [];
  for (let index = 1; index < times.length; index++) {
    const diff = (times[index] - times[index - 1]) / 1000;
    if (diff > 0) diffs.push(diff);
  }
  if (diffs.length === 0) return 10;
  diffs.sort((a, b) => a - b);
  const median = diffs[Math.floor(diffs.length / 2)];
  return Math.min(MAX_WINDOW_SEC, Math.max(MIN_WINDOW_SEC, 3 * median));
}

function filterDebouncedTransitions(transitions: DetectedTransition[]): {
  kept: DetectedTransition[];
  ignored: number;
} {
  const byParameter = new Map<string, DetectedTransition[]>();
  for (const transition of transitions) {
    const list = byParameter.get(transition.parameterKey);
    if (list) list.push(transition);
    else byParameter.set(transition.parameterKey, [transition]);
  }
  let ignored = 0;
  const kept: DetectedTransition[] = [];
  for (const list of byParameter.values()) {
    const ordered = [...list].sort((a, b) => a.timeSec - b.timeSec);
    for (let index = 0; index < ordered.length; index++) {
      const current = ordered[index];
      const next = ordered[index + 1];
      if (
        next &&
        next.timeSec - current.timeSec < DEBOUNCE_SEC &&
        next.to === current.from
      ) {
        ignored += 2;
        index++;
        continue;
      }
      kept.push(current);
    }
  }
  kept.sort((a, b) => a.timeSec - b.timeSec);
  return { kept, ignored };
}

function formatAlignedTable(headers: string[], rows: string[][]): string[] {
  const widths = headers.map((header, index) =>
    Math.max(header.length, ...rows.map((row) => row[index].length)),
  );
  const formatRow = (cells: string[]): string =>
    cells
      .map((cell, index) =>
        index === cells.length - 1 ? cell : cell.padEnd(widths[index]),
      )
      .join('  ')
      .trimEnd();
  return [
    formatRow(headers),
    formatRow(widths.map((width) => '-'.repeat(width))),
    ...rows.map(formatRow),
  ];
}

function containsTerm(normalizedPadded: string, term: string): boolean {
  const normalized = normalizeText(term);
  if (!normalized) return false;
  return ` ${normalizedPadded} `.includes(` ${normalized} `);
}

function semanticScoreForPair(params: {
  segmentText: string;
  parameterKey: string;
  parameterLabel: string;
  dictionary: ObjectDictionaryEntry[];
  synonymsByKey: Record<string, string[]>;
  labelByKey: Map<string, string>;
}): number {
  const text = normalizeText(params.segmentText);
  const label = normalizeText(params.parameterLabel);
  let score = 0;

  const ownSynonyms = params.synonymsByKey[params.parameterKey] ?? [];
  for (const synonym of ownSynonyms) {
    if (containsTerm(text, synonym)) score += 25;
  }

  for (const entry of params.dictionary) {
    const spoken = entry.terms.filter((term) => containsTerm(text, term));
    if (spoken.length === 0) continue;
    const labelMatches = entry.labelKeywords.some((keyword) =>
      containsTerm(label, keyword),
    );
    if (labelMatches) {
      score += 25;
      continue;
    }
    const otherMatch = [...params.labelByKey.entries()].some(
      ([key, otherLabel]) =>
        key !== params.parameterKey &&
        entry.labelKeywords.some((keyword) => containsTerm(normalizeText(otherLabel), keyword)),
    );
    if (otherMatch) score -= 20;
  }

  const textTokens = text.split(/\s+/).filter(Boolean);
  const labelWords = label
    .split(/\s+/)
    .filter((word) => word.length >= 4 && !LABEL_STOPWORDS.has(word));
  let labelBonus = 0;
  for (const word of labelWords) {
    const matched =
      containsTerm(text, word) ||
      textTokens.some((token) => {
        if (token.length < 4) return false;
        const stem = word.slice(0, 5);
        if (stem.length >= 5 && (token.startsWith(stem) || word.startsWith(token.slice(0, 5)))) {
          return true;
        }
        return token.length >= 5 && word.length >= 5 && token.slice(0, 5) === word.slice(0, 5);
      });
    if (matched) labelBonus = Math.min(12, labelBonus + 8);
  }
  score += labelBonus;
  return score;
}

function computeGpsSpeeds(track: GpxTrack): {
  average: number | null;
  max: number | null;
} {
  if (!track.hasTimestamps || track.durationSec <= 0) return { average: null, max: null };
  const average = track.distanceMeters / track.durationSec;
  let max: number | null = null;
  const timed = track.timedPoints;
  for (let index = 1; index < timed.length; index++) {
    const before = timed[index - 1];
    const after = timed[index];
    if (before.segment !== after.segment) continue;
    const dt = (after.timeMs - before.timeMs) / 1000;
    if (dt <= 0) continue;
    const speed = haversineMeters(before.lat, before.lon, after.lat, after.lon) / dt;
    if (max == null || speed > max) max = speed;
  }
  return { average, max };
}

function gpsSpeedAt(track: GpxTrack, targetMs: number): number | null {
  const timed: GpxTimedPoint[] = track.timedPoints;
  if (timed.length < 2) return null;
  const first = timed[0];
  const last = timed[timed.length - 1];
  if (targetMs < first.timeMs || targetMs > last.timeMs) return null;
  let low = 0;
  let high = timed.length - 1;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (timed[mid].timeMs < targetMs) low = mid + 1;
    else high = mid;
  }
  let afterIndex = low;
  let beforeIndex = Math.max(0, low - 1);
  if (timed[afterIndex].timeMs === targetMs && afterIndex < timed.length - 1) {
    beforeIndex = afterIndex;
    afterIndex = afterIndex + 1;
  } else if (timed[afterIndex].timeMs === targetMs && afterIndex > 0) {
    beforeIndex = afterIndex - 1;
  }
  const before = timed[beforeIndex];
  const after = timed[afterIndex];
  if (before.segment !== after.segment) return null;
  const dt = (after.timeMs - before.timeMs) / 1000;
  if (dt <= 0) return null;
  return haversineMeters(before.lat, before.lon, after.lat, after.lon) / dt;
}

function computeGpsStops(
  track: GpxTrack,
  seriesStartMs: number,
  offsetSec: number,
): GpsStop[] {
  const timed = track.timedPoints;
  if (timed.length < 2) return [];
  const stops: GpsStop[] = [];
  let runStartMs: number | null = null;
  let runEndMs: number | null = null;
  let runLat = 0;
  let runLon = 0;
  const flush = (): void => {
    if (runStartMs == null || runEndMs == null) return;
    const duration = (runEndMs - runStartMs) / 1000;
    if (duration >= GPS_STOP_MIN_SEC) {
      stops.push({
        startSec: (runStartMs - seriesStartMs) / 1000 - offsetSec,
        endSec: (runEndMs - seriesStartMs) / 1000 - offsetSec,
        durationSec: duration,
        lat: runLat,
        lon: runLon,
      });
    }
    runStartMs = null;
    runEndMs = null;
  };
  for (let index = 1; index < timed.length; index++) {
    const before = timed[index - 1];
    const after = timed[index];
    if (before.segment !== after.segment) {
      flush();
      continue;
    }
    const dt = (after.timeMs - before.timeMs) / 1000;
    if (dt <= 0) continue;
    const speed = haversineMeters(before.lat, before.lon, after.lat, after.lon) / dt;
    if (speed <= GPS_STOP_SPEED_MPS) {
      if (runStartMs == null) {
        runStartMs = before.timeMs;
        runLat = before.lat;
        runLon = before.lon;
      }
      runEndMs = after.timeMs;
    } else {
      flush();
    }
  }
  flush();
  return stops;
}

function computeLatencyStats(matches: InterpretationMatch[]): LatencyStat[] {
  const build = (label: string, values: number[]): LatencyStat | null => {
    if (values.length === 0) return null;
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    const median =
      sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
    return {
      label,
      count: values.length,
      minSec: sorted[0],
      medianSec: median,
      maxSec: sorted[sorted.length - 1],
    };
  };
  const stats: LatencyStat[] = [];
  const all = build(
    'Global',
    matches.map((match) => match.deltaSec),
  );
  if (all) stats.push(all);
  const kinds: ActionKind[] = ['on', 'off', 'up', 'down'];
  for (const kind of kinds) {
    const values = matches
      .filter((match) => match.action.kind === kind)
      .map((match) => match.deltaSec);
    const stat = build(actionLabel(kind), values);
    if (stat) stats.push(stat);
  }
  return stats;
}

function computeStateSummary(
  parameterDid: string,
  name: string,
  label: string,
  samples: Array<{ timeSec: number; value: string }>,
  durationSec: number,
): StateSummary | null {
  if (samples.length === 0) return null;
  const ordered = [...samples].sort((a, b) => a.timeSec - b.timeSec);
  const states = new Map<string, StateDuration>();
  const addInterval = (state: string, start: number, end: number): void => {
    const length = end - start;
    if (!(length > 0)) return;
    const existing = states.get(state) ?? {
      state,
      totalSec: 0,
      episodes: 0,
      averageSec: 0,
    };
    existing.totalSec += length;
    existing.episodes += 1;
    existing.averageSec = existing.totalSec / existing.episodes;
    states.set(state, existing);
  };
  let currentState = ordered[0].value;
  let segmentStart = ordered[0].timeSec;
  for (let index = 1; index < ordered.length; index++) {
    const sample = ordered[index];
    if (sample.value === currentState) continue;
    addInterval(currentState, segmentStart, sample.timeSec);
    currentState = sample.value;
    segmentStart = sample.timeSec;
  }
  addInterval(currentState, segmentStart, Math.max(segmentStart, durationSec));
  if (states.size === 0) return null;
  return {
    label,
    parameterDid,
    name,
    states: [...states.values()].sort((a, b) => b.totalSec - a.totalSec),
  };
}

function interpolateSample(
  samples: ReadonlyArray<{ timeSec: number; value: number }>,
  timeSec: number,
): number | null {
  if (samples.length === 0) return null;
  if (timeSec < samples[0].timeSec || timeSec > samples[samples.length - 1].timeSec) {
    return null;
  }
  let low = 0;
  let high = samples.length - 1;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (samples[mid].timeSec < timeSec) low = mid + 1;
    else high = mid;
  }
  const after = samples[low];
  if (after.timeSec === timeSec) return after.value;
  const before = samples[Math.max(0, low - 1)];
  const span = after.timeSec - before.timeSec;
  if (!(span > 0)) return after.value;
  const ratio = (timeSec - before.timeSec) / span;
  return before.value + (after.value - before.value) * ratio;
}

function correlationStrengthLabel(coefficient: number): string {
  const abs = Math.abs(coefficient);
  const strength = abs >= 0.85 ? 'très forte' : abs >= 0.7 ? 'forte' : 'modérée';
  const direction = coefficient >= 0 ? 'positive' : 'négative';
  return `${strength} ${direction}`;
}

function computeAnalogCorrelations(
  numericSeriesByKey: Map<string, Array<{ timeSec: number; value: number }>>,
  parameterMetaByKey: Map<
    string,
    { label: string; parameterDid: string; name: string; unit: string }
  >,
  analogKeys: Set<string>,
): ParameterCorrelation[] {
  const candidates: Array<{
    key: string;
    meta: { label: string; parameterDid: string; name: string; unit: string };
    samples: Array<{ timeSec: number; value: number }>;
  }> = [];
  for (const key of analogKeys) {
    const meta = parameterMetaByKey.get(key);
    const raw = numericSeriesByKey.get(key);
    if (!meta || !raw || raw.length < 4) continue;
    const samples = [...raw].sort((a, b) => a.timeSec - b.timeSec);
    let min = Number.POSITIVE_INFINITY;
    let max = Number.NEGATIVE_INFINITY;
    for (const sample of samples) {
      if (sample.value < min) min = sample.value;
      if (sample.value > max) max = sample.value;
    }
    if (!(max > min)) continue;
    candidates.push({ key, meta, samples });
  }
  candidates.sort((a, b) => {
    const rangeA =
      Math.max(...a.samples.map((sample) => sample.value)) -
      Math.min(...a.samples.map((sample) => sample.value));
    const rangeB =
      Math.max(...b.samples.map((sample) => sample.value)) -
      Math.min(...b.samples.map((sample) => sample.value));
    return rangeB - rangeA;
  });
  const limited = candidates.slice(0, 40);
  const correlations: ParameterCorrelation[] = [];
  for (let i = 0; i < limited.length; i++) {
    for (let j = i + 1; j < limited.length; j++) {
      const a = limited[i];
      const b = limited[j];
      const start = Math.max(a.samples[0].timeSec, b.samples[0].timeSec);
      const end = Math.min(
        a.samples[a.samples.length - 1].timeSec,
        b.samples[b.samples.length - 1].timeSec,
      );
      if (!(end > start)) continue;
      const count = Math.min(120, Math.max(20, Math.round((end - start) * 4)));
      const xs: number[] = [];
      const ys: number[] = [];
      for (let index = 0; index < count; index++) {
        const timeSec = start + ((end - start) * index) / Math.max(1, count - 1);
        const va = interpolateSample(a.samples, timeSec);
        const vb = interpolateSample(b.samples, timeSec);
        if (va == null || vb == null || !Number.isFinite(va) || !Number.isFinite(vb)) continue;
        xs.push(va);
        ys.push(vb);
      }
      if (xs.length < CORRELATION_MIN_SAMPLES) continue;
      const meanX = xs.reduce((sum, value) => sum + value, 0) / xs.length;
      const meanY = ys.reduce((sum, value) => sum + value, 0) / ys.length;
      let covariance = 0;
      let varianceX = 0;
      let varianceY = 0;
      for (let index = 0; index < xs.length; index++) {
        const dx = xs[index] - meanX;
        const dy = ys[index] - meanY;
        covariance += dx * dy;
        varianceX += dx * dx;
        varianceY += dy * dy;
      }
      if (varianceX <= 0 || varianceY <= 0) continue;
      const coefficient = covariance / Math.sqrt(varianceX * varianceY);
      if (!Number.isFinite(coefficient) || Math.abs(coefficient) < CORRELATION_MIN_ABS) continue;
      correlations.push({
        keyA: a.key,
        labelA: a.meta.label,
        parameterDidA: a.meta.parameterDid,
        nameA: a.meta.name,
        keyB: b.key,
        labelB: b.meta.label,
        parameterDidB: b.meta.parameterDid,
        nameB: b.meta.name,
        coefficient: Math.round(coefficient * 1000) / 1000,
        sampleCount: xs.length,
      });
    }
  }
  correlations.sort((a, b) => Math.abs(b.coefficient) - Math.abs(a.coefficient));
  return correlations.slice(0, 15);
}

function computeAnalogImpacts(
  actions: DetectedAction[],
  numericSeriesByKey: Map<string, Array<{ timeSec: number; value: number }>>,
  parameterMetaByKey: Map<
    string,
    { label: string; parameterDid: string; name: string; unit: string }
  >,
  analogKeys: Set<string>,
): AnalogImpact[] {
  const impacts: AnalogImpact[] = [];
  for (const action of actions) {
    if (action.negated) continue;
    for (const [key, samples] of numericSeriesByKey) {
      if (!analogKeys.has(key)) continue;
      const meta = parameterMetaByKey.get(key);
      if (!meta) continue;
      const before = samples.filter(
        (sample) =>
          sample.timeSec >= action.timeSec - ANALOG_BEFORE_SEC &&
          sample.timeSec < action.timeSec,
      );
      const after = samples.filter(
        (sample) =>
          sample.timeSec >= action.timeSec &&
          sample.timeSec <= action.timeSec + ANALOG_AFTER_SEC,
      );
      if (before.length === 0 || after.length === 0) continue;
      const beforeMean =
        before.reduce((sum, sample) => sum + sample.value, 0) / before.length;
      const afterMean =
        after.reduce((sum, sample) => sum + sample.value, 0) / after.length;
      const delta = afterMean - beforeMean;
      const threshold = Math.max(0.1, 0.02 * Math.abs(beforeMean));
      if (Math.abs(delta) < threshold) continue;
      impacts.push({
        timeSec: action.timeSec,
        actionKind: action.kind,
        actionSegment: action.segmentText,
        parameterDid: meta.parameterDid,
        parameterName: meta.name,
        parameterLabel: meta.label,
        unit: meta.unit,
        beforeMean,
        afterMean,
        delta,
        countBefore: before.length,
        countAfter: after.length,
      });
    }
  }
  return impacts;
}

function normalizeEcuAddress(value: string): string {
  return value.trim().replace(/^0x/i, '').toUpperCase();
}

function formatEcuLine(address: string, ecu: EcuEntry | undefined): string {
  if (!ecu) {
    return `- ECU ${address} — informations calculateur indisponibles (chargez le fichier des calculateurs dans Paramètres).`;
  }
  const details: string[] = [];
  if (ecu.bus) details.push(ecu.bus);
  if (ecu.supplier) details.push(`fournisseur ${ecu.supplier}`);
  if (ecu.softwareVersion) details.push(`version logicielle ${ecu.softwareVersion}`);
  if (ecu.partNumber) details.push(`réf. pièce / étalonnage ${ecu.partNumber}`);
  const suffix = details.length > 0 ? ` (${details.join(' · ')})` : '';
  return `- ECU ${address} — ${ecu.name}${suffix}`;
}

export function buildInterpretation(
  series: SeriesData,
  segments: TranscriptSegment[],
  context: InterpretationContext = {},
): InterpretationResult {
  const durationSec = series.durationMs / 1000;
  const rate = durationSec > 0 ? series.rows.length / durationSec : 0;
  const adaptiveWindowSec = computeAdaptiveWindowSec(series, context.windowSec);

  const rowsByParameter = new Map<string, SeriesRow[]>();
  for (const row of series.rows) {
    const key = row.parameterKey || `${row.ecu}/${row.did}`;
    const list = rowsByParameter.get(key);
    if (list) list.push(row);
    else rowsByParameter.set(key, [row]);
  }

  const transitions: DetectedTransition[] = [];
  const parameterLabels: string[] = [];
  const analogSummaries: AnalogSummary[] = [];
  const numericSeriesByKey = new Map<string, Array<{ timeSec: number; value: number }>>();
  const parameterMetaByKey = new Map<
    string,
    { label: string; parameterDid: string; name: string; unit: string }
  >();
  const analogKeys = new Set<string>();
  const labelByKey = new Map<string, string>();
  const stateSummaries: StateSummary[] = [];
  let calculatedParameters = 0;

  for (const [key, rawRows] of rowsByParameter) {
    const rows = [...rawRows].sort((a, b) => a.timestampMs - b.timestampMs);
    const first = rows[0];
    const explicit = series.parameters.find((parameter) => parameter.key === key)?.name;
    const parameterDid = `${first.ecu}/${first.did}`;
    const name = first.parameterName || explicit || key;
    const label = `${parameterDid} ${name}`;
    const formula = (context.formulas?.[key] ?? '').trim();
    const unit = (context.units?.[key] ?? '').trim();
    labelByKey.set(key, label);
    parameterMetaByKey.set(key, { label, parameterDid, name, unit });
    if (formula) calculatedParameters++;
    parameterLabels.push(
      formula ? `${label} — calculé (${formula}${unit ? `, unité ${unit}` : ''})` : label,
    );
    let previous: { value: string; numeric: number | null } | null = null;
    const numericValues: number[] = [];
    const numericSamples: Array<{ timeSec: number; value: number }> = [];
    const stateSamples: Array<{ timeSec: number; value: string }> = [];
    for (const row of rows) {
      const raw = row.rawValue.trim();
      if (!raw || raw === '—') continue;
      let value = raw;
      let numeric: number | null = row.value;
      if (numeric == null) {
        const parsed = Number(raw.replace(',', '.'));
        numeric = Number.isFinite(parsed) ? parsed : null;
      }
      if (formula) {
        const evaluated = evaluateFormula(formula, {
          raw: row.value,
          hex: row.value,
          dataHex: row.dataHex,
        });
        if (evaluated.ok && evaluated.value != null) {
          value = `${formatComputedValue(evaluated.value)}${unit ? ` ${unit}` : ''}`;
          numeric = evaluated.value;
        }
      }
      const timeSec = (row.timestampMs - series.startMs) / 1000;
      stateSamples.push({ timeSec, value });
      if (numeric != null && Number.isFinite(numeric)) {
        numericValues.push(numeric);
        numericSamples.push({ timeSec, value: numeric });
      }
      if (previous && (previous.numeric !== numeric || previous.value !== value)) {
        const changed =
          previous.numeric != null && numeric != null
            ? previous.numeric !== numeric
            : previous.value !== value;
        if (changed) {
          transitions.push({
            timeSec,
            parameterKey: key,
            parameterDid,
            parameterName: name,
            parameterLabel: label,
            from: previous.value,
            to: value,
            kind: classifyTransition(previous.value, value, previous.numeric, numeric),
          });
        }
      }
      previous = { value, numeric };
    }
    numericSeriesByKey.set(key, numericSamples);
    const states = computeStateSummary(
      parameterDid,
      name,
      label,
      stateSamples,
      durationSec,
    );
    if (states) stateSummaries.push(states);
    if (numericValues.length >= 2) {
      const distinct = new Set(numericValues.map((entry) => Math.round(entry * 1e9) / 1e9));
      const purelyBinary = [...distinct].every((entry) => entry === 0 || entry === 1);
      const analogHint = Boolean(formula || unit || ANALOG_NAME_RE.test(label));
      if (analogHint || (!purelyBinary && distinct.size >= 2)) {
        analogKeys.add(key);
        const total = numericValues.reduce((sum, entry) => sum + entry, 0);
        analogSummaries.push({
          label,
          parameterDid,
          name,
          mean: total / numericValues.length,
          min: Math.min(...numericValues),
          max: Math.max(...numericValues),
          count: numericValues.length,
          unit,
        });
      }
    }
  }
  const debounced = filterDebouncedTransitions(transitions);
  const activeTransitions = debounced.kept;
  const ignoredDebounces = debounced.ignored;
  const simultaneousGroups: DetectedTransition[][] = [];
  for (let index = 0; index < activeTransitions.length; ) {
    const group: DetectedTransition[] = [activeTransitions[index]];
    let next = index + 1;
    while (
      next < activeTransitions.length &&
      activeTransitions[next].timeSec - activeTransitions[index].timeSec <=
        SIMULTANEOUS_WINDOW_SEC
    ) {
      if (
        activeTransitions[next].parameterKey !== activeTransitions[index].parameterKey
      ) {
        group.push(activeTransitions[next]);
      }
      next++;
    }
    if (group.length >= 2) {
      simultaneousGroups.push(group);
      index = next;
    } else {
      index++;
    }
  }

  const actions = extractActions(segments);
  const negatedActions = actions.filter((action) => action.negated).length;
  const actionable = actions.filter((action) => !action.negated);
  const dictionary = [
    ...DEFAULT_OBJECT_DICTIONARY,
    ...(context.objectDictionary ?? []),
  ];
  const synonymsByKey = context.objectSynonyms ?? {};

  // Appariement global par meilleur score (contrainte d'ordre dans un même segment).
  interface Candidate {
    action: DetectedAction;
    transition: DetectedTransition;
    score: number;
    deltaSec: number;
  }
  const candidates: Candidate[] = [];
  for (const action of actionable) {
    for (const transition of activeTransitions) {
      const kindScore = kindCompatibilityScore(action.kind, transition.kind);
      if (kindScore == null) continue;
      const delta = transition.timeSec - action.timeSec;
      if (
        delta < -CORRELATION_TOLERANCE_BEFORE_SEC ||
        delta > adaptiveWindowSec
      ) {
        continue;
      }
      const temporalScore =
        40 * (1 - Math.max(0, delta) / adaptiveWindowSec) * (delta < 0 ? 0.8 : 1);
      const semanticScore = semanticScoreForPair({
        segmentText: action.segmentText,
        parameterKey: transition.parameterKey,
        parameterLabel: transition.parameterLabel,
        dictionary,
        synonymsByKey,
        labelByKey,
      });
      let targetScore = 0;
      if (action.targetValue != null) {
        const toNumeric = parseNumericValue(transition.to);
        if (toNumeric != null) {
          targetScore = Math.abs(toNumeric - action.targetValue) < 1e-6 ? 12 : -4;
        }
      }
      const score = Math.max(1, kindScore + temporalScore + semanticScore + targetScore);
      candidates.push({ action, transition, score, deltaSec: delta });
    }
  }
  candidates.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (Math.abs(a.deltaSec) !== Math.abs(b.deltaSec)) {
      return Math.abs(a.deltaSec) - Math.abs(b.deltaSec);
    }
    if (a.action.timeSec !== b.action.timeSec) return a.action.timeSec - b.action.timeSec;
    return a.action.orderInSegment - b.action.orderInSegment;
  });
  const usedActions = new Set<DetectedAction>();
  const usedTransitions = new Set<DetectedTransition>();
  const matches: InterpretationMatch[] = [];
  for (const candidate of candidates) {
    if (usedActions.has(candidate.action) || usedTransitions.has(candidate.transition)) {
      continue;
    }
    const orderOk = matches.every((other) => {
      if (other.action.segmentIndex !== candidate.action.segmentIndex) return true;
      if (other.action.orderInSegment < candidate.action.orderInSegment) {
        return other.transition.timeSec <= candidate.transition.timeSec;
      }
      if (other.action.orderInSegment > candidate.action.orderInSegment) {
        return other.transition.timeSec >= candidate.transition.timeSec;
      }
      return true;
    });
    if (!orderOk) continue;
    const confidence: MatchConfidence =
      candidate.score >= 75 ? 'high' : candidate.score >= 50 ? 'medium' : 'low';
    usedActions.add(candidate.action);
    usedTransitions.add(candidate.transition);
    matches.push({
      action: candidate.action,
      transition: candidate.transition,
      deltaSec: candidate.deltaSec,
      score: candidate.score,
      confidence,
    });
  }
  matches.sort((a, b) => {
    if (a.action.timeSec !== b.action.timeSec) return a.action.timeSec - b.action.timeSec;
    return a.action.orderInSegment - b.action.orderInSegment;
  });
  const unexplainedTransitions = activeTransitions.filter(
    (transition) => !usedTransitions.has(transition),
  );
  const latencies = computeLatencyStats(matches);
  const analogImpacts = computeAnalogImpacts(
    actions,
    numericSeriesByKey,
    parameterMetaByKey,
    analogKeys,
  );
  const analogCorrelations = computeAnalogCorrelations(
    numericSeriesByKey,
    parameterMetaByKey,
    analogKeys,
  );

  const gps = context.gps ?? null;
  const gpsOffsetSec = gps?.offsetSec ?? 0;
  const gpsPositionAtMaster = (timeSec: number) => {
    if (!gps || !gps.track.hasTimestamps) return null;
    const targetMs = series.startMs + (timeSec + gpsOffsetSec) * 1000;
    return gpxPositionAt(gps.track, targetMs);
  };
  const gpsActionContext = (action: DetectedAction): string => {
    if (!gps || !gps.track.hasTimestamps) return '';
    const targetMs = series.startMs + (action.timeSec + gpsOffsetSec) * 1000;
    const position = gpxPositionAt(gps.track, targetMs);
    if (!position) return ' · GPS hors plage';
    const speed = gpsSpeedAt(gps.track, targetMs);
    const motion =
      speed == null
        ? ''
        : speed <= GPS_STOP_SPEED_MPS
          ? " · à l'arrêt"
          : ` · en roulant à ${formatGpsSpeed(speed)}`;
    return ` · GPS ${formatCoordinate(position.lat, position.lon)}${
      position.ele != null ? ` (${Math.round(position.ele)} m)` : ''
    } · ${formatGpsDistance(position.distanceMeters)} du départ${motion}`;
  };

  // Vérifications de cohérence.
  const coherenceChecks: CoherenceCheck[] = [];
  const outsideCapture = actions.filter(
    (action) => action.timeSec < -0.001 || action.timeSec > durationSec + 0.001,
  ).length;
  coherenceChecks.push(
    outsideCapture > 0
      ? {
          level: 'warn',
          message: `${outsideCapture} annonce(s) hors de la plage horaire de la capture (0 → ${formatClock(durationSec)}).`,
        }
      : {
          level: 'ok',
          message: 'Toutes les annonces du transcript sont dans la plage horaire de la capture.',
        },
  );
  if (gps && gps.track.hasTimestamps) {
    const outsideGps = actions.filter((action) => !gpsPositionAtMaster(action.timeSec)).length;
    coherenceChecks.push(
      outsideGps > 0
        ? {
            level: 'warn',
            message: `${outsideGps} annonce(s) hors de la plage horaire du GPX : position GPS indisponible.`,
          }
        : {
            level: 'ok',
            message: 'Toutes les annonces sont couvertes par la trace GPS.',
          },
    );
    if (Math.abs(gpsOffsetSec) > 0.0001) {
      coherenceChecks.push({
        level: 'ok',
        message: `Offset GPS appliqué : ${formatSigned(gpsOffsetSec)}.`,
      });
    }
  }
  if (context.audioOffsetSec != null && Math.abs(context.audioOffsetSec) > 0.0001) {
    coherenceChecks.push({
      level: 'ok',
      message: `Offset audio appliqué : ${formatSigned(context.audioOffsetSec)}.`,
    });
  }
  if (ignoredDebounces > 0) {
    coherenceChecks.push({
      level: 'ok',
      message: `${ignoredDebounces} transition(s) transitoire(s) < ${DEBOUNCE_SEC} s ignorée(s) (anti-rebond).`,
    });
  }
  if (negatedActions > 0) {
    coherenceChecks.push({
      level: 'ok',
      message: `${negatedActions} annonce(s) négative(s) écartée(s) de la corrélation.`,
    });
  }
  const lowConfidence = matches.filter((match) => match.confidence === 'low').length;
  if (lowConfidence > 0) {
    coherenceChecks.push({
      level: 'warn',
      message: `${lowConfidence} association(s) de faible confiance à vérifier.`,
    });
  }
  const unmatchedActions = actionable.length - matches.length;
  if (unmatchedActions > 0) {
    coherenceChecks.push({
      level: 'warn',
      message: `${unmatchedActions} annonce(s) sans transition correspondante dans la fenêtre de ${formatRate(adaptiveWindowSec)} s.`,
    });
  }
  if (unexplainedTransitions.length > 0) {
    coherenceChecks.push({
      level: 'warn',
      message: `${unexplainedTransitions.length} changement(s) sans annonce du transcript.`,
    });
  }

  const gpsSpeeds = gps ? computeGpsSpeeds(gps.track) : { average: null, max: null };
  const gpsStops = gps
    ? computeGpsStops(gps.track, series.startMs, gpsOffsetSec)
    : [];

  // Synthèse en langage naturel (déterministe, locale).
  const narrativeSentences: string[] = [];
  narrativeSentences.push(
    `La capture ${series.fileName} dure ${formatClock(durationSec)} et comporte ${series.rows.length} mesure(s) sur ${series.parameters.length} paramètre(s).`,
  );
  if (segments.length === 0) {
    narrativeSentences.push('Aucun transcript n’est fourni : seules les données OBD et le GPS sont analysés.');
  } else if (actions.length === 0) {
    narrativeSentences.push('Le transcript ne contient aucune annonce d’action explicite.');
  } else {
    const low = matches.filter((match) => match.confidence === 'low').length;
    narrativeSentences.push(
      `Le transcript contient ${actions.length} annonce(s) d’action${negatedActions > 0 ? ` dont ${negatedActions} négative(s) écartée(s)` : ''} ; ${matches.length} association(s) avec un changement d’état ont été retenues${low > 0 ? `, dont ${low} de faible confiance` : ''}.`,
    );
  }
  const globalLatency = latencies[0];
  if (globalLatency) {
    narrativeSentences.push(
      `Le délai médian de réaction est de ${formatSigned(globalLatency.medianSec)} (min ${formatSigned(globalLatency.minSec)}, max ${formatSigned(globalLatency.maxSec)}).`,
    );
  }
  if (unexplainedTransitions.length > 0) {
    narrativeSentences.push(
      `${unexplainedTransitions.length} changement(s) d’état restent sans annonce correspondante.`,
    );
  } else if (activeTransitions.length > 0) {
    narrativeSentences.push('Tous les changements observés sont associés à une annonce du transcript.');
  }
  if (simultaneousGroups.length > 0) {
    narrativeSentences.push(
      `${simultaneousGroups.length} groupe(s) de changements simultanés entre paramètres ont été repérés (corrélations possibles).`,
    );
  }
  if (analogCorrelations.length > 0) {
    narrativeSentences.push(
      `${analogCorrelations.length} corrélation(s) forte(s) entre paramètres analogiques ont été mesurées (statistiques, sans preuve de causalité).`,
    );
  }
  if (gps && gps.track.hasTimestamps) {
    narrativeSentences.push(
      `Le trajet GPS « ${gps.fileName} » couvre ${formatGpsDistance(gps.track.distanceMeters)} en ${formatClock(gps.track.durationSec)}${gpsSpeeds.average != null ? ` (vitesse moyenne ${formatGpsSpeed(gpsSpeeds.average)})` : ''} avec ${gpsStops.length} arrêt(s) détecté(s).`,
    );
  } else if (gps) {
    narrativeSentences.push('Le fichier GPX ne contient pas d’horodatage exploitable.');
  } else {
    narrativeSentences.push('Aucune trace GPS n’est chargée.');
  }
  if (analogSummaries.length > 0) {
    narrativeSentences.push(
      `${analogSummaries.length} paramètre(s) analogique(s) ont été résumés${analogImpacts.length > 0 ? ` et ${analogImpacts.length} variation(s) significative(s) observée(s) autour des actions` : ''}.`,
    );
  }
  const narrative = narrativeSentences.join(' ');

  const lines: string[] = [];
  lines.push(`Interprétation du test — ${series.fileName}`);
  lines.push('');
  lines.push('Synthèse en langage naturel');
  lines.push(narrative);
  lines.push('');

  const vehicle = context.vehicle;
  const vehicleLines: string[] = [];
  if (vehicle) {
    const entries: Array<[string, string]> = [
      ['Année', vehicle.year],
      ['Modèle', vehicle.model],
      ['Finition', vehicle.trim],
      ['Version', vehicle.version],
      ['Batterie', vehicle.battery],
      ['Pays', vehicle.country],
      ['Dongle OBD2', vehicle.dongle],
    ];
    for (const [label, value] of entries) {
      if ((value ?? '').trim()) vehicleLines.push(`- ${label} : ${value.trim()}`);
    }
  }
  lines.push('Véhicule');
  if (vehicleLines.length > 0) {
    lines.push(...vehicleLines);
  } else {
    lines.push('- Informations véhicule non renseignées (menu Paramètres).');
  }
  lines.push('');

  const involvedAddresses: string[] = [];
  const seenAddresses = new Set<string>();
  for (const row of series.rows) {
    const address = normalizeEcuAddress(row.ecu);
    if (!address || seenAddresses.has(address)) continue;
    seenAddresses.add(address);
    involvedAddresses.push(address);
  }
  const ecus = context.ecus ?? [];
  lines.push('Calculateurs concernés');
  if (involvedAddresses.length === 0) {
    lines.push('- Aucun ECU identifié dans les données.');
  } else {
    for (const address of involvedAddresses) {
      const matchingRow = series.rows.find(
        (row) => normalizeEcuAddress(row.ecu) === address,
      );
      const ecu =
        ecus.find((entry) => normalizeEcuAddress(entry.address) === address) ??
        ecus.find(
          (entry) =>
            !!matchingRow?.ecuName &&
            entry.name.toUpperCase() === matchingRow.ecuName.trim().toUpperCase(),
        );
      lines.push(formatEcuLine(address, ecu));
    }
  }
  lines.push('');

  lines.push('Données analysées');
  lines.push(`- Durée : ${formatClock(durationSec)}`);
  lines.push(
    `- Mesures : ${series.rows.length} (${formatRate(rate)} mesures/s)`,
  );
  lines.push(`- Paramètres suivis : ${series.parameters.length}`);
  if (calculatedParameters > 0) {
    lines.push(`- Valeurs calculées utilisées : ${calculatedParameters} paramètre(s) avec formule`);
  }
  for (const label of parameterLabels) {
    lines.push(`  · ${label}`);
  }
  if (analogSummaries.length > 0) {
    lines.push('');
    lines.push('Valeurs moyennes (paramètres analogiques)');
    const headers = ['Paramètre', 'Nom DID', 'Moyenne', 'Min', 'Max', 'Nb mesures'];
    const rows = analogSummaries.map((summary) => {
      const suffix = summary.unit ? ` ${summary.unit}` : '';
      return [
        summary.parameterDid,
        summary.name,
        `${formatNumber(summary.mean)}${suffix}`,
        `${formatNumber(summary.min)}${suffix}`,
        `${formatNumber(summary.max)}${suffix}`,
        String(summary.count),
      ];
    });
    lines.push(...formatAlignedTable(headers, rows));
  }
  lines.push('');
  lines.push('Trajet GPS');
  if (!gps) {
    lines.push('- Aucun fichier GPX chargé : interprétation limitée aux données OBD et au transcript.');
  } else {
    const track = gps.track;
    const timed = track.timedPoints;
    lines.push(
      `- Fichier : ${gps.fileName} — ${track.points.length} point(s)${
        track.hasTimestamps
          ? ` dont ${timed.length} horodaté(s)`
          : ' (horodatages absents)'
      }`,
    );
    lines.push(`- Distance : ${formatGpsDistance(track.distanceMeters)}`);
    if (track.hasTimestamps && track.startTimeMs != null && track.endTimeMs != null) {
      lines.push(
        `- Durée de la trace : ${formatClock(track.durationSec)} (${formatTimestampLocal(track.startTimeMs)} → ${formatTimestampLocal(track.endTimeMs)})`,
      );
      if (gpsSpeeds.average != null) {
        const maxPart = gpsSpeeds.max != null ? ` · maximale ${formatGpsSpeed(gpsSpeeds.max)}` : '';
        lines.push(`- Vitesse : moyenne ${formatGpsSpeed(gpsSpeeds.average)}${maxPart}`);
      }
      const elevations = track.points
        .map((point) => point.ele)
        .filter((ele): ele is number => ele != null && Number.isFinite(ele));
      if (elevations.length > 0) {
        lines.push(
          `- Altitude : min ${Math.round(Math.min(...elevations))} m · max ${Math.round(Math.max(...elevations))} m`,
        );
      }
      const sign = gpsOffsetSec > 0 ? '+' : '';
      lines.push(
        `- Synchronisation : décalage GPX ${sign}${gpsOffsetSec.toFixed(2).replace('.', ',')} s par rapport à la capture`,
      );
      const first = timed[0];
      const last = timed[timed.length - 1];
      lines.push(
        `- Départ : ${formatCoordinate(first.lat, first.lon)}${
          first.ele != null ? ` (${Math.round(first.ele)} m)` : ''
        } · Arrivée : ${formatCoordinate(last.lat, last.lon)}${
          last.ele != null ? ` (${Math.round(last.ele)} m)` : ''
        }`,
      );
      if (gpsStops.length > 0) {
        lines.push(`- Arrêts détectés : ${gpsStops.length}`);
        for (const stop of gpsStops) {
          lines.push(
            `  · ${formatClock(stop.startSec)} → ${formatClock(stop.endSec)} (${formatNumber(stop.durationSec)} s à ${formatCoordinate(stop.lat, stop.lon)})`,
          );
        }
      } else {
        lines.push("- Arrêts détectés : aucun (vitesse > 1 km/h ou arrêt < 3 s).");
      }
    } else {
      lines.push(
        '- Horodatages absents : la corrélation temporelle du trajet avec la capture est impossible.',
      );
    }
  }
  lines.push('');
  lines.push('Chronologie des changements');
  if (activeTransitions.length === 0) {
    lines.push("- Aucun changement d'état détecté sur la période analysée.");
  } else {
    for (const transition of activeTransitions) {
      lines.push(
        `- ${formatClock(transition.timeSec)} — ${transition.parameterLabel} : ${transition.from} → ${transition.to}`,
      );
    }
  }
  lines.push('');
  lines.push('Changements simultanés (corrélations possibles)');
  if (simultaneousGroups.length === 0) {
    lines.push("- Aucun changement simultané entre plusieurs paramètres détecté.");
  } else {
    const shown = simultaneousGroups.slice(0, 12);
    for (const group of shown) {
      const details = group
        .map(
          (transition) =>
            `${transition.parameterLabel} : ${transition.from} → ${transition.to}`,
        )
        .join(' ; ');
      lines.push(
        `- ${formatClock(group[0].timeSec)} — ${group.length} changements en ≤ ${formatRate(SIMULTANEOUS_WINDOW_SEC)} s : ${details}`,
      );
    }
    const hidden = simultaneousGroups.length - shown.length;
    if (hidden > 0) lines.push(`- … et ${hidden} autre(s) groupe(s) simultané(s).`);
  }
  lines.push('');
  lines.push('Corrélations entre paramètres (courbes analogiques)');
  if (analogCorrelations.length === 0) {
    lines.push("- Aucune corrélation forte (|r| ≥ 0,65) détectée entre paramètres analogiques.");
  } else {
    for (const correlation of analogCorrelations) {
      const sign = correlation.coefficient >= 0 ? '+' : '';
      lines.push(
        `- ${correlation.parameterDidA} ${correlation.nameA} ↔ ${correlation.parameterDidB} ${correlation.nameB} : r = ${sign}${correlation.coefficient.toFixed(2).replace('.', ',')} (${correlationStrengthLabel(correlation.coefficient)}, n=${correlation.sampleCount})`,
      );
    }
    lines.push('- Une corrélation statistique ne prouve pas une relation de cause à effet.');
  }
  lines.push('');
  lines.push('États et durées');
  if (stateSummaries.length === 0) {
    lines.push('- Aucun état mesurable.');
  } else {
    for (const summary of stateSummaries) {
      const states = summary.states
        .slice(0, 6)
        .map(
          (state) =>
            `${state.state} → ${formatClock(state.totalSec)} (${state.episodes} épisode(s), moyenne ${formatClock(state.averageSec)})`,
        )
        .join(' ; ');
      const extra =
        summary.states.length > 6
          ? ` ; +${summary.states.length - 6} autre(s) état(s)`
          : '';
      lines.push(`- ${summary.label} : ${states}${extra}`);
    }
  }
  lines.push('');
  lines.push('Annonces du transcript');
  if (segments.length === 0) {
    lines.push('- Aucun transcript disponible : analyse limitée aux données.');
  } else if (actions.length === 0) {
    lines.push("- Aucune action explicite détectée dans le transcript.");
  } else {
    const matchByAction = new Map<DetectedAction, InterpretationMatch>();
    for (const match of matches) matchByAction.set(match.action, match);
    for (const action of actions) {
      const match = matchByAction.get(action);
      const gpsNote = gpsActionContext(action);
      const meta = [
        action.negated ? 'négation détectée — écartée' : '',
        action.tense === 'future' ? 'annonce au futur' : '',
        action.tense === 'past' ? 'constat passé' : '',
        action.targetValue != null ? `consigne ${formatNumber(action.targetValue)}` : '',
      ].filter(Boolean);
      const metaNote = meta.length > 0 ? ` [${meta.join(' · ')}]` : '';
      const head = `- ${formatClock(action.timeSec)} — ${actionLabel(action.kind)} (« ${action.segmentText} »)${metaNote}${gpsNote}`;
      if (match) {
        const confidenceNote =
          match.confidence === 'low'
            ? ' [FAIBLE CONFIANCE]'
            : match.confidence === 'medium'
              ? ' [confiance moyenne]'
              : '';
        lines.push(
          `${head} → ${formatClock(match.transition.timeSec)} ${match.transition.parameterLabel} : ${match.transition.from} → ${match.transition.to} (décalage ${formatSigned(match.deltaSec)})${confidenceNote}.`,
        );
      } else if (action.negated) {
        lines.push(`${head} → ignorée (négation).`);
      } else {
        const gpsOutside =
          gps && gps.track.hasTimestamps && !gpsPositionAtMaster(action.timeSec)
            ? ' [À VÉRIFIER : position GPS indisponible]'
            : '';
        lines.push(
          `${head} → aucune transition correspondante dans la fenêtre analysée.${gpsOutside}`,
        );
      }
    }
  }
  lines.push('');
  lines.push('Synthèse des associations');
  const tableRows: MatchTableRow[] = [];
  const matchByAction = new Map<DetectedAction, InterpretationMatch>();
  for (const match of matches) matchByAction.set(match.action, match);
  for (const action of actions) {
    const match = matchByAction.get(action);
    tableRows.push({
      actionTimeSec: action.timeSec,
      actionKind: action.kind,
      actionLabel: actionLabel(action.kind),
      segmentText: action.segmentText,
      matched: !!match && !action.negated,
      negated: action.negated,
      parameterDid: match ? match.transition.parameterDid : '—',
      parameterName: match ? match.transition.parameterName : '—',
      parameterLabel: match ? match.transition.parameterLabel : '—',
      reactionTimeSec: match ? match.transition.timeSec : null,
      deltaSec: match ? match.deltaSec : null,
      confidence: match ? match.confidence : null,
      gpsContext: gpsActionContext(action).replace(/^ · /, ''),
    });
  }
  if (tableRows.length === 0) {
    lines.push('- Aucune annonce à synthétiser.');
  } else {
    const headers = [
      'Heure',
      'Action',
      'Extrait',
      'Paramètre',
      'Nom DID',
      'Réaction',
      'Décalage',
      'Confiance',
    ];
    const rows = tableRows.map((row) => [
      formatClock(row.actionTimeSec),
      row.actionLabel,
      row.segmentText,
      row.negated ? '— (négation)' : row.parameterDid,
      row.negated ? '—' : row.parameterName,
      row.reactionTimeSec != null ? formatClock(row.reactionTimeSec) : '—',
      row.deltaSec != null ? formatSigned(row.deltaSec) : '—',
      row.negated ? '—' : row.confidence ? confidenceLabel(row.confidence) : 'à vérifier',
    ]);
    lines.push(...formatAlignedTable(headers, rows));
  }
  lines.push('');
  lines.push('Effets sur les paramètres analogiques');
  if (analogImpacts.length === 0) {
    lines.push(
      analogSummaries.length > 0
        ? '- Aucune variation significative détectée autour des actions.'
        : '- Aucun paramètre analogique disponible.',
    );
  } else {
    for (const impact of analogImpacts) {
      const suffix = impact.unit ? ` ${impact.unit}` : '';
      lines.push(
        `- ${formatClock(impact.timeSec)} — ${actionLabel(impact.actionKind)} (« ${impact.actionSegment} ») : ${impact.parameterLabel} ${formatNumber(impact.beforeMean)}${suffix} → ${formatNumber(impact.afterMean)}${suffix} (${impact.delta >= 0 ? '+' : ''}${formatNumber(impact.delta)}${suffix} ; moyenne ${ANALOG_BEFORE_SEC} s avant / ${ANALOG_AFTER_SEC} s après, ${impact.countBefore}/${impact.countAfter} mesures).`,
      );
    }
  }
  lines.push('');
  lines.push('Latences de réaction');
  if (latencies.length === 0) {
    lines.push('- Aucune association pour calculer une latence.');
  } else {
    for (const stat of latencies) {
      lines.push(
        `- ${stat.label} : ${stat.count} mesure(s) — médiane ${formatSigned(stat.medianSec)} (min ${formatSigned(stat.minSec)} · max ${formatSigned(stat.maxSec)}).`,
      );
    }
  }
  lines.push('');
  lines.push('Vérifications de cohérence');
  for (const check of coherenceChecks) {
    lines.push(
      `- [${check.level === 'ok' ? 'OK' : 'À VÉRIFIER'}] ${check.message}`,
    );
  }
  lines.push('');
  lines.push('Conclusion');
  if (actionable.length > 0) {
    if (matches.length === actionable.length) {
      lines.push(
        `- Les ${actionable.length} annonce(s) d'action sont associées à un changement d'état cohérent (${matches.length}/${actionable.length}).`,
      );
    } else if (matches.length > 0) {
      lines.push(
        `- ${matches.length} annonce(s) sur ${actionable.length} sont associées à un changement d'état cohérent.`,
      );
    } else {
      lines.push(
        "- Aucune annonce du transcript n'a pu être reliée à un changement d'état dans la fenêtre analysée.",
      );
    }
    const unexplained = activeTransitions.length - usedTransitions.size;
    if (unexplained > 0) {
      lines.push(
        `- ${unexplained} changement(s) observé(s) ne sont pas associés à une annonce du transcript.`,
      );
    } else if (activeTransitions.length > 0) {
      lines.push("- Tous les changements observés sont cohérents avec les annonces.");
    }
  } else if (activeTransitions.length > 0) {
    lines.push(
      `- Le test présente ${activeTransitions.length} changement(s) d'état, sans transcript pour les relier à des actions annoncées.`,
    );
  } else {
    lines.push("- Aucun changement d'état n'a été détecté pendant la période analysée.");
  }
  lines.push(
    `- Limites : analyse locale par règles (mots-clés, négation/futur, appariement par score), fenêtre de corrélation adaptative de ${formatRate(adaptiveWindowSec)} s, cadence de ${formatRate(rate)} mesures/s${calculatedParameters > 0 ? ', valeurs calculées via les formules saisies' : ''}${gps ? ', positions GPS interpolées sur la trace synchronisée' : ', aucune donnée GPS fournie'}.`,
  );

  return {
    text: lines.join('\n'),
    transitions: activeTransitions,
    actions,
    matches,
    analogSummaries,
    analogImpacts,
    analogCorrelations,
    simultaneousGroups,
    stateSummaries,
    latencies,
    gpsStops,
    coherenceChecks,
    tableRows,
    narrative,
    unexplainedTransitions,
    adaptiveWindowSec,
    ignoredDebounces,
    negatedActions,
  };
}
