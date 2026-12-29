import type { CsvKind } from './types';

export function detectCsvKind(text: string): CsvKind {
  const firstLine = text.replace(/^\uFEFF/, '').split(/\r?\n|\r/, 1)[0] ?? '';
  const header = firstLine.toLowerCase();
  if (header.includes('evenement') && header.includes('resultat')) return 'log';
  if (header.includes('valeur_brute') && header.includes('nom_parametre')) return 'series';
  if (header.includes('ecu') && header.includes('did') && header.includes('horodatage')) {
    return 'series';
  }
  return 'unknown';
}

const AUDIO_EXTENSIONS = /\.(m4a|mp3|wav|ogg|oga|aac|flac|opus|weba|mp4)$/i;

export function isAudioFileName(name: string, mime = ''): boolean {
  return mime.startsWith('audio/') || AUDIO_EXTENSIONS.test(name);
}

export interface DragDataTransferLike {
  types?: ArrayLike<string> | Iterable<string> | null;
  files?: ArrayLike<unknown> | null;
  items?: ArrayLike<{ kind?: string }> | null;
}

function readTypes(types: DragDataTransferLike['types']): string[] {
  if (!types) return [];
  if (Array.isArray(types)) return types as string[];
  try {
    return Array.from(types as ArrayLike<string>);
  } catch {
    return [];
  }
}

/**
 * Détecte un glisser-déposer de fichiers de façon tolérante aux navigateurs :
 * `DataTransfer.types` peut être un tableau, une DOMStringList ou exposer des
 * types spécifiques (Firefox : `application/x-moz-file`).
 */
export function dragHasFiles(dataTransfer: DragDataTransferLike | null | undefined): boolean {
  if (!dataTransfer) return false;
  const types = readTypes(dataTransfer.types);
  if (types.includes('Files') || types.includes('application/x-moz-file')) return true;
  if (dataTransfer.files && dataTransfer.files.length > 0) return true;
  if (dataTransfer.items) {
    for (let i = 0; i < dataTransfer.items.length; i++) {
      if (dataTransfer.items[i]?.kind === 'file') return true;
    }
  }
  return false;
}
