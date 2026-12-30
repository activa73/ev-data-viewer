import { describe, expect, it } from 'vitest';
import singleCsv from './fixtures/single.csv?raw';
import { parseCsv } from '../src/lib/csv';
import { buildLogExportCsv, LOG_EXPORT_HEADER, logExportFileName } from '../src/lib/logExport';
import { parseLogCsv } from '../src/lib/parseLog';

describe('export CSV capture simple', () => {
  const data = parseLogCsv(singleCsv, '20261230-203828_Simple.csv');

  it('nomme les exports complet et filtré', () => {
    expect(logExportFileName('20261230-203828_Simple.csv')).toBe(
      '20261230-203828_Simple_export.csv',
    );
    expect(logExportFileName('20261230-203828_Simple.csv', true)).toBe(
      '20261230-203828_Simple_export_filtre.csv',
    );
  });

  it('exporte au nouveau standard avec formule, data calculé et unité', () => {
    const formulas = new Map([['DA-02D2', 'raw + 5']]);
    const units = new Map([['DA-02D2', '°C']]);
    const content = buildLogExportCsv(data.rows, { formulas, units });
    expect(content.startsWith('\uFEFF')).toBe(true);
    const rows = parseCsv(content, ';');
    expect(rows[0]).toEqual(LOG_EXPORT_HEADER.split(';'));
    const request = rows.find((row) => row[1] === 'requete_uds22');
    expect(request).toBeTruthy();
    expect(request?.[2]).toBe('DA');
    expect(request?.[4]).toBe('02 D2');
    expect(request?.[8]).toBe('22 02 D2');
    expect(request?.[11]).toBe('raw + 5');
    expect(request?.[12]).toBe('5');
    expect(request?.[13]).toBe('°C');
  });

  it('restaure formules et unités à la réimportation', () => {
    const content = buildLogExportCsv(data.rows, {
      formulas: new Map([['DA-02D2', 'raw * 2']]),
      units: new Map([['DA-02D2', 'V']]),
    });
    const reparsed = parseLogCsv(content, '20261230-203828_Simple_export.csv');
    expect(reparsed.rows.length).toBe(data.rows.length);
    expect(reparsed.embeddedFormulas).toEqual({ 'DA-02D2': 'raw * 2' });
    expect(reparsed.embeddedUnits).toEqual({ 'DA-02D2': 'V' });
  });
});
