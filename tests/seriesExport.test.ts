import { describe, expect, it } from 'vitest';
import seriesCsv from './fixtures/series.csv?raw';
import { parseCsv } from '../src/lib/csv';
import { parseSeriesCsv } from '../src/lib/parseSeries';
import {
  SERIES_EXPORT_HEADER,
  buildSeriesExportCsv,
  seriesExportFileName,
} from '../src/lib/seriesExport';
import { parseIsoTimestamp } from '../src/lib/time';

describe('export CSV de la capture continue', () => {
  const data = parseSeriesCsv(seriesCsv, '20261229-175116_OBDCaptureSeries.csv');

  it('propose le nom du fichier importé suffixé _export.csv', () => {
    expect(seriesExportFileName('20261229-175116_OBDCaptureSeries.csv')).toBe(
      '20261229-175116_OBDCaptureSeries_export.csv',
    );
    expect(seriesExportFileName('capture.CSV')).toBe('capture_export.csv');
  });

  it('exporte toutes les colonnes, lignes et le BOM UTF-8', () => {
    const formulas = new Map([['DA-02D2', '(raw + 1) * 10']]);
    const units = new Map([['DA-02D2', '%']]);
    const content = buildSeriesExportCsv(data, { formulas, units });
    expect(content.startsWith('\uFEFF')).toBe(true);
    const rows = parseCsv(content, ';');
    expect(rows[0]).toEqual(SERIES_EXPORT_HEADER.split(';'));
    expect(rows).toHaveLength(104); // en-tête + 103 mesures
    const last = rows[103];
    expect(last[0]).toBe('103');
    expect(last[1]).toBe('21.585');
    expect(last[3]).toBe('DA');
    expect(last[4]).toBe('02D2');
    expect(last[5]).toBe('Feux de détresse allumés');
    expect(last[6]).toBe('0');
    expect(last[7]).toBe('0x00');
    expect(last[8]).toBe('62 02 D2 00');
    expect(last[9]).toBe('(raw + 1) * 10');
    expect(last[10]).toBe('10');
    expect(last[11]).toBe('%');
    expect(parseIsoTimestamp(last[2])).toBe(data.rows[102].timestampMs);
  });

  it('peut être réimporté comme fichier d’entrée avec formules et unités', () => {
    const formulas = new Map([['DA-02D2', '(raw + 1) * 10']]);
    const units = new Map([['DA-02D2', '%']]);
    const content = buildSeriesExportCsv(data, { formulas, units });
    const reparsed = parseSeriesCsv(content, seriesExportFileName('20261229-175116_OBDCaptureSeries.csv'));
    expect(reparsed.rows).toHaveLength(103);
    expect(reparsed.rows[0].timestampMs).toBe(data.rows[0].timestampMs);
    expect(reparsed.rows[102].timestampMs).toBe(data.rows[102].timestampMs);
    expect(reparsed.rows[0].rawValue).toBe('0');
    expect(reparsed.rows[0].rawFrame).toBe('62 02 D2 00');
    expect(reparsed.embeddedFormulas).toEqual({ 'DA-02D2': '(raw + 1) * 10' });
    expect(reparsed.embeddedUnits).toEqual({ 'DA-02D2': '%' });
  });

  it('échappe les formules contenant séparateurs ou guillemets', () => {
    const custom = parseSeriesCsv(
      'horodatage;ecu;did;nom_parametre;valeur_brute;trame_brute\n' +
        '2026-01-01T10:00:00.000Z;DA;0001;A;10;x\n' +
        '2026-01-01T10:00:01.000Z;DA;0001;A;20;x\n',
    );
    const formulas = new Map([['DA-0001', 'raw > 5 ? "a;b" : 0']]);
    const content = buildSeriesExportCsv(custom, { formulas });
    const rows = parseCsv(content.replace(/^\uFEFF/, ''), ';');
    expect(rows[1][9]).toBe('raw > 5 ? "a;b" : 0');
    expect(rows[1][10]).toBe('Erreur');
  });
});
