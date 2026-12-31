import { isEcuDidKey } from './libraryKeys';

export const FORMULA_KEY_PREFIX = 'ev-data-viewer.formula.v1.';
export const UNIT_KEY_PREFIX = 'ev-data-viewer.unit.v1.';

export interface FormulaLibraryEntry {
  key: string;
  formula: string;
  unit: string;
}

export interface FormulaLibraryStorage {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/**
 * Normalise une clé ECU-DID saisie par l'utilisateur (casse, espaces et
 * préfixes `0x` tolérés) puis vérifie qu'elle reste exploitable.
 */
export function normalizeLibraryKey(input: string): string | null {
  const compact = input.trim().toUpperCase().replace(/\s+/g, '');
  const parts = compact.split('-');
  if (parts.length !== 2) return null;
  const clean = (part: string) => part.replace(/^0X/, '');
  const ecu = clean(parts[0]);
  const did = clean(parts[1]);
  if (!ecu || !did) return null;
  const key = `${ecu}-${did}`;
  return isEcuDidKey(key) ? key : null;
}

/** Sépare une clé ECU-DID en ses deux composants pour l'affichage en colonnes. */
export function splitLibraryKey(key: string): { ecu: string; did: string } | null {
  if (!isEcuDidKey(key)) return null;
  const [ecu, did] = key.split('-');
  return { ecu: ecu.trim(), did: did.trim() };
}

export function readFormulaLibrary(
  storage: FormulaLibraryStorage | null,
): FormulaLibraryEntry[] {
  if (!storage) return [];
  const map = new Map<string, { formula: string; unit: string }>();
  try {
    for (let index = 0; index < storage.length; index++) {
      const storageKey = storage.key(index);
      if (!storageKey) continue;
      const isFormula = storageKey.startsWith(FORMULA_KEY_PREFIX);
      const isUnit = storageKey.startsWith(UNIT_KEY_PREFIX);
      if (!isFormula && !isUnit) continue;
      const prefix = isFormula ? FORMULA_KEY_PREFIX : UNIT_KEY_PREFIX;
      const key = storageKey.slice(prefix.length);
      if (!isEcuDidKey(key)) continue;
      const entry = map.get(key) ?? { formula: '', unit: '' };
      const value = storage.getItem(storageKey) ?? '';
      if (isFormula) entry.formula = value;
      else entry.unit = value;
      map.set(key, entry);
    }
  } catch {
    return [];
  }
  return [...map.entries()]
    .map(([key, value]) => ({ key, formula: value.formula, unit: value.unit }))
    .sort((a, b) => a.key.localeCompare(b.key, 'fr', { numeric: true, sensitivity: 'base' }));
}

export function saveFormulaLibraryEntry(
  storage: FormulaLibraryStorage | null,
  key: string,
  entry: { formula?: string; unit?: string },
): boolean {
  if (!storage || !isEcuDidKey(key)) return false;
  try {
    if (entry.formula !== undefined) {
      if (entry.formula.trim() === '') storage.removeItem(FORMULA_KEY_PREFIX + key);
      else storage.setItem(FORMULA_KEY_PREFIX + key, entry.formula);
    }
    if (entry.unit !== undefined) {
      if (entry.unit.trim() === '') storage.removeItem(UNIT_KEY_PREFIX + key);
      else storage.setItem(UNIT_KEY_PREFIX + key, entry.unit);
    }
    return true;
  } catch {
    return false;
  }
}

export function deleteFormulaLibraryEntry(
  storage: FormulaLibraryStorage | null,
  key: string,
): boolean {
  if (!storage || !isEcuDidKey(key)) return false;
  try {
    storage.removeItem(FORMULA_KEY_PREFIX + key);
    storage.removeItem(UNIT_KEY_PREFIX + key);
    return true;
  } catch {
    return false;
  }
}
