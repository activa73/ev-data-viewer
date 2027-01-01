import { parseCsv } from './csv';

export interface InputTable {
  fileName: string;
  header: string[];
  rows: string[][];
  delimiter: string;
  eol: '\r\n' | '\n';
  hasBom: boolean;
}

function detectDelimiter(line: string): string {
  const counts: Record<string, number> = { ',': 0, ';': 0, '\t': 0 };
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') i++;
      else inQuotes = !inQuotes;
    } else if (!inQuotes && ch in counts) {
      counts[ch]++;
    }
  }
  let best = ',';
  for (const candidate of [';', '\t']) {
    if (counts[candidate] > counts[best]) best = candidate;
  }
  return best;
}

/** Lit un fichier CSV primaire en conservant son séparateur, ses fins de ligne et son BOM. */
export function parseInputTable(text: string, fileName: string): InputTable {
  if (!text.trim()) throw new Error('fichier vide.');
  const hasBom = text.charCodeAt(0) === 0xfeff;
  const content = hasBom ? text.slice(1) : text;
  const firstLine = content.split(/\r?\n/, 1)[0] ?? '';
  const delimiter = detectDelimiter(firstLine);
  const eol: '\r\n' | '\n' = content.includes('\r\n') ? '\r\n' : '\n';
  const rows = parseCsv(text, delimiter);
  if (rows.length === 0) throw new Error('fichier CSV vide.');
  const header = rows[0];
  if (header.length === 0 || header.every((cell) => cell.trim() === '')) {
    throw new Error('en-tête CSV introuvable.');
  }
  const dataRows: string[][] = [];
  for (const row of rows.slice(1)) {
    const padded = row.slice(0, Math.max(header.length, row.length));
    while (padded.length < header.length) padded.push('');
    dataRows.push(padded);
  }
  return { fileName, header, rows: dataRows, delimiter, eol, hasBom };
}

/** Valeurs uniques d'une colonne, triées naturellement (numérique puis alphabétique). */
export function inputColumnValues(table: InputTable, column: number): string[] {
  const values = new Set<string>();
  for (const row of table.rows) values.add(row[column] ?? '');
  return [...values].sort((a, b) =>
    a.localeCompare(b, 'fr', { numeric: true, sensitivity: 'base' }),
  );
}

/** Filtre les lignes selon les colonnes filtrées (ensemble de valeurs autorisées). */
export function filterInputRows(
  table: InputTable,
  filters: ReadonlyMap<number, ReadonlySet<string>>,
): string[][] {
  if (filters.size === 0) return table.rows;
  return table.rows.filter((row) => {
    for (const [column, allowed] of filters) {
      if (!allowed.has(row[column] ?? '')) return false;
    }
    return true;
  });
}

function escapeCsvField(value: string, delimiter: string): string {
  if (
    value.includes(delimiter) ||
    value.includes('"') ||
    value.includes('\n') ||
    value.includes('\r') ||
    /^\s|\s$/.test(value)
  ) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

/** Sérialise l'en-tête et les lignes dans le même format que le fichier primaire. */
export function serializeInputTable(table: InputTable, rows: string[][]): string {
  const lines = [table.header, ...rows].map((row) =>
    row.map((cell) => escapeCsvField(cell, table.delimiter)).join(table.delimiter),
  );
  return `${table.hasBom ? '\uFEFF' : ''}${lines.join(table.eol)}${table.eol}`;
}

export function inputSecondaryFileName(fileName: string): string {
  return `${fileName.replace(/\.csv$/i, '')}_filtre.csv`;
}
