import { describe, expect, it } from 'vitest';
import { computeDisplayRange } from '../src/lib/chartMath';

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
});
