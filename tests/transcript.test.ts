import { describe, expect, it } from 'vitest';
import { parseTranscriptText } from '../src/lib/transcript';

describe('parseTranscriptText', () => {
  it('parse les séquences horodatées exportées', () => {
    const segments = parseTranscriptText(
      '\uFEFF00:06.140 — Bonjour test\r\n00:11.100 — Deuxième séquence\r\n',
    );
    expect(segments).toEqual([
      { startSec: 6.14, endSec: null, text: 'Bonjour test' },
      { startSec: 11.1, endSec: null, text: 'Deuxième séquence' },
    ]);
  });

  it('regroupe un transcript sans horodatage dans une séquence à zéro', () => {
    const segments = parseTranscriptText('Ligne une\nLigne deux\n');
    expect(segments).toEqual([{ startSec: 0, endSec: null, text: 'Ligne une Ligne deux' }]);
  });

  it('retourne un tableau vide pour un contenu vide', () => {
    expect(parseTranscriptText('  \n\r\n')).toEqual([]);
  });
});
