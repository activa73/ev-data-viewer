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

export interface CsvFingerprint {
  rows: number;
  startMs: number;
  endMs: number;
}

export interface AudioFingerprint {
  name?: string;
  size?: number;
  durationSec?: number;
}

/** Clé indépendante des noms de fichiers (survit à un renommage ou un ré-export). */
export function offsetFingerprintKey(csv: CsvFingerprint, audioSize?: number): string {
  return `ev-data-viewer.offset.v2.${csv.startMs}-${csv.endMs}-${csv.rows}|${audioSize ?? 0}`;
}

export interface SyncSidecar {
  app: 'ev-data-viewer';
  type: 'sync';
  version: 1;
  offsetSec: number;
  updatedAt: number;
  csv: CsvFingerprint & { name?: string };
  audio: AudioFingerprint;
}

export function syncSidecarFileName(csvFileName: string): string {
  return `${csvFileName.replace(/\.csv$/i, '')}.sync.json`;
}

export function buildSyncSidecar(params: {
  csv: CsvFingerprint & { name?: string };
  audio: AudioFingerprint;
  offsetSec: number;
  updatedAt?: number;
}): SyncSidecar {
  return {
    app: 'ev-data-viewer',
    type: 'sync',
    version: 1,
    offsetSec: roundOffsetSec(params.offsetSec),
    updatedAt: params.updatedAt ?? Date.now(),
    csv: {
      name: params.csv.name,
      rows: params.csv.rows,
      startMs: params.csv.startMs,
      endMs: params.csv.endMs,
    },
    audio: {
      name: params.audio.name,
      size: params.audio.size,
      durationSec: params.audio.durationSec,
    },
  };
}

export function parseSyncSidecar(text: string): SyncSidecar | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const data = raw as Record<string, unknown>;
  if (data.app !== 'ev-data-viewer' || data.type !== 'sync' || data.version !== 1) return null;
  if (typeof data.offsetSec !== 'number' || !Number.isFinite(data.offsetSec)) return null;
  const csv = data.csv;
  const audio = data.audio;
  if (!csv || typeof csv !== 'object' || Array.isArray(csv)) return null;
  if (!audio || typeof audio !== 'object' || Array.isArray(audio)) return null;
  const csvData = csv as Record<string, unknown>;
  const audioData = audio as Record<string, unknown>;
  if (
    typeof csvData.rows !== 'number' ||
    !Number.isFinite(csvData.rows) ||
    csvData.rows < 0 ||
    typeof csvData.startMs !== 'number' ||
    !Number.isFinite(csvData.startMs) ||
    typeof csvData.endMs !== 'number' ||
    !Number.isFinite(csvData.endMs)
  ) {
    return null;
  }
  return {
    app: 'ev-data-viewer',
    type: 'sync',
    version: 1,
    offsetSec: roundOffsetSec(data.offsetSec),
    updatedAt: typeof data.updatedAt === 'number' && Number.isFinite(data.updatedAt) ? data.updatedAt : 0,
    csv: {
      name: typeof csvData.name === 'string' ? csvData.name : undefined,
      rows: csvData.rows,
      startMs: csvData.startMs,
      endMs: csvData.endMs,
    },
    audio: {
      name: typeof audioData.name === 'string' ? audioData.name : undefined,
      size:
        typeof audioData.size === 'number' && Number.isFinite(audioData.size)
          ? audioData.size
          : undefined,
      durationSec:
        typeof audioData.durationSec === 'number' && Number.isFinite(audioData.durationSec)
          ? audioData.durationSec
          : undefined,
    },
  };
}

export function syncMatchesCsv(sidecar: SyncSidecar, csv: CsvFingerprint): boolean {
  return (
    sidecar.csv.rows === csv.rows &&
    sidecar.csv.startMs === csv.startMs &&
    sidecar.csv.endMs === csv.endMs
  );
}

export function syncMatchesAudio(sidecar: SyncSidecar, audio: AudioFingerprint): boolean {
  const ref = sidecar.audio;
  if (ref.size != null && audio.size != null && ref.size === audio.size) return true;
  if (ref.name && ref.name === audio.name) return true;
  return false;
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
