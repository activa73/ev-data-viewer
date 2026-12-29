/**
 * Parseur CSV minimal mais robuste : BOM UTF-8, séparateur configurable,
 * champs entre guillemets (avec `""` échappé), fins de ligne LF/CRLF/CR.
 */
export function parseCsv(text: string, delimiter = ';'): string[][] {
  const input = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  const pushRow = () => {
    row.push(field);
    field = '';
    const isBlank = row.length === 1 && row[0].trim() === '';
    if (!isBlank) rows.push(row);
    row = [];
  };

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"' && field === '') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\n') {
      pushRow();
    } else if (ch === '\r') {
      if (input[i + 1] === '\n') i++;
      pushRow();
    } else {
      field += ch;
    }
  }
  if (field !== '' || row.length > 0) {
    pushRow();
  }
  return rows;
}
