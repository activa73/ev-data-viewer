import { evaluateFormula, formatComputedValue } from './formula';
import { formatDidBytes, normalizeFrame } from './parseSeries';
import { formatIsoTimestamp } from './time';
import type { LogRow } from './types';

export const LOG_EXPORT_HEADER =
  'horodatage;evenement;adresse_ecu;nom_calculateur;did;nom_parametre;nrc;duree_ms;trame_envoyee;trame_recue;data;formule;valeur_calculee;unite;message';

export interface LogExportOptions {
  formulas?: ReadonlyMap<string, string>;
  units?: ReadonlyMap<string, string>;
}

export function logExportFileName(importedFileName: string, filtered = false): string {
  const base = importedFileName.replace(/\.csv$/i, '');
  return `${base}_export${filtered ? '_filtre' : ''}.csv`;
}

function escapeCsvField(raw: string): string {
  const cleaned = raw.replace(/\r\n/g, ' | ').replace(/\r/g, ' ').replace(/\n/g, ' ');
  if (cleaned.includes(';') || cleaned.includes('"')) {
    return `"${cleaned.replace(/"/g, '""')}"`;
  }
  return cleaned;
}

function rowKey(row: LogRow): string {
  return row.ecuAddress && row.did ? `${row.ecuAddress}-${row.did}` : '';
}

function computedText(formula: string, row: LogRow): string {
  if (formula.trim() === '') return '';
  const result = evaluateFormula(formula, {
    raw: rowValue(row),
    hex: rowValue(row),
    dataHex: row.data,
  });
  if (!result.ok) return 'Erreur';
  if (result.value == null) return '';
  return formatComputedValue(result.value);
}

function rowValue(row: LogRow): number | null {
  const cleaned = row.data.trim().replace(/^0x/i, '').replace(/\s+/g, '');
  if (cleaned === '' || !/^[0-9a-fA-F]+$/.test(cleaned)) return null;
  try {
    const big = BigInt(`0x${cleaned}`);
    const value = Number(big);
    return Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

/** Construit l'export CSV de la capture simple (BOM UTF-8, séparateur `;`). */
export function buildLogExportCsv(rows: LogRow[], options: LogExportOptions = {}): string {
  const lines: string[] = [LOG_EXPORT_HEADER];
  for (const row of rows) {
    const key = rowKey(row);
    const formula = key ? (options.formulas?.get(key) ?? '') : '';
    const unit = key ? (options.units?.get(key) ?? '') : '';
    const cells = [
      formatIsoTimestamp(row.timestampMs),
      row.event,
      row.ecuAddress,
      row.ecuName,
      formatDidBytes(row.did),
      row.parameterName,
      row.nrc,
      row.durationMs != null ? String(row.durationMs) : '',
      normalizeFrame(row.sentFrame),
      normalizeFrame(row.receivedFrame),
      normalizeFrame(row.data),
      formula,
      computedText(formula, row),
      unit,
      row.message,
    ];
    lines.push(cells.map((cell) => escapeCsvField(cell)).join(';'));
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}
