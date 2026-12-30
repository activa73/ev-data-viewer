export interface TranscriptSegment {
  startSec: number;
  endSec: number | null;
  text: string;
}

function parseTime(value: string): number | null {
  const parts = value.split(':').map(Number);
  if (parts.length < 2 || parts.length > 3 || parts.some((part) => !Number.isFinite(part))) {
    return null;
  }
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0] * 3600 + parts[1] * 60 + parts[2];
}

/**
 * Lit un transcript exporté (`00:06.140 — texte` par ligne).
 * Les lignes sans horodatage sont regroupées dans une séquence à 00:00.000.
 */
export function parseTranscriptText(raw: string): TranscriptSegment[] {
  const segments: TranscriptSegment[] = [];
  const plainLines: string[] = [];
  const flushPlain = () => {
    const text = plainLines.join(' ').replace(/\s+/g, ' ').trim();
    if (text) segments.push({ startSec: 0, endSec: null, text });
    plainLines.length = 0;
  };
  const lines = raw.replace(/^\uFEFF/, '').split(/\r?\n|\r/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const match = /^(\d{1,2}:\d{2}(?::\d{2})?\.\d{1,3})\s*(?:—|–|-|\t)\s*(.*)$/.exec(
      trimmed,
    );
    if (match) {
      flushPlain();
      const startSec = parseTime(match[1]);
      const text = match[2].trim();
      if (startSec != null && text) segments.push({ startSec, endSec: null, text });
    } else {
      plainLines.push(trimmed);
    }
  }
  flushPlain();
  return segments;
}
