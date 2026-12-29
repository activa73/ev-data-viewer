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
