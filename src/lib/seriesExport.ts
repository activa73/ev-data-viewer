import { decimalToHex } from './format';
import { evaluateFormula, formatComputedValue } from './formula';
import { formatDidBytes, normalizeFrame } from './parseSeries';
import { formatIsoTimestamp } from './time';
import type { SeriesData, SeriesRow } from './types';

export const SERIES_EXPORT_HEADER =
  'horodatage;evenement;nom_calculateur;adresse_ecu;did;nom_parametre;nrc;duree_ms;trame_envoyee;trame_recue;message;data;formule;valeur_calculee;unite';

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
  const result = evaluateFormula(formula, {
    raw: row.value,
    hex: row.value,
    dataHex: row.dataHex,
  });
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
    const dataHex =
      row.dataHex || decimalToHex(row.rawValue).replace(/^0x/i, '');
    const cells = [
      formatIsoTimestamp(row.timestampMs),
      'lecture_continue',
      row.ecuName,
      row.ecu,
      formatDidBytes(row.did),
      row.parameterName,
      row.nrc,
      row.durationMs != null ? String(row.durationMs) : '',
      normalizeFrame(row.sentFrame),
      normalizeFrame(row.rawFrame),
      row.message,
      dataHex,
      formula,
      computedText(formula, row),
      unit,
    ];
    lines.push(cells.map((cell) => escapeCsvField(cell)).join(';'));
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}
