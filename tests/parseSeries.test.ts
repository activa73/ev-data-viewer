import { describe, expect, it } from 'vitest';
import seriesCsv from './fixtures/series.csv?raw';
import unifiedSeriesCsv from './fixtures/series-unified.csv?raw';
import { decimalToHex, formatOffsetMs, parseOffsetMsInput } from '../src/lib/format';
import { parseHexData, parseSeriesCsv } from '../src/lib/parseSeries';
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

const UNIFIED_HEADER =
  'horodatage;evenement;nom_calculateur;adresse_ecu;did;nom_parametre;nrc;duree_ms;trame_envoyee;trame_recue;message;data\n';

describe('parseSeriesCsv — nouveau format unifié EV Data', () => {
  const data = parseSeriesCsv(unifiedSeriesCsv, '20261230-101600_OBDCaptureSeries.csv');

  it('lit les 871 lignes lecture_continue et les deux paramètres', () => {
    expect(data.rows).toHaveLength(871);
    expect(data.ignoredRows).toBe(0);
    expect(data.warnings).toEqual([]);
    expect(data.parameters.map((parameter) => parameter.key)).toEqual(['DA-01E6', 'DA-01EB']);
    expect(data.parameters.map((parameter) => parameter.points.length)).toEqual([436, 435]);
  });

  it('construit la valeur uniquement depuis data (hexadécimal)', () => {
    const pedale = data.parameters[1];
    expect(pedale.name).toBe("Pédale d'accélérateur, piste 1 (brut, unité non établie)");
    expect(pedale.points[0].rawValue).toBe('203');
    expect(pedale.points[0].value).toBe(203);
    expect(pedale.points[0].rawFrame).toBe('62 01 EB 02 CB');
    expect(pedale.min).toBe(202);
    expect(pedale.max).toBe(209);
    const distance = data.parameters[0];
    expect(distance.name).toBe('Distance parcourue, total (km)');
    expect(distance.points[1].rawValue).toBe('0');
    expect(distance.points[1].value).toBe(0);
    expect(distance.min).toBe(0);
    expect(distance.max).toBe(0);
  });

  it('conserve les lignes sans data comme valeurs nulles (trous sur la courbe)', () => {
    const distance = data.parameters[0];
    expect(distance.points[0].rawValue).toBe('');
    expect(distance.points[0].value).toBeNull();
    expect(distance.points[0].rawFrame).toBe('NO DATA');
    expect(distance.points[0].value).not.toBe(0);
    expect(distance.hasNumeric).toBe(true);
    expect(data.rows[0].parameterKey).toBe('DA-01E6');
    expect(data.rows[0].value).toBeNull();
  });

  it('borne la plage temporelle du fichier unifié', () => {
    expect(data.rows[0].timestampMs).toBe(Date.UTC(2026, 11, 30, 9, 14, 45, 426));
    expect(data.rows[870].timestampMs).toBe(Date.UTC(2026, 11, 30, 9, 15, 59, 343));
    expect(data.durationMs).toBe(73_917);
  });

  it('ignore les évènements hors lecture_continue avec avertissement', () => {
    const csv =
      UNIFIED_HEADER +
      '2026-01-01T10:00:00.000Z;connexion;;;;;;; ;;;;\n' +
      '2026-01-01T10:00:01.000Z;lecture_continue;EVC;0xDA;01EB;Pédale;;10;22 01EB;62 01 EB 02 FF;;0A\n' +
      '2026-01-01T10:00:02.000Z;lecture_continue;EVC;0xDA;01EB;Pédale;;11;22 01EB;NO DATA;NO DATA;\n';
    const parsed = parseSeriesCsv(csv, 'test.csv');
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.ignoredRows).toBe(1);
    expect(parsed.warnings.some((warning) => warning.includes('lecture_continue'))).toBe(true);
    expect(parsed.rows[0].rawValue).toBe('10');
    expect(parsed.rows[0].value).toBe(10);
    expect(parsed.rows[0].rawFrame).toBe('62 01 EB 02 FF');
    expect(parsed.rows[1].value).toBeNull();
  });

  it('convertit data hexadécimal multi-octets et gère les valeurs invalides', () => {
    expect(parseHexData('CB')).toEqual({ decimal: '203', value: 203 });
    expect(parseHexData('00')).toEqual({ decimal: '0', value: 0 });
    expect(parseHexData('01 00')).toEqual({ decimal: '256', value: 256 });
    expect(parseHexData('')).toEqual({ decimal: '', value: null });
    expect(parseHexData('N/A')).toEqual({ decimal: '', value: null });
  });
});

describe('parseSeriesCsv — cas synthétiques', () => {
  it('gère plusieurs paramètres, DID minuscules, valeurs nulles et guillemets', () => {
    const csv =
      `\uFEFF${UNIFIED_HEADER}` +
      '2026-01-01T10:00:00.000+01:00;lecture_continue;EVC;0xDA;02d2;Feux;;;22 02D2;62 02 D2 00;;00\n' +
      '2026-01-01T10:00:00.100+01:00;lecture_continue;EVC;0xDB;0100;Tension;;;22 0100;62 01 00 30 39;;3039\n' +
      '2026-01-01T10:00:00.200+01:00;lecture_continue;EVC;0xDA;02D2;Feux;;;22 02D2;62 02 D2 FF;;FF\n' +
      '2026-01-01T10:00:00.300+01:00;lecture_continue;EVC;0xDB;0100;Tension;;;22 0100;NO DATA;NO DATA;\n';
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

  it('accepte le nouveau standard (adresse sans 0x, DID et trame espacés, data multi-octets)', () => {
    const csv =
      UNIFIED_HEADER +
      '2026-12-30T20:39:45.344+01:00;lecture_continue;EVC-HCM-VCM;DA;01 3C;Courant du réseau 14 V (A);;269;22 01 3C;62 01 3C FF;;FF\n' +
      '2026-12-30T20:39:45.646+01:00;lecture_continue;EVC-HCM-VCM;DA;01 59;Tension réseau 12 V, 2e mesure (V);;301;22 01 59;62 01 59 04 E6;;04 E6\n' +
      '2026-12-30T20:39:45.073+01:00;lecture_continue;EVC-HCM-VCM;DA;01 38;Consigne;;655;22 01 38;NO DATA;NO DATA;\n';
    const data = parseSeriesCsv(csv, '20261230-204015_Continue.csv');
    expect(data.rows.map((row) => row.ecu)).toEqual(['DA', 'DA', 'DA']);
    expect(data.rows.map((row) => row.parameterKey)).toEqual([
      'DA-0138',
      'DA-013C',
      'DA-0159',
    ]);
    expect(data.rows.map((row) => row.sentFrame)).toEqual([
      '22 01 38',
      '22 01 3C',
      '22 01 59',
    ]);
    const courant = data.parameters.find((parameter) => parameter.key === 'DA-013C');
    expect(courant?.points[0].value).toBe(255);
    const tension = data.parameters.find((parameter) => parameter.key === 'DA-0159');
    expect(tension?.points[0].value).toBe(0x04e6);
    expect(tension?.points[0].rawFrame).toBe('62 01 59 04 E6');
    const consigne = data.parameters.find((parameter) => parameter.key === 'DA-0138');
    expect(consigne?.points[0].value).toBeNull();
    expect(consigne?.points[0].rawValue).toBe('');
  });

  it('signale et trie les horodatages désordonnés', () => {
    const csv =
      UNIFIED_HEADER +
      '2026-01-01T10:00:01.000Z;lecture_continue;EVC;0xDA;0001;A;;;22 0001;x;;02\n' +
      '2026-01-01T10:00:00.000Z;lecture_continue;EVC;0xDA;0001;A;;;22 0001;x;;01\n';
    const data = parseSeriesCsv(csv);
    expect(data.outOfOrder).toBe(true);
    expect(data.warnings.some((warning) => warning.includes('désordonnés'))).toBe(true);
    expect(data.rows.map((row) => row.rawValue)).toEqual(['1', '2']);
    expect(data.rows.map((row) => row.index)).toEqual([0, 1]);
  });

  it('ignore les lignes à horodatage invalide', () => {
    const csv =
      UNIFIED_HEADER +
      'nope;lecture_continue;EVC;0xDA;0001;A;;;22 0001;x;;01\n' +
      '2026-01-01T10:00:00.000Z;lecture_continue;EVC;0xDA;0001;A;;;22 0001;x;;07\n';
    const data = parseSeriesCsv(csv);
    expect(data.rows).toHaveLength(1);
    expect(data.ignoredRows).toBe(1);
    expect(data.warnings.some((warning) => warning.includes('ligne 2'))).toBe(true);
  });

  it('rejette les en-têtes invalides et les fichiers vides', () => {
    expect(() => parseSeriesCsv('a;b\n1;2\n')).toThrow(CsvParseError);
    expect(() => parseSeriesCsv('')).toThrow('Fichier CSV vide.');
    expect(() => parseSeriesCsv(UNIFIED_HEADER)).toThrow('Aucune mesure');
    // Ancien format sans colonne `data` : plus supporté.
    expect(() =>
      parseSeriesCsv('horodatage;ecu;did;nom_parametre;valeur_brute;trame_brute\n'),
    ).toThrow('data');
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
