import { describe, expect, it } from 'vitest';
import { evaluateFormula, formatComputedValue } from '../src/lib/formula';

const ctx = (raw: number | null) => ({ raw, hex: raw });

describe('evaluateFormula', () => {
  it('calcule les opérations arithmétiques et priorités', () => {
    expect(evaluateFormula('1 + 2 * 3', ctx(0))).toEqual({ ok: true, value: 7 });
    expect(evaluateFormula('(1 + 2) * 3', ctx(0))).toEqual({ ok: true, value: 9 });
    expect(evaluateFormula('-2 ** 2', ctx(0))).toEqual({ ok: true, value: -4 });
    expect(evaluateFormula('2 ** 3 ** 2', ctx(0))).toEqual({ ok: true, value: 512 });
    expect(evaluateFormula('10 % 3', ctx(0))).toEqual({ ok: true, value: 1 });
    expect(evaluateFormula('1e3 / 4', ctx(0))).toEqual({ ok: true, value: 250 });
  });

  it('utilise raw ou hex comme valeur brute', () => {
    expect(evaluateFormula('(raw - 300) * 0.01', ctx(12345))).toEqual({
      ok: true,
      value: 120.45,
    });
    expect(evaluateFormula('raw / 10', ctx(255))).toEqual({ ok: true, value: 25.5 });
    expect(evaluateFormula('hex & 0xFF', ctx(0xb8))).toEqual({ ok: true, value: 0xb8 });
    expect(evaluateFormula('(hex >> 8) & 0xFF', ctx(0x0bb8))).toEqual({ ok: true, value: 0x0b });
    expect(evaluateFormula('VALEUR_BRUTE * 2', ctx(21))).toEqual({ ok: true, value: 42 });
  });

  it('accepte les littéraux hexadécimaux et les fonctions', () => {
    expect(evaluateFormula('0xB8', ctx(null))).toEqual({ ok: true, value: 0xb8 });
    expect(evaluateFormula('round(raw / 10, 2)', ctx(1234))).toEqual({ ok: true, value: 123.4 });
    expect(evaluateFormula('abs(-3) + floor(2.9) + ceil(1.1) + trunc(4.9)', ctx(0))).toEqual({
      ok: true,
      value: 11,
    });
    expect(evaluateFormula('min(raw, 10, 20)', ctx(15))).toEqual({ ok: true, value: 10 });
    expect(evaluateFormula('max(raw, 10, 20)', ctx(15))).toEqual({ ok: true, value: 20 });
    expect(evaluateFormula('clamp(raw, 0, 100)', ctx(150))).toEqual({ ok: true, value: 100 });
    expect(evaluateFormula('sqrt(16) + pow(2, 3)', ctx(0))).toEqual({ ok: true, value: 12 });
    expect(evaluateFormula('~0', ctx(null))).toEqual({ ok: true, value: -1 });
  });

  it('extrait les octets, signe et flottant depuis dataHex', () => {
    const data = { raw: 0x0e005a6d, hex: 0x0e005a6d, dataHex: '0E 00 5A 6D' };
    expect(evaluateFormula('byte(0)', data)).toEqual({ ok: true, value: 0x0e });
    expect(evaluateFormula('byte(2) * 256 + byte(3)', data)).toEqual({
      ok: true,
      value: 0x5a6d,
    });
    expect(evaluateFormula('raw(0)', data)).toEqual({ ok: true, value: 0x0e });
    expect(evaluateFormula('raw(2) * 256 + raw(3)', data)).toEqual({
      ok: true,
      value: 0x5a6d,
    });
    expect(evaluateFormula('raw + raw(3)', data)).toEqual({
      ok: true,
      value: 0x0e005a6d + 0x6d,
    });
    expect(evaluateFormula('signed8(byte(0))', { raw: 0, hex: 0, dataHex: 'FF' })).toEqual({
      ok: true,
      value: -1,
    });
    expect(evaluateFormula('signed8(byte(0))', { raw: 0, hex: 0, dataHex: '80' })).toEqual({
      ok: true,
      value: -128,
    });
    expect(evaluateFormula('signed16(0xFFFF)', ctx(null))).toEqual({ ok: true, value: -1 });
    expect(evaluateFormula('signed16(0x8000)', ctx(null))).toEqual({
      ok: true,
      value: -32768,
    });
    expect(evaluateFormula('signed32(0xFFFFFFFF)', ctx(null))).toEqual({ ok: true, value: -1 });
    expect(evaluateFormula('signed32(0x80000000)', ctx(null))).toEqual({
      ok: true,
      value: -2147483648,
    });
    expect(
      evaluateFormula('float32(byte(0), byte(1), byte(2), byte(3))', {
        raw: 0,
        hex: 0,
        dataHex: '3F 80 00 00',
      }),
    ).toEqual({ ok: true, value: 1 });
    expect(evaluateFormula('byte(4)', data)).toMatchObject({ ok: false });
    expect(evaluateFormula('byte(0)', { raw: null, hex: null })).toEqual({
      ok: true,
      value: null,
    });
  });

  it('gère formule vide et valeur brute absente', () => {
    expect(evaluateFormula('', ctx(10))).toEqual({ ok: true, value: null });
    expect(evaluateFormula('   ', ctx(10))).toEqual({ ok: true, value: null });
    expect(evaluateFormula('raw * 2', ctx(null))).toEqual({ ok: true, value: null });
    expect(evaluateFormula('hex & 0xFF', ctx(null))).toEqual({ ok: true, value: null });
    // Une formule constante reste calculable sans valeur brute.
    expect(evaluateFormula('1 + 2', ctx(null))).toEqual({ ok: true, value: 3 });
  });

  it('signale les formules invalides', () => {
    const isError = (formula: string, raw: number | null = 10): boolean => {
      const result = evaluateFormula(formula, ctx(raw));
      return !result.ok;
    };
    expect(isError('raw *')).toBe(true);
    expect(isError('raw +')).toBe(true);
    expect(isError('(raw + 1')).toBe(true);
    expect(isError('inconnue * 2')).toBe(true);
    expect(isError('foo(2)')).toBe(true);
    expect(isError('round(1, 2, 3)')).toBe(true);
    expect(isError('raw / 0')).toBe(true);
    expect(isError('raw % 0')).toBe(true);
    expect(isError('sqrt(-1)')).toBe(true);
    expect(isError('1 @ 2')).toBe(true);
    expect(isError('raw', 10) === false).toBe(true);
    // Erreur de syntaxe détectée même si la valeur brute est absente.
    expect(isError('raw *', null)).toBe(true);
  });

  it('tronque les formules trop longues', () => {
    expect(evaluateFormula('1+' .repeat(200) + '1', ctx(0))).toMatchObject({ ok: false });
  });
});

describe('formatComputedValue', () => {
  it('formate les résultats de façon lisible', () => {
    expect(formatComputedValue(120.45)).toBe('120,45');
    expect(formatComputedValue(42)).toBe('42');
    expect(formatComputedValue(-0.125)).toBe('-0,125');
    expect(formatComputedValue(1 / 3)).toBe('0,3333');
    expect(formatComputedValue(Number.NaN)).toBe('—');
  });
});
