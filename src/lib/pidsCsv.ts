import { parseCsv } from './csv';
import type { CspConversion, CspEntry } from './csp';
import { validateFormula } from './formula';

export const PIDS_FORMULA_MAX_LENGTH = 300;

export interface PidsConversion extends CspConversion {
  /** Unité lisible extraite des crochets du décodage (ex. `V`, `%`). */
  unit: string | null;
}

const UNIT_ALIASES: Readonly<Record<string, string>> = {
  'N·m': 'Nm',
  'm/s2': 'm/s²',
  '%g': '%',
};

/**
 * Extrait le décodage exploitable d'une cellule `decoding_fr`/`decoding_en`
 * (notation `raw x 0,01 [%]`, `int16/10 [Nm]`, …) et le convertit vers la
 * syntaxe de l'application (`raw * 0.01`, `signed16(raw)/10`, …).
 */
export function convertPidsDecoding(source: string): PidsConversion {
  const raw = source.trim();
  if (raw === '') {
    return { formula: null, error: 'Décodage absent du fichier CSV.', unit: null };
  }

  const brackets = [...raw.matchAll(/\[([^\]]+)\]/g)].map((match) => match[1].trim());
  const unitCandidates = brackets.filter((text) => !/^bits?\b/i.test(text));
  let unit = unitCandidates.length > 0 ? unitCandidates[unitCandidates.length - 1] : null;
  if (unit != null) {
    unit = UNIT_ALIASES[unit] ?? unit;
    if (unit === '') unit = null;
  }

  // Les annotations [bits x-y] décrivent le champ brut mais ne changent pas le calcul.
  let working = raw.replace(/\[\s*bits?\b[^\]]*\]/gi, ' ').trim();
  const bracketIndex = working.indexOf('[');
  if (bracketIndex >= 0) working = working.slice(0, bracketIndex).trim();
  // Coupe les commentaires en texte libre après une virgule ou un point-virgule,
  // sans toucher aux virgules décimales françaises (entre deux chiffres).
  const separator = working.search(/(?<!\d)[;,]|,(?!\d)|;/);
  if (separator >= 0) working = working.slice(0, separator).trim();

  if (working === '') {
    return { formula: null, error: 'Décodage textuel non convertible automatiquement.', unit };
  }

  let expression = working
    .replace(/×/g, '*')
    .replace(/\s+[xX]\s+/g, '*')
    .replace(/(\d),(\d)/g, '$1.$2')
    .replace(/\bint8\b/gi, 'signed8(raw)')
    .replace(/\bint16\b/gi, 'signed16(raw)')
    .replace(/\bint32\b/gi, 'signed32(raw)')
    .replace(/\s+/g, ' ')
    .trim();

  if (!/\braw\b/i.test(expression)) {
    return { formula: null, error: 'Décodage textuel non convertible automatiquement.', unit };
  }
  expression = expression.replace(/\bRAW\b/gi, 'raw');

  if (expression.length > PIDS_FORMULA_MAX_LENGTH) {
    return {
      formula: null,
      error: `Formule convertie trop longue (${PIDS_FORMULA_MAX_LENGTH} caractères maximum).`,
      unit,
    };
  }
  const syntaxError = validateFormula(expression);
  if (syntaxError) {
    return { formula: null, error: 'Décodage textuel non convertible automatiquement.', unit };
  }
  return { formula: expression, error: null, unit };
}

function cellAt(row: string[], index: number): string {
  if (index < 0) return '';
  return (row[index] ?? '').trim();
}

/**
 * Lit un export CSV de PID 29 bits (`ecu,request_id,did,length_bytes,status,
 * confidence,evidence,meaning_en,meaning_fr,decoding_en,decoding_fr,…`) et le
 * convertit en entrées du même format que l'import `.csp`.
 *
 * Les lignes sans description ni décodage (DID inconnus non suivis) sont
 * ignorées ; les lignes décrites sans décodage numérique restent visibles mais
 * ne sont pas exportables.
 */
export function parsePidsCsvFile(text: string): CspEntry[] {
  const rows = parseCsv(text, ',');
  if (rows.length === 0) {
    throw new Error('fichier CSV de PID vide.');
  }
  const header = rows[0].map((name) => name.trim().toLowerCase());
  const indexOf = (name: string): number => header.indexOf(name);
  const ecuIndex = indexOf('ecu');
  const didIndex = indexOf('did');
  if (ecuIndex < 0 || didIndex < 0) {
    throw new Error('fichier CSV de PID invalide : colonnes ecu et did attendues.');
  }
  const requestIndex = indexOf('request_id');
  const meaningFrIndex = indexOf('meaning_fr');
  const meaningEnIndex = indexOf('meaning_en');
  const decodingFrIndex = indexOf('decoding_fr');
  const decodingEnIndex = indexOf('decoding_en');
  if (
    meaningFrIndex < 0 &&
    meaningEnIndex < 0 &&
    decodingFrIndex < 0 &&
    decodingEnIndex < 0
  ) {
    throw new Error(
      'fichier CSV de PID invalide : colonnes meaning_fr/decoding_fr attendues.',
    );
  }

  const entries: CspEntry[] = [];
  for (const row of rows.slice(1)) {
    const ecu = cellAt(row, ecuIndex).replace(/\s+/g, '').toUpperCase();
    const did = cellAt(row, didIndex).replace(/\s+/g, '').toUpperCase();
    const nameFr = cellAt(row, meaningFrIndex);
    const nameEn = cellAt(row, meaningEnIndex);
    const decodingFr = cellAt(row, decodingFrIndex);
    const decodingEn = cellAt(row, decodingEnIndex);
    const name = nameFr || nameEn;
    const baseFormula = decodingFr || decodingEn;
    if (!name && !baseFormula) continue;
    const validEcu = /^[0-9A-F]{2}$/.test(ecu);
    const validDid = /^[0-9A-F]{4}$/.test(did);
    const key = validEcu && validDid ? `${ecu}-${did}` : '';
    const conversion = convertPidsDecoding(baseFormula);
    const reasons: string[] = [];
    if (conversion.error) reasons.push(conversion.error);
    if (!key) reasons.push('ECU/DID introuvable.');
    entries.push({
      index: entries.length,
      key,
      ecu: validEcu ? ecu : '',
      did: validDid ? did : '',
      name: name || `DID ${did || '?'}`,
      shortName: '',
      command: validDid ? `22${did}` : '',
      header: cellAt(row, requestIndex).replace(/\s+/g, '').toUpperCase(),
      baseFormula,
      convertedFormula: conversion.formula,
      conversionError: reasons.length > 0 ? reasons.join(' ') : null,
      exportable:
        key !== '' && conversion.formula !== null && reasons.length === 0,
      unitCode: null,
      suggestedUnit: conversion.unit,
    });
  }

  if (entries.length === 0) {
    throw new Error('aucune entrée exploitable dans le fichier CSV de PID.');
  }
  return entries;
}
