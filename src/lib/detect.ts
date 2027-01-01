import type { CsvKind } from './types';

export function detectCsvKind(text: string): CsvKind {
  const firstLine = text.replace(/^\uFEFF/, '').split(/\r?\n|\r/, 1)[0] ?? '';
  const header = firstLine.toLowerCase();
  if (header.includes('evenement') && header.includes('data')) {
    // Format unifié EV Data : série si au moins une ligne `lecture_continue`,
    // sinon journal (connexion / requêtes UDS / erreurs).
    return /(?:^|[\r\n])[^;\r\n]*;lecture_continue;/i.test(text) ? 'series' : 'log';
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

export interface FileLike {
  name: string;
  type: string;
}

export function isCsvCandidate(file: FileLike): boolean {
  return /\.csv$/i.test(file.name) || file.type.includes('csv');
}

export function isJsonCandidate(file: FileLike): boolean {
  return /\.json$/i.test(file.name) || file.type === 'application/json' || file.type.endsWith('+json');
}

export function isCspCandidate(file: FileLike): boolean {
  return /\.csp$/i.test(file.name);
}

export function isPidsCsvCandidate(file: FileLike): boolean {
  return /\.csv$/i.test(file.name) || file.type === 'text/csv';
}

export function isTranscriptCandidate(file: FileLike): boolean {
  return /\.txt$/i.test(file.name) && !/\.csv\.txt$/i.test(file.name);
}

export function isGpxCandidate(file: FileLike): boolean {
  return /\.gpx$/i.test(file.name) || file.type === 'application/gpx+xml';
}
