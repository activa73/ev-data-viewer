import type { ObjectDictionaryEntry } from './interpretation';

const OBJECT_DICTIONARY_KEY = 'ev-data-viewer.object-dictionary-v1';

/**
 * Lit un dictionnaire personnalisé au format texte :
 * une entrée par ligne, `termes entendus = mots-clés du paramètre`.
 * Les termes et mots-clés sont séparés par des virgules.
 */
export function parseObjectDictionaryText(text: string): ObjectDictionaryEntry[] {
  const entries: ObjectDictionaryEntry[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const separator = line.indexOf('=');
    if (separator < 0) continue;
    const terms = line
      .slice(0, separator)
      .split(',')
      .map((term) => term.trim())
      .filter(Boolean);
    const labelKeywords = line
      .slice(separator + 1)
      .split(',')
      .map((keyword) => keyword.trim())
      .filter(Boolean);
    if (terms.length === 0 || labelKeywords.length === 0) continue;
    entries.push({ terms, labelKeywords });
  }
  return entries;
}

export function formatObjectDictionaryText(entries: ObjectDictionaryEntry[]): string {
  return entries
    .map((entry) => `${entry.terms.join(', ')} = ${entry.labelKeywords.join(', ')}`)
    .join('\n');
}

export function loadCustomObjectDictionary(): ObjectDictionaryEntry[] {
  try {
    const raw = localStorage.getItem(OBJECT_DICTIONARY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const entries: ObjectDictionaryEntry[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const record = item as { terms?: unknown; labelKeywords?: unknown };
      if (!Array.isArray(record.terms) || !Array.isArray(record.labelKeywords)) continue;
      const terms = record.terms.filter((value): value is string => typeof value === 'string');
      const labelKeywords = record.labelKeywords.filter(
        (value): value is string => typeof value === 'string',
      );
      if (terms.length > 0 && labelKeywords.length > 0) {
        entries.push({ terms, labelKeywords });
      }
    }
    return entries;
  } catch {
    return [];
  }
}

export function saveCustomObjectDictionaryText(text: string): void {
  try {
    localStorage.setItem(
      OBJECT_DICTIONARY_KEY,
      JSON.stringify(parseObjectDictionaryText(text)),
    );
  } catch {
    // Stockage indisponible : le dictionnaire reste valable pour la session.
  }
}

export function loadObjectDictionaryText(): string {
  return formatObjectDictionaryText(loadCustomObjectDictionary());
}
