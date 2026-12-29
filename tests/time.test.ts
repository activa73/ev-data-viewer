import { describe, expect, it } from 'vitest';
import { formatAxisTime, formatClock, parseIsoTimestamp } from '../src/lib/time';

describe('parseIsoTimestamp', () => {
  it('interprète les fractions de seconde variables', () => {
    expect(parseIsoTimestamp('2026-12-29T17:50:47.45+01:00')).toBe(
      Date.UTC(2026, 11, 29, 16, 50, 47, 450),
    );
    expect(parseIsoTimestamp('2026-12-29T17:49:45.16+01:00')).toBe(
      Date.UTC(2026, 11, 29, 16, 49, 45, 160),
    );
    expect(parseIsoTimestamp('2026-12-29T17:49:45+01:00')).toBe(
      Date.UTC(2026, 11, 29, 16, 49, 45, 0),
    );
    expect(parseIsoTimestamp('2026-12-29T17:49:45.123456+01:00')).toBe(
      Date.UTC(2026, 11, 29, 16, 49, 45, 123),
    );
  });

  it('gère UTC et les fuseaux négatifs', () => {
    expect(parseIsoTimestamp('2026-12-29T16:50:47.450Z')).toBe(
      Date.UTC(2026, 11, 29, 16, 50, 47, 450),
    );
    expect(parseIsoTimestamp('2026-12-29T11:50:47.450-05:00')).toBe(
      Date.UTC(2026, 11, 29, 16, 50, 47, 450),
    );
  });

  it('rejette les horodatages invalides', () => {
    expect(parseIsoTimestamp('')).toBeNull();
    expect(parseIsoTimestamp('pas une date')).toBeNull();
    expect(parseIsoTimestamp('2026-02-30T10:00:00Z')).toBeNull();
    expect(parseIsoTimestamp('2026-12-29T25:00:00+01:00')).toBeNull();
    expect(parseIsoTimestamp('2026-12-29T16:50:47.450+99:00')).toBeNull();
  });
});

describe('formatClock', () => {
  it('formate les durées positives, négatives et longues', () => {
    expect(formatClock(21.585)).toBe('00:21.585');
    expect(formatClock(-0.155)).toBe('-00:00.155');
    expect(formatClock(3661.007)).toBe('01:01:01.007');
    expect(formatClock(12.5, false)).toBe('00:12');
    expect(formatClock(Number.NaN)).toBe('--:--');
  });
});

describe('formatAxisTime', () => {
  it('adapte la précision à la plage affichée', () => {
    expect(formatAxisTime(12.5, 5)).toBe('12.50 s');
    expect(formatAxisTime(65, 200)).toBe('01:05');
    expect(formatAxisTime(3665, 7200)).toBe('1:01:05');
    expect(formatAxisTime(-2, 5)).toBe('-2.00 s');
  });
});
