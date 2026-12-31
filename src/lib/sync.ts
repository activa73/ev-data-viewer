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

export interface GpsFingerprint {
  name?: string;
  size?: number;
}

export interface SyncSidecar {
  app: 'ev-data-viewer';
  type: 'sync';
  version: 1;
  /** Offset audio en secondes (0 si aucun audio dans le fichier). */
  offsetSec: number;
  updatedAt: number;
  csv: CsvFingerprint & { name?: string };
  audio: AudioFingerprint;
  gps?: {
    name?: string;
    size?: number;
    offsetSec: number;
  };
}

export function syncSidecarFileName(csvFileName: string): string {
  return `${csvFileName.replace(/\.csv$/i, '')}.sync.json`;
}

export function buildSyncSidecar(params: {
  csv: CsvFingerprint & { name?: string };
  audio?: AudioFingerprint | null;
  offsetSec?: number;
  gps?: { name?: string; size?: number; offsetSec: number } | null;
  updatedAt?: number;
}): SyncSidecar {
  const audio: AudioFingerprint = {};
  if (params.audio?.name !== undefined) audio.name = params.audio.name;
  if (params.audio?.size !== undefined) audio.size = params.audio.size;
  if (params.audio?.durationSec !== undefined) audio.durationSec = params.audio.durationSec;
  const sidecar: SyncSidecar = {
    app: 'ev-data-viewer',
    type: 'sync',
    version: 1,
    offsetSec: roundOffsetSec(params.offsetSec ?? 0),
    updatedAt: params.updatedAt ?? Date.now(),
    csv: {
      name: params.csv.name,
      rows: params.csv.rows,
      startMs: params.csv.startMs,
      endMs: params.csv.endMs,
    },
    audio,
  };
  if (params.gps) {
    const gps: NonNullable<SyncSidecar['gps']> = {
      offsetSec: roundOffsetSec(params.gps.offsetSec),
    };
    if (params.gps.name !== undefined) gps.name = params.gps.name;
    if (params.gps.size !== undefined) gps.size = params.gps.size;
    sidecar.gps = gps;
  }
  return sidecar;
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
  const audioParsed: AudioFingerprint = {};
  if (typeof audioData.name === 'string') audioParsed.name = audioData.name;
  if (typeof audioData.size === 'number' && Number.isFinite(audioData.size)) {
    audioParsed.size = audioData.size;
  }
  if (typeof audioData.durationSec === 'number' && Number.isFinite(audioData.durationSec)) {
    audioParsed.durationSec = audioData.durationSec;
  }
  const sidecar: SyncSidecar = {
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
    audio: audioParsed,
  };
  if (data.gps !== undefined) {
    if (!data.gps || typeof data.gps !== 'object' || Array.isArray(data.gps)) return null;
    const gpsData = data.gps as Record<string, unknown>;
    if (typeof gpsData.offsetSec !== 'number' || !Number.isFinite(gpsData.offsetSec)) {
      return null;
    }
    const gps: NonNullable<SyncSidecar['gps']> = {
      offsetSec: roundOffsetSec(gpsData.offsetSec),
    };
    if (typeof gpsData.name === 'string') gps.name = gpsData.name;
    if (typeof gpsData.size === 'number' && Number.isFinite(gpsData.size)) {
      gps.size = gpsData.size;
    }
    sidecar.gps = gps;
  }
  return sidecar;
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

export function syncMatchesGps(sidecar: SyncSidecar, gps: GpsFingerprint): boolean {
  const ref = sidecar.gps;
  if (!ref) return false;
  if (ref.size != null && gps.size != null && ref.size === gps.size) return true;
  if (ref.name && ref.name === gps.name) return true;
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
