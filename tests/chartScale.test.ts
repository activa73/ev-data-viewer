import { describe, expect, it } from 'vitest';
import { computeDisplayRange } from '../src/lib/chartMath';
import { isSentinelDataHex } from '../src/lib/formula';
import { parseSeriesCsv } from '../src/lib/parseSeries';

describe('computeDisplayRange', () => {
  it('retourne null sans valeur numérique', () => {
    expect(computeDisplayRange([])).toBeNull();
    expect(computeDisplayRange([null, undefined, Number.NaN])).toBeNull();
  });

  it('conserve la plage réelle d’une distribution naturelle', () => {
    const values = Array.from({ length: 101 }, (_, index) => index);
    expect(computeDisplayRange(values)).toEqual({ min: 0, max: 100, trimmed: false });
  });

  it('ignore une valeur aberrante isolée sur un kilométrage', () => {
    const values = Array.from({ length: 200 }, (_, index) => 100_000 + index * 0.5);
    values.push(15_000_000);
    const range = computeDisplayRange(values);
    expect(range).not.toBeNull();
    expect(range?.trimmed).toBe(true);
    expect(range?.min).toBe(100_000);
    expect(range?.max).toBeLessThan(200_000);
  });

  it('ignore une valeur aberrante négative', () => {
    const values = Array.from({ length: 100 }, () => 12.5);
    const spread = [11.8, 12.1, 12.2, 12.5, 12.8, 13.0];
    const range = computeDisplayRange([...spread, ...values, -1_300_000]);
    expect(range).not.toBeNull();
    expect(range?.trimmed).toBe(true);
    expect(range?.min).toBeGreaterThanOrEqual(11.8);
    expect(range?.max).toBe(13);
  });

  it('préserve les valeurs utiles d’un signal majoritairement nul', () => {
    const values: number[] = new Array(900).fill(0);
    for (let value = 1; value <= 20; value++) values.push(value);
    values.push(15_000_000);
    const range = computeDisplayRange(values);
    expect(range).toEqual({ min: 0, max: 20, trimmed: true });
  });

  it('préserve un signal binaire rare 0/1', () => {
    const values: number[] = new Array(99).fill(0);
    values.push(1);
    expect(computeDisplayRange(values)).toEqual({ min: 0, max: 1, trimmed: false });
  });

  it('ignore une valeur aberrante unique sur une grandeur constante', () => {
    const values: number[] = new Array(50).fill(12_345);
    values.push(15_000_000);
    expect(computeDisplayRange(values)).toEqual({
      min: 12_345,
      max: 12_345,
      trimmed: true,
    });
  });

  it('gère une série constante', () => {
    expect(computeDisplayRange([5, 5, 5, 5])).toEqual({ min: 5, max: 5, trimmed: false });
  });

  it('peut conserver la plage complète sans écrêtage pour les courbes calculées', () => {
    const values = [-86.5, ...new Array(50).fill(0), 1, 80.5];
    expect(computeDisplayRange(values, { trimOutliers: false })).toEqual({
      min: -86.5,
      max: 80.5,
      trimmed: false,
    });
  });
});

describe('échelle complète des séries', () => {
  it('conserve toutes les valeurs tracées sans les écrêter', () => {
    const lines = [
      'horodatage;evenement;nom_calculateur;adresse_ecu;did;nom_parametre;nrc;duree_ms;trame_envoyee;trame_recue;message;data',
    ];
    for (let index = 0; index < 12; index++) {
      const value = index === 0 ? 'FF' : index === 11 ? '64' : '0A';
      lines.push(
        `2026-12-30T22:38:${String(29 + index).padStart(2, '0')}.000+01:00;lecture_continue;ECU;DA;0100;Test;;100;22 0100;62 01 00 ${value};;${value}`,
      );
    }
    const data = parseSeriesCsv(lines.join('\n'), 'full-range.csv');
    const parameter = data.parameters[0];
    expect(parameter.scaleMin).toBe(10);
    expect(parameter.scaleMax).toBe(255);
  });
});

describe('isSentinelDataHex', () => {
  it('reconnaît les octets tous à FF', () => {
    expect(isSentinelDataHex('FF')).toBe(true);
    expect(isSentinelDataHex('FF FF')).toBe(true);
    expect(isSentinelDataHex('ff ff ff ff')).toBe(true);
  });

  it('ne confond pas une valeur normale avec une sentinelle', () => {
    expect(isSentinelDataHex('00')).toBe(false);
    expect(isSentinelDataHex('FF FE')).toBe(false);
    expect(isSentinelDataHex('')).toBe(false);
    expect(isSentinelDataHex(null)).toBe(false);
  });
});

describe('échelle des séries avec sentinelle', () => {
  it('inclut un data FF FF FF dans l’échelle pour ne pas écrêter la courbe', () => {
    const csv = [
      'horodatage;evenement;nom_calculateur;adresse_ecu;did;nom_parametre;nrc;duree_ms;trame_envoyee;trame_recue;message;data',
      '2026-12-30T22:38:29.997+01:00;lecture_continue;ABS control unit;D4;C001;Distance;;112;22 C0 01;62 C0 01 03 0B;;03 0B',
      '2026-12-30T22:38:30.997+01:00;lecture_continue;ABS control unit;D4;C001;Distance;;112;22 C0 01;62 C0 01 FF FF FF;;FF FF FF',
    ].join('\n');
    const data = parseSeriesCsv(csv, 'sentinel.csv');
    const parameter = data.parameters[0];
    expect(parameter.min).toBe(779);
    expect(parameter.max).toBe(16_777_215);
    expect(parameter.scaleMin).toBe(779);
    expect(parameter.scaleMax).toBe(16_777_215);
  });
});
