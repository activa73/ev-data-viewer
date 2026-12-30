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
    expect(last[0]).toBe('2026-12-29T17:51:09.035+01:00');
    expect(last[1]).toBe('lecture_continue');
    expect(last[2]).toBe('EVC-HCM-VCM');
    expect(last[3]).toBe('DA');
    expect(last[4]).toBe('02 D2');
    expect(last[5]).toBe('Feux de détresse allumés');
    expect(last[6]).toBe('');
    expect(last[7]).toBe('');
    expect(last[8]).toBe('22 02 D2');
    expect(last[9]).toBe('62 02 D2 00');
    expect(last[10]).toBe('');
    expect(last[11]).toBe('00');
    expect(last[12]).toBe('(raw + 1) * 10');
    expect(last[13]).toBe('10');
    expect(last[14]).toBe('%');
    expect(parseIsoTimestamp(last[0])).toBe(data.rows[102].timestampMs);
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
    expect(reparsed.rows[0].dataHex).toBe('00');
    expect(reparsed.embeddedFormulas).toEqual({ 'DA-02D2': '(raw + 1) * 10' });
    expect(reparsed.embeddedUnits).toEqual({ 'DA-02D2': '%' });
  });

  it('échappe les formules contenant séparateurs ou guillemets', () => {
    const custom = parseSeriesCsv(
      'horodatage;evenement;nom_calculateur;adresse_ecu;did;nom_parametre;nrc;duree_ms;trame_envoyee;trame_recue;message;data\n' +
        '2026-01-01T10:00:00.000Z;lecture_continue;EVC;0xDA;0001;A;;;22 0001;x;;0A\n' +
        '2026-01-01T10:00:01.000Z;lecture_continue;EVC;0xDA;0001;A;;;22 0001;x;;14\n',
    );
    const formulas = new Map([['DA-0001', 'raw > 5 ? "a;b" : 0']]);
    const content = buildSeriesExportCsv(custom, { formulas });
    const rows = parseCsv(content.replace(/^\uFEFF/, ''), ';');
    expect(rows[1][12]).toBe('raw > 5 ? "a;b" : 0');
    expect(rows[1][13]).toBe('Erreur');
  });
});
