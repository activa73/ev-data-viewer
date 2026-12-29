import { decimalToHex } from './format';
import { evaluateFormula, formatComputedValue } from './formula';
import { formatIsoTimestamp } from './time';
import type { SeriesData, SeriesRow } from './types';

export const SERIES_EXPORT_HEADER =
  'n;temps_relatif_s;horodatage;ecu;did;nom_parametre;valeur_brute;hex;trame_brute;formule;valeur_calculee;unite';

export interface SeriesExportOptions {
  formulas?: ReadonlyMap<string, string>;
  units?: ReadonlyMap<string, string>;
}

export function seriesExportFileName(importedFileName: string): string {
  const base = importedFileName.replace(/\.csv$/i, '');
  return `${base}_export.csv`;
}

function escapeCsvField(raw: string): string {
  const cleaned = raw.replace(/\r\n/g, ' | ').replace(/\r/g, ' ').replace(/\n/g, ' ');
  if (cleaned.includes(';') || cleaned.includes('"')) {
    return `"${cleaned.replace(/"/g, '""')}"`;
  }
  return cleaned;
}

function computedText(formula: string, row: SeriesRow): string {
  if (formula.trim() === '') return '';
  const result = evaluateFormula(formula, { raw: row.value, hex: row.value });
  if (!result.ok) return 'Erreur';
  if (result.value == null) return '';
  return formatComputedValue(result.value);
}

/** Construit le CSV (séparateur `;`, BOM UTF-8) avec toutes les colonnes du tableau. */
export function buildSeriesExportCsv(series: SeriesData, options: SeriesExportOptions = {}): string {
  const lines: string[] = [SERIES_EXPORT_HEADER];
  for (const row of series.rows) {
    const formula = options.formulas?.get(row.parameterKey) ?? '';
    const unit = options.units?.get(row.parameterKey) ?? '';
    const relativeSeconds = ((row.timestampMs - series.startMs) / 1000).toFixed(3);
    const cells = [
      String(row.index + 1),
      relativeSeconds,
      formatIsoTimestamp(row.timestampMs),
      row.ecu,
      row.did,
      row.parameterName,
      row.rawValue,
      decimalToHex(row.rawValue),
      row.rawFrame,
      formula,
      computedText(formula, row),
      unit,
    ];
    lines.push(cells.map((cell) => escapeCsvField(cell)).join(';'));
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}
