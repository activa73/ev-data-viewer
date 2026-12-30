import { parseCsv } from './csv';
import { parseIsoTimestamp } from './time';
import { CsvParseError, type LogData, type LogRow } from './types';
import { normalizeDid } from './parseSeries';

const REQUIRED = ['horodatage', 'evenement', 'data'] as const;

export function parseLogCsv(text: string, fileName = 'log.csv'): LogData {
  const table = parseCsv(text, ';');
  if (table.length === 0) {
    throw new CsvParseError('Fichier CSV vide.');
  }
  const header = table[0].map((cell) => cell.trim().replace(/^\uFEFF/, '').toLowerCase());
  const missing = REQUIRED.filter((name) => !header.includes(name));
  if (missing.length > 0) {
    throw new CsvParseError(
      `En-tête CSV journal invalide : colonne(s) manquante(s) : ${missing.join(', ')}.`,
    );
  }
  const col = (name: string): number => header.indexOf(name);
  const idx = {
    timestamp: col('horodatage'),
    event: col('evenement'),
    ecuAddress: col('adresse_ecu'),
    ecuName: col('nom_calculateur'),
    did: col('did'),
    parameterName: col('nom_parametre'),
    nrc: col('nrc'),
    duration: col('duree_ms'),
    sentFrame: col('trame_envoyee'),
    receivedFrame: col('trame_recue'),
    message: col('message'),
    data: col('data'),
  };

  const warnings: string[] = [];
  let ignoredRows = 0;
  let invalidTimestamps = 0;
  let firstInvalidLine = -1;
  const rows: LogRow[] = [];

  const cell = (cells: string[], index: number): string =>
    index >= 0 ? (cells[index] ?? '').trim() : '';

  for (let lineIndex = 1; lineIndex < table.length; lineIndex++) {
    const cells = table[lineIndex];
    const timestampMs = parseIsoTimestamp(cell(cells, idx.timestamp));
    if (timestampMs == null) {
      ignoredRows++;
      invalidTimestamps++;
      if (firstInvalidLine < 0) firstInvalidLine = lineIndex + 1;
      continue;
    }
    const durationRaw = cell(cells, idx.duration);
    const durationNumber = durationRaw === '' ? Number.NaN : Number(durationRaw.replace(',', '.'));
    const rawDid = cell(cells, idx.did);
    const rawAddress = cell(cells, idx.ecuAddress);
    const ecuAddress = rawAddress
      ? /^0x/i.test(rawAddress)
        ? `0x${rawAddress.slice(2).toUpperCase()}`
        : rawAddress.toUpperCase()
      : '';
    rows.push({
      index: rows.length,
      timestampMs,
      event: cell(cells, idx.event).toLowerCase(),
      ecuAddress,
      ecuName: cell(cells, idx.ecuName),
      did: rawDid === '' ? '' : normalizeDid(rawDid),
      parameterName: cell(cells, idx.parameterName),
      nrc: cell(cells, idx.nrc).toUpperCase(),
      durationMs: Number.isFinite(durationNumber) && durationNumber >= 0 ? durationNumber : null,
      sentFrame: cell(cells, idx.sentFrame),
      receivedFrame: cell(cells, idx.receivedFrame),
      data: cell(cells, idx.data).toUpperCase(),
      message: cell(cells, idx.message),
    });
  }

  if (rows.length === 0) {
    throw new CsvParseError(
      invalidTimestamps > 0
        ? 'Aucune ligne exploitable : horodatages invalides.'
        : 'Aucune entrée dans le journal CSV.',
    );
  }

  if (ignoredRows > 0) {
    warnings.push(
      `${ignoredRows} ligne(s) ignorée(s) (horodatage invalide` +
        (firstInvalidLine > 0 ? `, première à la ligne ${firstInvalidLine}` : '') +
        ').',
    );
  }

  return {
    kind: 'log',
    fileName,
    rows,
    warnings,
    ignoredRows,
  };
}
