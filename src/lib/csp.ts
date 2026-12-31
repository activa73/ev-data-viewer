import { validateFormula } from './formula';

export const CSP_FORMULA_MAX_LENGTH = 300;

export interface CspEntry {
  /** Position dans le tableau JSON d'origine. */
  index: number;
  /** Clé bibliothèque `ECU-DID` (ex. `DA-F49A`), vide si introuvable. */
  key: string;
  ecu: string;
  did: string;
  name: string;
  shortName: string;
  command: string;
  header: string;
  /** Formule brute du fichier `.csp` (champ `FR`). */
  baseFormula: string;
  /** Formule convertie dans la syntaxe de l'application, si possible. */
  convertedFormula: string | null;
  /** Explication en cas de conversion impossible ou de clé manquante. */
  conversionError: string | null;
  /** Vrai si la ligne peut être exportée vers la bibliothèque. */
  exportable: boolean;
  /** Code d'unité Car Scanner (`UN`), non exporté automatiquement. */
  unitCode: number | null;
  /** Unité lisible extraite d'un fichier CSV de PID (ex. `V`, `%`), si connue. */
  suggestedUnit?: string | null;
}

export interface CspConversion {
  formula: string | null;
  error: string | null;
}

/**
 * Correspondances connues entre les codes d'unité numériques Car Scanner (`UN`)
 * et les libellés lisibles utilisés dans l'application. Les codes absents ou `0`
 * (générique) ne sont pas convertis et restent modifiables dans le tableau.
 */
const CSP_UNIT_BY_CODE: Readonly<Record<number, string>> = {
  1: 'km/h',
  3: 'km',
  6: 'tr/min',
  7: '°',
  10: 'V',
  13: 'Nm',
  14: '%',
  15: '°C',
  17: 's',
  18: 'min',
  27: 'kΩ',
  30: 'Hz',
  42: 'm/s²',
  43: 'm/s²',
  46: 'kW',
  48: 'bar',
  49: 'mV',
  53: 'W',
  54: 'h',
  57: 'min',
  59: 'A',
  60: 'kWh',
  61: 'Wh',
  62: 'Ah',
  69: 'hPa',
  71: '°/s',
};

/** Retourne l'unité lisible associée à un code `UN`, ou une chaîne vide si inconnue. */
export function cspUnitLabel(unitCode: number | null): string {
  if (unitCode == null) return '';
  return CSP_UNIT_BY_CODE[unitCode] ?? '';
}

function byteIndex(name: string): number {
  let value = 0;
  for (const char of name) {
    value = value * 26 + (char.charCodeAt(0) - 64);
  }
  return value - 1;
}

/**
 * Convertit une formule Car Scanner (`A`, `B`, …, `SIGNED`, `FLOAT32`, `@&`, …)
 * vers la syntaxe de l'application (`byte(0)`, `signed8`, `float32`, `&`, …).
 */
export function convertCspFormula(source: string): CspConversion {
  const base = source.trim();
  if (base === '') return { formula: null, error: 'Formule CSP vide.' };
  if (base.includes('{') || base.includes('}')) {
    return { formula: null, error: 'Référence croisée {…} non convertible.' };
  }

  let out = '';
  let index = 0;
  while (index < base.length) {
    const char = base[index];
    if (char === '@') {
      const rest = base.slice(index);
      const operator = ['@<<', '@>>', '@&', '@^', '@|', '@~'].find((token) =>
        rest.startsWith(token),
      );
      if (!operator) {
        return {
          formula: null,
          error: `Opérateur Car Scanner non reconnu : « ${rest.slice(0, 2)} ».`,
        };
      }
      out += operator.slice(1);
      index += operator.length;
      continue;
    }
    if (/[A-Za-z_]/.test(char)) {
      let end = index + 1;
      while (end < base.length && /[A-Za-z0-9_]/.test(base[end])) end++;
      const word = base.slice(index, end);
      const upper = word.toUpperCase();
      if (upper === 'SIGNED') {
        out += 'signed8';
        index = end;
        continue;
      }
      if (upper === 'FLOAT32') {
        out += 'float32';
        index = end;
        continue;
      }
      if (/^[A-Za-z]{1,2}$/.test(word)) {
        let look = end;
        while (look < base.length && /\s/.test(base[look])) look++;
        if (base[look] === '(') {
          return {
            formula: null,
            error: `Fonction Car Scanner non prise en charge : « ${word}() ».`,
          };
        }
        out += `byte(${byteIndex(upper)})`;
        index = end;
        continue;
      }
      return {
        formula: null,
        error: `Identifiant Car Scanner non pris en charge : « ${word} ».`,
      };
    }
    out += char;
    index++;
  }

  const formula = out.trim();
  if (formula.length > CSP_FORMULA_MAX_LENGTH) {
    return {
      formula: null,
      error: `Formule convertie trop longue (${CSP_FORMULA_MAX_LENGTH} caractères maximum).`,
    };
  }
  if (formula === '') return { formula: null, error: 'Formule CSP vide.' };
  const syntaxError = validateFormula(formula);
  if (syntaxError) {
    return { formula: null, error: `Formule convertie invalide : ${syntaxError}` };
  }
  return { formula, error: null };
}

function asText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function extractEcuDid(entry: Record<string, unknown>): { ecu: string; did: string; key: string } {
  const name = asText(entry.NM);
  const match = /\[\s*([0-9A-F]{2})\s+([0-9A-F]{4})\s*\]/i.exec(name);
  if (match) {
    const ecu = match[1].toUpperCase();
    const did = match[2].toUpperCase();
    return { ecu, did, key: `${ecu}-${did}` };
  }
  const header = asText(entry.HDR).replace(/\s+/g, '').toUpperCase();
  const command = asText(entry.CMD).replace(/\s+/g, '').toUpperCase();
  const ecu = /^[0-9A-F]{4,}$/.test(header) ? header.slice(2, 4) : '';
  const did = /^[0-9A-F]{6,}$/.test(command) ? command.slice(2, 6) : '';
  if (/^[0-9A-F]{2}$/.test(ecu) && /^[0-9A-F]{4}$/.test(did)) {
    return { ecu, did, key: `${ecu}-${did}` };
  }
  return { ecu: '', did: '', key: '' };
}

/** Lit un fichier Car Scanner `.csp` (tableau JSON, BOM UTF-8 optionnel). */
export function parseCspFile(text: string): CspEntry[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw new Error('fichier .csp illisible : JSON invalide.');
  }
  if (!Array.isArray(parsed)) {
    throw new Error('format .csp invalide : tableau JSON attendu.');
  }

  const entries: CspEntry[] = [];
  parsed.forEach((raw, position) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
    const item = raw as Record<string, unknown>;
    const { ecu, did, key } = extractEcuDid(item);
    const name = asText(item.NM) || asText(item.SNM) || key || `Entrée ${position + 1}`;
    const baseFormula = asText(item.FR);
    const conversion = convertCspFormula(baseFormula);
    const reasons: string[] = [];
    if (conversion.error) reasons.push(conversion.error);
    if (!key) reasons.push('ECU/DID introuvable.');
    const conversionError = reasons.length > 0 ? reasons.join(' ') : null;
    const unit = item.UN;
    entries.push({
      index: entries.length,
      key,
      ecu,
      did,
      name,
      shortName: asText(item.SNM),
      command: asText(item.CMD).replace(/\s+/g, '').toUpperCase(),
      header: asText(item.HDR).replace(/\s+/g, '').toUpperCase(),
      baseFormula,
      convertedFormula: conversion.formula,
      conversionError,
      exportable: key !== '' && conversion.formula !== null && reasons.length === 0,
      unitCode: typeof unit === 'number' && Number.isFinite(unit) ? unit : null,
    });
  });

  if (entries.length === 0) {
    throw new Error('aucune entrée exploitable dans le fichier .csp.');
  }
  return entries;
}

export type CspFormulaChoice = 'keep' | 'replace';

/**
 * Construit les formules à écrire dans la bibliothèque à partir des lignes cochées.
 * Une ligne dont le choix explicite est `keep` conserve la formule existante.
 * En cas de doublon ECU-DID, la dernière ligne cochée dans l'ordre du fichier l'emporte.
 */
export function buildCspLibraryFormulas(
  entries: readonly CspEntry[],
  selectedIndices: ReadonlySet<number>,
  choices?: ReadonlyMap<number, CspFormulaChoice>,
): Record<string, string> {
  const formulas: Record<string, string> = {};
  for (const entry of entries) {
    if (!entry.exportable || entry.convertedFormula == null) continue;
    if (!selectedIndices.has(entry.index)) continue;
    if (choices?.get(entry.index) === 'keep') continue;
    formulas[entry.key] = entry.convertedFormula;
  }
  return formulas;
}

/**
 * Construit les unités à écrire dans la bibliothèque pour les lignes cochées.
 * Les champs vides ou composés uniquement d'espaces sont ignorés.
 */
export function buildCspLibraryUnits(
  entries: readonly CspEntry[],
  selectedIndices: ReadonlySet<number>,
  unitsByIndex: ReadonlyMap<number, string>,
): Record<string, string> {
  const units: Record<string, string> = {};
  for (const entry of entries) {
    if (!entry.exportable || !selectedIndices.has(entry.index)) continue;
    const unit = (unitsByIndex.get(entry.index) ?? '').trim();
    if (unit === '') continue;
    units[entry.key] = unit;
  }
  return units;
}
