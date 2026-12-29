import { describe, expect, it } from 'vitest';
import seriesCsv from './fixtures/series.csv?raw';
import { decimalToHex, formatOffsetMs, parseOffsetMsInput } from '../src/lib/format';
import { parseSeriesCsv } from '../src/lib/parseSeries';
import { CsvParseError } from '../src/lib/types';

describe('parseSeriesCsv — fixture réelle EV Data', () => {
  const data = parseSeriesCsv(seriesCsv, '20261229-175116_OBDCaptureSeries.csv');

  it('lit les 103 mesures et le paramètre unique', () => {
    expect(data.rows).toHaveLength(103);
    expect(data.parameters).toHaveLength(1);
    expect(data.ignoredRows).toBe(0);
    expect(data.warnings).toEqual([]);
  });

  it('borne la plage temporelle avec les fractions variables', () => {
    expect(data.rows[0].timestampMs).toBe(Date.UTC(2026, 11, 29, 16, 50, 47, 450));
    expect(data.rows[102].timestampMs).toBe(Date.UTC(2026, 11, 29, 16, 51, 9, 35));
    expect(data.durationMs).toBe(21_585);
  });

  it('normalise ECU, DID et construit la série', () => {
    const parameter = data.parameters[0];
    expect(parameter.key).toBe('DA-02D2');
    expect(parameter.ecu).toBe('DA');
    expect(parameter.did).toBe('02D2');
    expect(parameter.name).toBe('Feux de détresse allumés');
    expect(parameter.points).toHaveLength(103);
    expect(parameter.points[0].value).toBe(0);
    expect(parameter.points[0].rawValue).toBe('0');
    expect(parameter.points[0].rawFrame).toBe('62 02 D2 00');
    expect(parameter.min).toBe(0);
    expect(parameter.max).toBe(1);
    expect(parameter.points.filter((point) => point.value === 1)).toHaveLength(34);
    expect(parameter.hasNumeric).toBe(true);
    expect(parameter.meanIntervalMs).not.toBeNull();
    expect(parameter.medianIntervalMs).not.toBeNull();
  });
});

const HEADER =
  'horodatage;ecu;did;nom_parametre;valeur_brute;trame_brute\n';

describe('parseSeriesCsv — cas synthétiques', () => {
  it('gère plusieurs paramètres, DID minuscules, valeurs nulles et guillemets', () => {
    const csv =
      `\uFEFF${HEADER}` +
      '2026-01-01T10:00:00.000+01:00;DA;02d2;Feux;0;62 02 D2 00\n' +
      '2026-01-01T10:00:00.100+01:00;DB;0100;Tension;"12345";62 01 00 30 39\n' +
      '2026-01-01T10:00:00.200+01:00;DA;02D2;Feux;255;62 02 D2 FF\n' +
      '2026-01-01T10:00:00.300+01:00;DB;0100;Tension;;\n';
    const data = parseSeriesCsv(csv, 'test.csv');
    expect(data.parameters).toHaveLength(2);
    const feux = data.parameters.find((parameter) => parameter.key === 'DA-02D2');
    const tension = data.parameters.find((parameter) => parameter.key === 'DB-0100');
    expect(feux?.points.map((point) => point.value)).toEqual([0, 255]);
    expect(feux?.min).toBe(0);
    expect(feux?.max).toBe(255);
    expect(tension?.points.map((point) => point.value)).toEqual([12345, null]);
    expect(tension?.hasNumeric).toBe(true);
    expect(tension?.min).toBe(12345);
    expect(tension?.meanIntervalMs).toBeCloseTo(200, 5);
    expect(tension?.medianIntervalMs).toBe(200);
  });

  it('signale et trie les horodatages désordonnés', () => {
    const csv =
      HEADER +
      '2026-01-01T10:00:01.000Z;DA;0001;A;2;x\n' +
      '2026-01-01T10:00:00.000Z;DA;0001;A;1;x\n';
    const data = parseSeriesCsv(csv);
    expect(data.outOfOrder).toBe(true);
    expect(data.warnings.some((warning) => warning.includes('désordonnés'))).toBe(true);
    expect(data.rows.map((row) => row.rawValue)).toEqual(['1', '2']);
    expect(data.rows.map((row) => row.index)).toEqual([0, 1]);
  });

  it('ignore les lignes à horodatage invalide', () => {
    const csv =
      HEADER +
      'nope;DA;0001;A;1;x\n' +
      '2026-01-01T10:00:00.000Z;DA;0001;A;7;x\n';
    const data = parseSeriesCsv(csv);
    expect(data.rows).toHaveLength(1);
    expect(data.ignoredRows).toBe(1);
    expect(data.warnings.some((warning) => warning.includes('ligne 2'))).toBe(true);
  });

  it('rejette les en-têtes invalides et les fichiers vides', () => {
    expect(() => parseSeriesCsv('a;b\n1;2\n')).toThrow(CsvParseError);
    expect(() => parseSeriesCsv('')).toThrow('Fichier CSV vide.');
    expect(() => parseSeriesCsv('horodatage;ecu;did;nom_parametre;valeur_brute;trame_brute\n')).toThrow(
      'Aucune mesure',
    );
  });
});

describe('formatage des valeurs brutes', () => {
  it('convertit les entiers en hexadécimal', () => {
    expect(decimalToHex('0')).toBe('0x00');
    expect(decimalToHex('255')).toBe('0xFF');
    expect(decimalToHex('65535')).toBe('0xFFFF');
    expect(decimalToHex('18446744073709551615')).toBe('0xFFFFFFFFFFFFFFFF');
    expect(decimalToHex('0x1a')).toBe('0x1A');
    expect(decimalToHex('')).toBe('');
    expect(decimalToHex('abc')).toBe('');
  });

  it('formate et parse les offsets en millisecondes', () => {
    expect(formatOffsetMs(0.155)).toBe('+155 ms');
    expect(formatOffsetMs(-0.05)).toBe('-50 ms');
    expect(formatOffsetMs(0)).toBe('0 ms');
    expect(parseOffsetMsInput('+155')).toBe(0.155);
    expect(parseOffsetMsInput(' 200 ms ')).toBe(0.2);
    expect(parseOffsetMsInput('-0,5')).toBe(-0.0005);
    expect(parseOffsetMsInput('abc')).toBeNull();
    expect(parseOffsetMsInput('')).toBeNull();
  });
});
