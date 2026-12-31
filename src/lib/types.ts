export class CsvParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CsvParseError';
  }
}

export interface SeriesRow {
  /** Index chronologique (0..n-1) après tri éventuel. */
  index: number;
  timestampMs: number;
  ecu: string;
  ecuName: string;
  did: string;
  parameterKey: string;
  parameterName: string;
  /** Valeur brute décimale issue de `data`. */
  rawValue: string;
  /** Trame reçue complète (`trame_recue`). */
  rawFrame: string;
  /** Contenu brut de `data` (hexadécimal). */
  dataHex: string;
  nrc: string;
  durationMs: number | null;
  sentFrame: string;
  message: string;
  /** Valeur numérique (approximation double au-delà de 2^53) pour les graphiques. */
  value: number | null;
}

export interface SeriesPoint {
  seq: number;
  timestampMs: number;
  rawValue: string;
  rawFrame: string;
  value: number | null;
  rowIndex: number;
  /** Libellé affiché dans les info-bulles pour une courbe calculée. */
  displayText?: string;
  /** Complément affiché en petit dans les info-bulles (ex. « brut 184 »). */
  displaySub?: string;
}

export interface ParameterSeries {
  key: string;
  ecu: string;
  did: string;
  name: string;
  points: SeriesPoint[];
  min: number;
  max: number;
  /** Bornes robustes utilisées pour l'échelle Y (valeurs extrêmes isolées exclues). */
  scaleMin?: number;
  scaleMax?: number;
  hasNumeric: boolean;
  meanIntervalMs: number | null;
  medianIntervalMs: number | null;
}

export interface SeriesData {
  kind: 'series';
  fileName: string;
  /** Taille du fichier CSV en octets, quand connue. */
  fileSize?: number;
  rows: SeriesRow[];
  parameters: ParameterSeries[];
  startMs: number;
  endMs: number;
  durationMs: number;
  warnings: string[];
  ignoredRows: number;
  outOfOrder: boolean;
  /** Formules lues dans les colonnes optionnelles `formule` (par couple ECU-DID). */
  embeddedFormulas?: Record<string, string>;
  /** Unités lues dans la colonne optionnelle `unite` (par couple ECU-DID). */
  embeddedUnits?: Record<string, string>;
}

export interface LogRow {
  index: number;
  timestampMs: number;
  event: string;
  ecuAddress: string;
  ecuName: string;
  did: string;
  parameterName: string;
  nrc: string;
  durationMs: number | null;
  sentFrame: string;
  receivedFrame: string;
  /** Colonne `data` (hexadécimal). */
  data: string;
  message: string;
}

export interface LogData {
  kind: 'log';
  fileName: string;
  rows: LogRow[];
  warnings: string[];
  ignoredRows: number;
  /** Formules lues dans une colonne optionnelle `formule` (par couple ECU-DID). */
  embeddedFormulas?: Record<string, string>;
  /** Unités lues dans une colonne optionnelle `unite` (par couple ECU-DID). */
  embeddedUnits?: Record<string, string>;
}

export type CsvKind = 'series' | 'log' | 'unknown';
