import { describe, expect, it } from 'vitest';
import seriesCsv from './fixtures/series.csv?raw';
import { parseSeriesCsv } from '../src/lib/parseSeries';
import { removeSeriesRow, removeSeriesRows } from '../src/lib/seriesEdit';

const HEADER =
  'horodatage;evenement;nom_calculateur;adresse_ecu;did;nom_parametre;nrc;duree_ms;trame_envoyee;trame_recue;message;data\n';

describe('removeSeriesRow', () => {
  it('retire une ligne de la fixture et recalcule la série', () => {
    const data = parseSeriesCsv(seriesCsv, 'series.csv');
    const updated = removeSeriesRow(data, 0);
    expect(updated.rows).toHaveLength(102);
    expect(updated.rows[0].index).toBe(0);
    expect(updated.rows[101].index).toBe(101);
    expect(updated.startMs).toBe(data.rows[1].timestampMs);
    expect(updated.endMs).toBe(data.endMs);
    expect(updated.durationMs).toBe(data.endMs - data.rows[1].timestampMs);
    const parameter = updated.parameters[0];
    expect(parameter.points).toHaveLength(102);
    expect(parameter.points[0].seq).toBe(0);
    expect(parameter.points[0].rowIndex).toBe(0);
    expect(parameter.points[1].rowIndex).toBe(1);
    expect(parameter.points[101].rowIndex).toBe(101);
  });

  it('retire la dernière ligne et recalcule les bornes', () => {
    const data = parseSeriesCsv(seriesCsv, 'series.csv');
    const updated = removeSeriesRow(data, data.rows.length - 1);
    expect(updated.rows).toHaveLength(102);
    expect(updated.endMs).toBe(data.rows[101].timestampMs);
    expect(updated.parameters[0].points).toHaveLength(102);
  });

  it('recalcule min/max et supprime un paramètre devenu vide', () => {
    const csv =
      HEADER +
      '2026-01-01T10:00:00.000Z;lecture_continue;EVC;0xDA;0001;A;;;22 0001;x;;0A\n' +
      '2026-01-01T10:00:01.000Z;lecture_continue;EVC;0xDB;0002;B;;;22 0002;y;;14\n' +
      '2026-01-01T10:00:02.000Z;lecture_continue;EVC;0xDA;0001;A;;;22 0001;x;;1E\n';
    const data = parseSeriesCsv(csv);
    const updated = removeSeriesRow(data, 1);
    expect(updated.rows).toHaveLength(2);
    expect(updated.parameters).toHaveLength(1);
    expect(updated.parameters[0].key).toBe('DA-0001');
    expect(updated.parameters[0].points.map((point) => point.rowIndex)).toEqual([0, 1]);
    expect(updated.parameters[0].min).toBe(10);
    expect(updated.parameters[0].max).toBe(30);
    expect(updated.startMs).toBe(Date.UTC(2026, 0, 1, 10, 0, 0));
    expect(updated.endMs).toBe(Date.UTC(2026, 0, 1, 10, 0, 2));
    expect(updated.durationMs).toBe(2000);
  });

  it('refuse la suppression de la dernière ligne ou d’un index invalide', () => {
    const csv = HEADER + '2026-01-01T10:00:00.000Z;lecture_continue;EVC;0xDA;0001;A;;;22 0001;x;;0A\n';
    const data = parseSeriesCsv(csv);
    expect(removeSeriesRow(data, 0)).toBe(data);
    const two = parseSeriesCsv(
      HEADER +
        '2026-01-01T10:00:00.000Z;lecture_continue;EVC;0xDA;0001;A;;;22 0001;x;;0A\n' +
        '2026-01-01T10:00:01.000Z;lecture_continue;EVC;0xDA;0001;A;;;22 0001;x;;14\n',
    );
    expect(removeSeriesRow(two, -1)).toBe(two);
    expect(removeSeriesRow(two, 5)).toBe(two);
  });

  it('supprime plusieurs lignes en une fois et refuse de tout supprimer', () => {
    const data = parseSeriesCsv(seriesCsv, 'series.csv');
    const updated = removeSeriesRows(data, [1, 3, 5]);
    expect(updated.rows).toHaveLength(100);
    expect(updated.rows.map((row) => row.index)).toEqual(updated.rows.map((_, index) => index));
    expect(updated.parameters[0].points).toHaveLength(100);
    expect(removeSeriesRows(data, [])).toBe(data);
    expect(removeSeriesRows(data, data.rows.map((row) => row.index))).toBe(data);
  });
});
