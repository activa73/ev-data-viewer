/**
 * Convention de synchronisation :
 *   audioTimeSec = csvRelativeSec + offsetSec
 * où csvRelativeSec = (horodatage_ligne - horodatage_1re_ligne) / 1000.
 * `offsetSec` est donc la position audio (en secondes) de la première ligne CSV.
 */
export function csvRelToAudioSec(csvRelSec: number, offsetSec: number): number {
  return csvRelSec + offsetSec;
}

export function audioSecToCsvRelSec(audioSec: number, offsetSec: number): number {
  return audioSec - offsetSec;
}

/** Offset pour caler la ligne CSV (temps relatif) sur la position audio courante. */
export function offsetForAnchor(audioSec: number, rowCsvRelSec: number): number {
  return audioSec - rowCsvRelSec;
}

/** Offset qui centre l'audio sur la plage CSV (minimise l'écart max). */
export function centeredOffset(csvDurationSec: number, audioDurationSec: number): number {
  return (audioDurationSec - csvDurationSec) / 2;
}

export function roundOffsetSec(offsetSec: number): number {
  return Math.round(offsetSec * 1000) / 1000;
}

export interface StoredOffset {
  offsetSec: number;
  updatedAt: number;
  audioName?: string;
  audioSize?: number;
}

export interface OffsetStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const KEY_PREFIX = 'ev-data-viewer.offset.v1.';

export function offsetStorageKey(csvFileName: string, audioName?: string, audioSize?: number): string {
  const base = csvFileName.replace(/\.csv$/i, '');
  if (audioName) {
    return `${KEY_PREFIX}${base}|${audioName}|${audioSize ?? 0}`;
  }
  return `${KEY_PREFIX}${base}`;
}

export function loadStoredOffset(
  storage: OffsetStorageLike | undefined,
  key: string,
): StoredOffset | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredOffset>;
    if (typeof parsed.offsetSec !== 'number' || !Number.isFinite(parsed.offsetSec)) return null;
    return {
      offsetSec: parsed.offsetSec,
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0,
      audioName: typeof parsed.audioName === 'string' ? parsed.audioName : undefined,
      audioSize: typeof parsed.audioSize === 'number' ? parsed.audioSize : undefined,
    };
  } catch {
    return null;
  }
}

export function saveStoredOffset(
  storage: OffsetStorageLike | undefined,
  key: string,
  data: StoredOffset,
): void {
  if (!storage) return;
  try {
    storage.setItem(key, JSON.stringify(data));
  } catch {
    // Stockage indisponible (navigation privée, quota) : le calage reste en mémoire.
  }
}
