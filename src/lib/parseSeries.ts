import { computeDisplayRange, type DisplayRange } from './chartMath';
import { parseCsv } from './csv';
import { isSentinelDataHex } from './formula';
import { parseIsoTimestamp } from './time';
import {
  CsvParseError,
  type ParameterSeries,
  type SeriesData,
  type SeriesPoint,
  type SeriesRow,
} from './types';

export function normalizeDid(raw: string): string {
  const cleaned = raw.trim().replace(/^0x/i, '').replace(/\s+/g, '').toUpperCase();
  if (/^[0-9A-F]{1,4}$/.test(cleaned)) return cleaned.padStart(4, '0');
  return cleaned;
}

export function normalizeEcu(raw: string): string {
  return raw.trim().replace(/^0x/i, '').replace(/\s+/g, '').toUpperCase();
}

/** Formate un DID hexadécimal en octets espacés (ex. `02D2` -> `02 D2`). */
export function formatDidBytes(did: string): string {
  const cleaned = did.trim().replace(/^0x/i, '').replace(/\s+/g, '').toUpperCase();
  if (!/^[0-9A-F]+$/.test(cleaned) || cleaned.length % 2 !== 0) return did;
  const pairs = cleaned.match(/.{2}/g);
  return pairs ? pairs.join(' ') : did;
}

/** Formate une trame hexadécimale en octets séparés (ex. `22 02D2` -> `22 02 D2`). */
export function normalizeFrame(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || !/^[0-9a-fA-F ]+$/.test(trimmed)) return trimmed;
  const bytes: string[] = [];
  for (const token of trimmed.split(/\s+/)) {
    if (token.length <= 2) {
      bytes.push(token.toUpperCase().padStart(2, '0'));
      continue;
    }
    const pairs = token.match(/.{1,2}/g) ?? [];
    for (const pair of pairs) bytes.push(pair.toUpperCase());
  }
  return bytes.join(' ');
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

function findColumn(header: string[], name: string): number {
  return header.indexOf(name);
}

/** Convertit `data` (hexadécimal, éventuellement plusieurs octets espacés) en entier. */
export function parseHexData(raw: string): { decimal: string; value: number | null } {
  const cleaned = raw.trim().replace(/^0x/i, '').replace(/\s+/g, '');
  if (cleaned === '' || !/^[0-9a-fA-F]+$/.test(cleaned)) {
    return { decimal: '', value: null };
  }
  try {
    const big = BigInt(`0x${cleaned}`);
    const value = Number(big);
    if (!Number.isFinite(value)) return { decimal: '', value: null };
    return { decimal: big.toString(10), value };
  } catch {
    return { decimal: '', value: null };
  }
}

/**
 * Bornes d'affichage robustes d'un paramètre : les valeurs issues d'un `data`
 * sentinelle (octets `FF`) sont ignorées pour l'échelle Y, sauf s'il n'existe
 * aucune autre valeur numérique.
 */
export function computeParameterScaleRange(
  points: readonly SeriesPoint[],
  rows: readonly SeriesRow[],
  options: { trimOutliers?: boolean } = { trimOutliers: false },
): DisplayRange | null {
  const finite = points.filter(
    (point): point is SeriesPoint & { value: number } =>
      point.value != null && Number.isFinite(point.value),
  );
  if (finite.length === 0) return null;
  const meaningful = finite.filter(
    (point) => !isSentinelDataHex(rows[point.rowIndex]?.dataHex),
  );
  const selected = meaningful.length > 0 ? meaningful : finite;
  return computeDisplayRange(
    selected.map((point) => point.value),
    options,
  );
}

interface SeriesBuildInput {
  fileName: string;
  parsed: Array<Omit<SeriesRow, 'index'>>;
  warnings: string[];
  ignoredRows: number;
  embeddedFormulas: Record<string, string>;
  embeddedUnits: Record<string, string>;
}

function buildSeriesData(input: SeriesBuildInput): SeriesData {
  const { fileName, parsed, warnings, ignoredRows, embeddedFormulas, embeddedUnits } = input;
  if (parsed.length === 0) {
    throw new CsvParseError(
      ignoredRows > 0
        ? 'Aucune ligne exploitable : horodatages invalides.'
        : 'Aucune mesure dans le fichier CSV série.',
    );
  }

  let outOfOrder = false;
  for (let i = 1; i < parsed.length; i++) {
    if (parsed[i].timestampMs < parsed[i - 1].timestampMs) {
      outOfOrder = true;
      break;
    }
  }
  if (outOfOrder) {
    parsed.sort((a, b) => a.timestampMs - b.timestampMs);
    warnings.push('Horodatages désordonnés : les lignes ont été triées chronologiquement.');
  }

  const rows: SeriesRow[] = parsed.map((row, index) => ({ ...row, index }));
  const parameterMap = new Map<string, ParameterSeries>();
  for (const row of rows) {
    let parameter = parameterMap.get(row.parameterKey);
    if (!parameter) {
      parameter = {
        key: row.parameterKey,
        ecu: row.ecu,
        did: row.did,
        name: row.parameterName,
        points: [],
        min: Number.POSITIVE_INFINITY,
        max: Number.NEGATIVE_INFINITY,
        hasNumeric: false,
        meanIntervalMs: null,
        medianIntervalMs: null,
      };
      parameterMap.set(row.parameterKey, parameter);
    }
    const point: SeriesPoint = {
      seq: parameter.points.length,
      timestampMs: row.timestampMs,
      rawValue: row.rawValue,
      rawFrame: row.rawFrame,
      value: row.value,
      rowIndex: row.index,
    };
    parameter.points.push(point);
    if (row.value != null) {
      parameter.hasNumeric = true;
      if (row.value < parameter.min) parameter.min = row.value;
      if (row.value > parameter.max) parameter.max = row.value;
    }
  }

  const parameters = [...parameterMap.values()];
  for (const parameter of parameters) {
    if (!parameter.hasNumeric) {
      parameter.min = 0;
      parameter.max = 0;
      parameter.scaleMin = 0;
      parameter.scaleMax = 0;
    } else {
      const range = computeParameterScaleRange(parameter.points, rows);
      if (range) {
        parameter.scaleMin = range.min;
        parameter.scaleMax = range.max;
      }
    }
    const intervals: number[] = [];
    for (let i = 1; i < parameter.points.length; i++) {
      const delta = parameter.points[i].timestampMs - parameter.points[i - 1].timestampMs;
      if (delta > 0) intervals.push(delta);
    }
    parameter.meanIntervalMs =
      intervals.length > 0
        ? intervals.reduce((sum, value) => sum + value, 0) / intervals.length
        : null;
    parameter.medianIntervalMs = median(intervals);
  }

  const startMs = rows[0].timestampMs;
  const endMs = rows[rows.length - 1].timestampMs;
  return {
    kind: 'series',
    fileName,
    rows,
    parameters,
    startMs,
    endMs,
    durationMs: endMs - startMs,
    warnings,
    ignoredRows,
    outOfOrder,
    ...(Object.keys(embeddedFormulas).length > 0 ? { embeddedFormulas } : {}),
    ...(Object.keys(embeddedUnits).length > 0 ? { embeddedUnits } : {}),
  };
}

/**
 * Format unifié EV Data à 12 colonnes :
 * `horodatage;evenement;nom_calculateur;adresse_ecu;did;nom_parametre;nrc;duree_ms;trame_envoyee;trame_recue;message;data`.
 * Seules les lignes `lecture_continue` sont retenues, et la valeur provient
 * exclusivement de `data` (hex) ; une ligne sans `data` reste présente avec une
 * valeur nulle, ce qui crée un trou sur la courbe.
 */
function parseUnifiedSeriesCsv(
  table: string[][],
  header: string[],
  fileName: string,
): SeriesData {
  const columns = {
    timestamp: findColumn(header, 'horodatage'),
    event: findColumn(header, 'evenement'),
    ecu: findColumn(header, 'adresse_ecu'),
    ecuName: findColumn(header, 'nom_calculateur'),
    did: findColumn(header, 'did'),
    name: findColumn(header, 'nom_parametre'),
    nrc: findColumn(header, 'nrc'),
    duration: findColumn(header, 'duree_ms'),
    sentFrame: findColumn(header, 'trame_envoyee'),
    rawFrame: findColumn(header, 'trame_recue'),
    message: findColumn(header, 'message'),
    data: findColumn(header, 'data'),
  };
  const required: Array<[keyof typeof columns, string]> = [
    ['timestamp', 'horodatage'],
    ['event', 'evenement'],
    ['ecu', 'adresse_ecu'],
    ['did', 'did'],
    ['name', 'nom_parametre'],
    ['data', 'data'],
    ['rawFrame', 'trame_recue'],
  ];
  const missing = required.filter(([key]) => columns[key] < 0).map(([, name]) => name);
  if (missing.length > 0) {
    throw new CsvParseError(
      `En-tête CSV série invalide : colonne(s) manquante(s) : ${missing.join(', ')}.`,
    );
  }
  const formulaColumn = findColumn(header, 'formule');
  const unitColumn = Math.max(findColumn(header, 'unite'), findColumn(header, 'unité'));
  const cellAt = (cells: string[], index: number): string =>
    index >= 0 ? (cells[index] ?? '').trim() : '';

  const warnings: string[] = [];
  let ignoredRows = 0;
  let invalidTimestamps = 0;
  let firstInvalidLine = -1;
  let skippedEvents = 0;
  const parsed: Array<Omit<SeriesRow, 'index'>> = [];
  const embeddedFormulas: Record<string, string> = {};
  const embeddedUnits: Record<string, string> = {};

  for (let lineIndex = 1; lineIndex < table.length; lineIndex++) {
    const cells = table[lineIndex];
    const rawTimestamp = cellAt(cells, columns.timestamp);
    const timestampMs = parseIsoTimestamp(rawTimestamp);
    if (timestampMs == null) {
      ignoredRows++;
      invalidTimestamps++;
      if (firstInvalidLine < 0) firstInvalidLine = lineIndex + 1;
      continue;
    }
    const event = cellAt(cells, columns.event).toLowerCase();
    if (event !== 'lecture_continue') {
      ignoredRows++;
      skippedEvents++;
      continue;
    }
    const ecu = normalizeEcu(cellAt(cells, columns.ecu));
    const did = normalizeDid(cellAt(cells, columns.did));
    const name = cellAt(cells, columns.name) || `${ecu || '?'} ${did || '?'}`;
    const rawFrame = normalizeFrame(cellAt(cells, columns.rawFrame));
    const sentFrame = normalizeFrame(cellAt(cells, columns.sentFrame));
    const dataHex = cellAt(cells, columns.data).toUpperCase();
    const data = parseHexData(dataHex);
    const durationRaw = cellAt(cells, columns.duration);
    const durationNumber = durationRaw === '' ? Number.NaN : Number(durationRaw.replace(',', '.'));
    const parameterKey = `${ecu}-${did}`;
    parsed.push({
      timestampMs,
      ecu,
      ecuName: cellAt(cells, columns.ecuName),
      did,
      parameterKey,
      parameterName: name,
      rawValue: data.decimal,
      rawFrame,
      dataHex,
      nrc: cellAt(cells, columns.nrc).toUpperCase(),
      durationMs: Number.isFinite(durationNumber) && durationNumber >= 0 ? durationNumber : null,
      sentFrame,
      message: cellAt(cells, columns.message),
      value: data.value,
    });
    if (formulaColumn >= 0) {
      const formula = cellAt(cells, formulaColumn);
      if (formula !== '') embeddedFormulas[parameterKey] = formula;
    }
    if (unitColumn >= 0) {
      const unit = cellAt(cells, unitColumn);
      if (unit !== '') embeddedUnits[parameterKey] = unit;
    }
  }

  if (invalidTimestamps > 0) {
    warnings.push(
      `${invalidTimestamps} ligne(s) ignorée(s) (horodatage invalide` +
        (firstInvalidLine > 0 ? `, première à la ligne ${firstInvalidLine}` : '') +
        ').',
    );
  }
  if (skippedEvents > 0) {
    warnings.push(
      `${skippedEvents} ligne(s) hors « lecture_continue » ignorée(s) dans la série.`,
    );
  }

  return buildSeriesData({
    fileName,
    parsed,
    warnings,
    ignoredRows,
    embeddedFormulas,
    embeddedUnits,
  });
}

export function parseSeriesCsv(text: string, fileName = 'series.csv'): SeriesData {
  const table = parseCsv(text, ';');
  if (table.length === 0) {
    throw new CsvParseError('Fichier CSV vide.');
  }
  const header = table[0].map((cell) => cell.trim().replace(/^\uFEFF/, '').toLowerCase());
  return parseUnifiedSeriesCsv(table, header, fileName);
}
