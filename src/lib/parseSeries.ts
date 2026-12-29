import { parseCsv } from './csv';
import { parseIsoTimestamp } from './time';
import {
  CsvParseError,
  type ParameterSeries,
  type SeriesData,
  type SeriesPoint,
  type SeriesRow,
} from './types';

export function normalizeDid(raw: string): string {
  const cleaned = raw.trim().replace(/^0x/i, '').toUpperCase();
  if (/^[0-9A-F]{1,4}$/.test(cleaned)) return cleaned.padStart(4, '0');
  return cleaned;
}

export function normalizeEcu(raw: string): string {
  return raw.trim().replace(/^0x/i, '').toUpperCase();
}

function numericValue(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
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

export function parseSeriesCsv(text: string, fileName = 'series.csv'): SeriesData {
  const table = parseCsv(text, ';');
  if (table.length === 0) {
    throw new CsvParseError('Fichier CSV vide.');
  }
  const header = table[0].map((cell) => cell.trim().replace(/^\uFEFF/, '').toLowerCase());
  const columns = {
    timestamp: findColumn(header, 'horodatage'),
    ecu: findColumn(header, 'ecu'),
    did: findColumn(header, 'did'),
    name: findColumn(header, 'nom_parametre'),
    rawValue: findColumn(header, 'valeur_brute'),
    rawFrame: findColumn(header, 'trame_brute'),
  };
  const formulaColumn = findColumn(header, 'formule');
  const unitColumn = Math.max(findColumn(header, 'unite'), findColumn(header, 'unité'));
  const missing = Object.entries(columns)
    .filter(([, index]) => index < 0)
    .map(([key]) =>
      ({
        timestamp: 'horodatage',
        ecu: 'ecu',
        did: 'did',
        name: 'nom_parametre',
        rawValue: 'valeur_brute',
        rawFrame: 'trame_brute',
      })[key],
    );
  if (missing.length > 0) {
    throw new CsvParseError(
      `En-tête CSV série invalide : colonne(s) manquante(s) : ${missing.join(', ')}.`,
    );
  }

  const warnings: string[] = [];
  let ignoredRows = 0;
  let invalidTimestamps = 0;
  let firstInvalidLine = -1;
  const parsed: Array<Omit<SeriesRow, 'index'>> = [];
  const embeddedFormulas: Record<string, string> = {};
  const embeddedUnits: Record<string, string> = {};

  for (let lineIndex = 1; lineIndex < table.length; lineIndex++) {
    const cells = table[lineIndex];
    const rawTimestamp = cells[columns.timestamp]?.trim() ?? '';
    const timestampMs = parseIsoTimestamp(rawTimestamp);
    if (timestampMs == null) {
      ignoredRows++;
      invalidTimestamps++;
      if (firstInvalidLine < 0) firstInvalidLine = lineIndex + 1;
      continue;
    }
    const ecu = normalizeEcu(cells[columns.ecu] ?? '');
    const did = normalizeDid(cells[columns.did] ?? '');
    const name = (cells[columns.name] ?? '').trim() || `${ecu || '?'} ${did || '?'}`;
    const rawValue = (cells[columns.rawValue] ?? '').trim();
    const rawFrame = (cells[columns.rawFrame] ?? '').trim();
    const parameterKey = `${ecu}-${did}`;
    parsed.push({
      timestampMs,
      ecu,
      did,
      parameterKey,
      parameterName: name,
      rawValue,
      rawFrame,
      value: numericValue(rawValue),
    });
    if (formulaColumn >= 0) {
      const formula = (cells[formulaColumn] ?? '').trim();
      if (formula !== '') embeddedFormulas[parameterKey] = formula;
    }
    if (unitColumn >= 0) {
      const unit = (cells[unitColumn] ?? '').trim();
      if (unit !== '') embeddedUnits[parameterKey] = unit;
    }
  }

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

  if (ignoredRows > 0) {
    warnings.push(
      `${ignoredRows} ligne(s) ignorée(s) (horodatage invalide` +
        (firstInvalidLine > 0 ? `, première à la ligne ${firstInvalidLine}` : '') +
        ').',
    );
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
