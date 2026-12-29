/** Convertit une valeur brute décimale (uint jusqu'à 64 bits) en hexadécimal lisible. */
export function decimalToHex(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed === '') return '';
  if (/^\d+$/.test(trimmed)) {
    try {
      const hex = BigInt(trimmed).toString(16).toUpperCase();
      return `0x${hex.length % 2 === 1 ? '0' : ''}${hex}`;
    } catch {
      return '';
    }
  }
  if (/^0x[0-9a-f]+$/i.test(trimmed)) {
    const hex = trimmed.slice(2).toUpperCase();
    return `0x${hex.length % 2 === 1 ? '0' : ''}${hex}`;
  }
  return '';
}

/** Offset en secondes vers libellé signé en millisecondes (`+155 ms`). */
export function formatOffsetMs(offsetSec: number): string {
  const ms = Math.round(offsetSec * 1000);
  return `${ms > 0 ? '+' : ''}${ms} ms`;
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} Mo`;
}

export function formatRateHz(intervalMs: number | null): string {
  if (intervalMs == null || intervalMs <= 0) return '—';
  const hz = 1000 / intervalMs;
  const hzText = hz >= 10 ? hz.toFixed(1) : hz.toFixed(2);
  return `${hzText} Hz · ${Math.round(intervalMs)} ms`;
}

export function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return '—';
  if (Number.isInteger(value)) return String(value);
  return value.toLocaleString('fr-FR', { maximumFractionDigits: 3 });
}

/** Convertit une saisie utilisateur (ms, virgule ou point) en secondes. */
export function parseOffsetMsInput(raw: string): number | null {
  const cleaned = raw.trim().replace(',', '.').replace(/\s|ms/gi, '');
  if (cleaned === '' || !/^[+-]?\d*\.?\d+$/.test(cleaned)) return null;
  const ms = Number(cleaned);
  if (!Number.isFinite(ms)) return null;
  return ms / 1000;
}
