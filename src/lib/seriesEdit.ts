import type { ParameterSeries, SeriesData, SeriesPoint, SeriesRow } from './types';

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Retire une mesure d'une série et recalcule index, paramètres, bornes et durées.
 * Retourne la série d'origine si l'index est invalide ou si c'est la dernière ligne.
 */
export function removeSeriesRow(series: SeriesData, rowIndex: number): SeriesData {
  if (!Number.isInteger(rowIndex) || rowIndex < 0 || rowIndex >= series.rows.length) return series;
  if (series.rows.length <= 1) return series;
  const remaining = series.rows.filter((row) => row.index !== rowIndex);
  const rows: SeriesRow[] = remaining.map((row, index) => ({ ...row, index }));

  const order = new Map(series.parameters.map((parameter, index) => [parameter.key, index]));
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

  const parameters = [...parameterMap.values()].sort((a, b) => {
    const orderA = order.get(a.key) ?? Number.MAX_SAFE_INTEGER;
    const orderB = order.get(b.key) ?? Number.MAX_SAFE_INTEGER;
    return orderA - orderB;
  });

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

  const startMs = rows[0].timestampMs;
  const endMs = rows[rows.length - 1].timestampMs;
  return {
    ...series,
    rows,
    parameters,
    startMs,
    endMs,
    durationMs: endMs - startMs,
  };
}
