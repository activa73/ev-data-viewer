import { describe, expect, it } from 'vitest';
import {
  deleteFormulaLibraryEntry,
  FORMULA_KEY_PREFIX,
  normalizeLibraryKey,
  readFormulaLibrary,
  saveFormulaLibraryEntry,
  splitLibraryKey,
  UNIT_KEY_PREFIX,
  type FormulaLibraryStorage,
} from '../src/lib/formulaLibrary';

class MemoryStorage implements FormulaLibraryStorage {
  private readonly map = new Map<string, string>();

  get length(): number {
    return this.map.size;
  }

  key(index: number): string | null {
    return [...this.map.keys()][index] ?? null;
  }

  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }

  removeItem(key: string): void {
    this.map.delete(key);
  }
}

describe('normalizeLibraryKey / splitLibraryKey', () => {
  it('normalise la casse, les espaces et les préfixes 0x', () => {
    expect(normalizeLibraryKey(' da - 02d2 ')).toBe('DA-02D2');
    expect(normalizeLibraryKey('0xDA-0x02D2')).toBe('DA-02D2');
    expect(normalizeLibraryKey('DA')).toBeNull();
    expect(normalizeLibraryKey('DA-02D2-extra')).toBeNull();
  });

  it('sépare ECU et DID', () => {
    expect(splitLibraryKey('DA-02D2')).toEqual({ ecu: 'DA', did: '02D2' });
    expect(splitLibraryKey('DA')).toBeNull();
  });
});

describe('bibliothèque de formules et unités', () => {
  it('lit, trie et ignore les clés invalides', () => {
    const storage = new MemoryStorage();
    storage.setItem(`${FORMULA_KEY_PREFIX}DB-9001`, 'raw * 2');
    storage.setItem(`${UNIT_KEY_PREFIX}DB-9001`, 'V');
    storage.setItem(`${FORMULA_KEY_PREFIX}DA-02D2`, '(raw - 300) * 0.01');
    storage.setItem(`${FORMULA_KEY_PREFIX}02D2`, 'legacy');
    storage.setItem('autre.cle', 'x');

    expect(readFormulaLibrary(storage)).toEqual([
      { key: 'DA-02D2', formula: '(raw - 300) * 0.01', unit: '' },
      { key: 'DB-9001', formula: 'raw * 2', unit: 'V' },
    ]);
  });

  it('enregistre une entrée et supprime les champs vidés', () => {
    const storage = new MemoryStorage();
    expect(
      saveFormulaLibraryEntry(storage, 'DA-02D2', {
        formula: 'raw * 0.5',
        unit: 'km/h',
      }),
    ).toBe(true);
    expect(storage.getItem(`${FORMULA_KEY_PREFIX}DA-02D2`)).toBe('raw * 0.5');
    expect(storage.getItem(`${UNIT_KEY_PREFIX}DA-02D2`)).toBe('km/h');

    expect(saveFormulaLibraryEntry(storage, 'DA-02D2', { formula: '  ', unit: '' })).toBe(true);
    expect(storage.getItem(`${FORMULA_KEY_PREFIX}DA-02D2`)).toBeNull();
    expect(storage.getItem(`${UNIT_KEY_PREFIX}DA-02D2`)).toBeNull();
  });

  it('supprime les deux entrées d’une clé', () => {
    const storage = new MemoryStorage();
    saveFormulaLibraryEntry(storage, 'DA-02D2', { formula: 'raw', unit: 'V' });
    saveFormulaLibraryEntry(storage, 'DB-9001', { formula: 'raw', unit: 'A' });

    expect(deleteFormulaLibraryEntry(storage, 'DA-02D2')).toBe(true);
    expect(readFormulaLibrary(storage)).toEqual([
      { key: 'DB-9001', formula: 'raw', unit: 'A' },
    ]);
  });
});
