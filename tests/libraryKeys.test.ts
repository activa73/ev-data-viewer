import { describe, expect, it } from 'vitest';
import { isEcuDidKey } from '../src/lib/libraryKeys';

describe('isEcuDidKey', () => {
  it('accepte les clés ECU-DID', () => {
    expect(isEcuDidKey('DA-02D2')).toBe(true);
    expect(isEcuDidKey('DB-9001')).toBe(true);
  });

  it('rejette les anciennes clés sans ECU', () => {
    expect(isEcuDidKey('02D2')).toBe(false);
    expect(isEcuDidKey('')).toBe(false);
    expect(isEcuDidKey('-02D2')).toBe(false);
    expect(isEcuDidKey('DA-')).toBe(false);
    expect(isEcuDidKey('DA-02D2-extra')).toBe(false);
  });
});
