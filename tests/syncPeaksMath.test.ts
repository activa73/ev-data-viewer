import { describe, expect, it } from 'vitest';
import {
  audioSecToCsvRelSec,
  buildSyncSidecar,
  centeredOffset,
  csvRelToAudioSec,
  loadStoredOffset,
  offsetFingerprintKey,
  offsetForAnchor,
  offsetStorageKey,
  parseSyncSidecar,
  roundOffsetSec,
  saveStoredOffset,
  syncMatchesAudio,
  syncMatchesCsv,
  syncMatchesGps,
  syncSidecarFileName,
  type OffsetStorageLike,
} from '../src/lib/sync';
import { computePeaks, targetPeakCount } from '../src/lib/peaks';
import {
  clampViewport,
  lastIndexAtOrBefore,
  nearestIndexByTime,
  niceStep,
  niceTicks,
  panViewport,
  zoomViewport,
} from '../src/lib/chartMath';

class MemoryStorage implements OffsetStorageLike {
  private readonly map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
}

describe('synchronisation audio / CSV', () => {
  it('convertit entre temps CSV relatif et temps audio', () => {
    expect(csvRelToAudioSec(10, 0.155)).toBeCloseTo(10.155, 9);
    expect(audioSecToCsvRelSec(10.155, 0.155)).toBeCloseTo(10, 9);
    expect(audioSecToCsvRelSec(csvRelToAudioSec(3.2, -0.4), -0.4)).toBeCloseTo(3.2, 9);
  });

  it('cale une ligne sur la position audio courante', () => {
    expect(offsetForAnchor(5.5, 5.0)).toBeCloseTo(0.5, 9);
    expect(offsetForAnchor(0.2, 1.0)).toBeCloseTo(-0.8, 9);
  });

  it('centre l’audio sur la plage CSV (exemple réel)', () => {
    const offset = centeredOffset(21.585, 21.896);
    expect(offset).toBeCloseTo(0.1555, 9);
    // L'audio couvre alors [-0.1555 s, +21.7405 s] autour de la plage CSV [0, 21.585 s].
    expect(Math.abs(csvRelToAudioSec(-offset, offset))).toBeLessThan(1e-9);
  });

  it('arrondit les offsets au millième de seconde', () => {
    expect(roundOffsetSec(0.15555)).toBe(0.156);
    expect(roundOffsetSec(-0.15555)).toBe(-0.156);
  });

  it('mémorise et restaure un offset par paire de fichiers', () => {
    const storage = new MemoryStorage();
    const key = offsetStorageKey('20261229-175116_OBDCaptureSeries.csv', 'audio.m4a', 358058);
    expect(key).toContain('20261229-175116_OBDCaptureSeries|audio.m4a|358058');
    expect(loadStoredOffset(storage, key)).toBeNull();
    saveStoredOffset(storage, key, {
      offsetSec: 0.155,
      updatedAt: 123,
      audioName: 'audio.m4a',
      audioSize: 358058,
    });
    const restored = loadStoredOffset(storage, key);
    expect(restored?.offsetSec).toBe(0.155);
    expect(restored?.audioName).toBe('audio.m4a');
    expect(restored?.updatedAt).toBe(123);
    expect(offsetStorageKey('x.csv')).toBe('ev-data-viewer.offset.v1.x');
  });

  it('ignore un stockage corrompu ou absent', () => {
    const storage = new MemoryStorage();
    storage.setItem('bad', '{oops');
    expect(loadStoredOffset(storage, 'bad')).toBeNull();
    expect(loadStoredOffset(storage, 'missing')).toBeNull();
    expect(loadStoredOffset(undefined, 'x')).toBeNull();
  });
});

describe('fichier de synchro portable (.sync.json)', () => {
  const csv = { name: '20261229-175116_OBDCaptureSeries.csv', rows: 103, startMs: 1_000_000, endMs: 1_021_585 };
  const audio = { name: '20261229-175116_OBDCaptureSeries.m4a', size: 358_058, durationSec: 21.896 };

  it('construit et relit un fichier de synchro', () => {
    const sidecar = buildSyncSidecar({ csv, audio, offsetSec: 0.1555, updatedAt: 42 });
    expect(sidecar.offsetSec).toBe(0.156);
    expect(sidecar.updatedAt).toBe(42);
    expect(JSON.parse(JSON.stringify(sidecar))).toEqual(sidecar);
    const parsed = parseSyncSidecar(JSON.stringify(sidecar));
    expect(parsed).toEqual(sidecar);
    expect(syncSidecarFileName(csv.name)).toBe('20261229-175116_OBDCaptureSeries.sync.json');
  });

  it('accepte un BOM et rejette les fichiers invalides', () => {
    const sidecar = buildSyncSidecar({ csv, audio, offsetSec: -0.25, updatedAt: 1 });
    expect(parseSyncSidecar('\uFEFF' + JSON.stringify(sidecar))?.offsetSec).toBe(-0.25);
    expect(parseSyncSidecar('{oops')).toBeNull();
    expect(parseSyncSidecar('[]')).toBeNull();
    expect(parseSyncSidecar(JSON.stringify({ ...sidecar, app: 'autre' }))).toBeNull();
    expect(parseSyncSidecar(JSON.stringify({ ...sidecar, version: 2 }))).toBeNull();
    expect(parseSyncSidecar(JSON.stringify({ ...sidecar, offsetSec: 'x' }))).toBeNull();
    expect(parseSyncSidecar(JSON.stringify({ ...sidecar, csv: {} }))).toBeNull();
    expect(parseSyncSidecar(JSON.stringify({ ...sidecar, audio: null }))).toBeNull();
  });

  it('vérifie la correspondance CSV par empreinte et audio par taille/nom', () => {
    const sidecar = buildSyncSidecar({ csv, audio, offsetSec: 0.2 });
    const fp = { rows: csv.rows, startMs: csv.startMs, endMs: csv.endMs };
    expect(syncMatchesCsv(sidecar, fp)).toBe(true);
    expect(syncMatchesCsv(sidecar, { ...fp, rows: 102 })).toBe(false);
    expect(syncMatchesCsv(sidecar, { ...fp, startMs: 1 })).toBe(false);
    expect(syncMatchesCsv(sidecar, { ...fp, endMs: 2 })).toBe(false);
    expect(syncMatchesAudio(sidecar, { name: 'renomme.m4a', size: audio.size })).toBe(true);
    expect(syncMatchesAudio(sidecar, { name: audio.name, size: 1 })).toBe(true);
    expect(syncMatchesAudio(sidecar, { name: 'autre.m4a', size: 1 })).toBe(false);
    expect(syncMatchesAudio(sidecar, { name: 'autre', size: undefined })).toBe(false);
  });

  it('enregistre et restaure aussi l’offset GPS dans le fichier de synchro', () => {
    const gps = { name: '20261229-175116_OBDCaptureSeries.gpx', size: 1840 };
    const sidecar = buildSyncSidecar({
      csv,
      audio,
      offsetSec: 0.155,
      gps: { ...gps, offsetSec: 0.25 },
      updatedAt: 99,
    });
    expect(sidecar.gps).toEqual({ ...gps, offsetSec: 0.25 });
    const parsed = parseSyncSidecar(JSON.stringify(sidecar));
    expect(parsed).toEqual(sidecar);
    expect(parsed?.gps?.offsetSec).toBe(0.25);
    const fp = { rows: csv.rows, startMs: csv.startMs, endMs: csv.endMs };
    expect(syncMatchesCsv(parsed!, fp)).toBe(true);
    expect(syncMatchesGps(parsed!, { name: 'renomme.gpx', size: gps.size })).toBe(true);
    expect(syncMatchesGps(parsed!, { name: gps.name, size: 1 })).toBe(true);
    expect(syncMatchesGps(parsed!, { name: 'autre.gpx', size: 1 })).toBe(false);
    expect(syncMatchesGps(parsed!, { name: 'autre', size: undefined })).toBe(false);

    const gpsOnly = buildSyncSidecar({ csv, gps: { ...gps, offsetSec: -0.5 }, updatedAt: 5 });
    expect(gpsOnly.audio).toEqual({});
    expect(gpsOnly.offsetSec).toBe(0);
    expect(gpsOnly.gps?.offsetSec).toBe(-0.5);
    expect(parseSyncSidecar(JSON.stringify(gpsOnly))).toEqual(gpsOnly);

    expect(parseSyncSidecar(JSON.stringify({ ...sidecar, gps: null }))).toBeNull();
    expect(
      parseSyncSidecar(JSON.stringify({ ...sidecar, gps: { offsetSec: 'x' } })),
    ).toBeNull();
  });

  it('génère une clé localStorage par empreinte indépendante des noms', () => {
    const key = offsetFingerprintKey({ rows: 103, startMs: 1_000_000, endMs: 1_021_585 }, 358_058);
    expect(key).toBe('ev-data-viewer.offset.v2.1000000-1021585-103|358058');
    expect(offsetFingerprintKey({ rows: 103, startMs: 1_000_000, endMs: 1_021_585 }, 358_058)).toBe(key);
    expect(offsetFingerprintKey({ rows: 103, startMs: 1_000_000, endMs: 1_021_586 }, 358_058)).not.toBe(key);
  });
});

describe('calcul de l’onde sonore', () => {
  it('calcule les enveloppes min/max par paquet', () => {
    const samples = new Float32Array([-1, 0.5, 0.2, -0.3, 1, -1]);
    const peaks = computePeaks(samples, 3);
    const expected = [-1, 0.5, -0.3, 0.2, -1, 1];
    expect(peaks.length).toBe(expected.length);
    expected.forEach((value, index) => expect(peaks[index]).toBeCloseTo(value, 6));
  });

  it('gère les cas limites', () => {
    expect(computePeaks(new Float32Array(0), 10).length).toBe(0);
    expect(computePeaks(new Float32Array([0.5, -0.5]), 0).length).toBe(0);
    const peaks = computePeaks(new Float32Array([0.25, -0.75]), 10);
    expect([...peaks]).toEqual([0.25, 0.25, -0.75, -0.75]);
    expect(targetPeakCount(0)).toBe(1000);
    expect(targetPeakCount(10)).toBe(2000);
    expect(targetPeakCount(100_000)).toBe(200_000);
  });
});

describe('mathématiques du graphique', () => {
  it('produit des graduations lisibles', () => {
    expect(niceStep(2.5)).toBe(2.5);
    expect(niceTicks(0, 10, 5)).toEqual([0, 2.5, 5, 7.5, 10]);
    expect(niceTicks(-1, 1, 5)).toEqual([-1, -0.5, 0, 0.5, 1]);
    expect(niceTicks(5, 5, 5)).toEqual([5]);
    expect(niceTicks(Number.NaN, 1)).toEqual([]);
  });

  it('borne et zoome la fenêtre visible', () => {
    expect(clampViewport({ start: -5, end: 5 }, 0, 10)).toEqual({ start: 0, end: 10 });
    expect(clampViewport({ start: 8, end: 12 }, 0, 10)).toEqual({ start: 6, end: 10 });
    const zoomed = zoomViewport({ start: 0, end: 10 }, 0.5, 5, 0, 10);
    expect(zoomed.start).toBeCloseTo(2.5, 9);
    expect(zoomed.end).toBeCloseTo(7.5, 9);
    expect(panViewport({ start: 2, end: 6 }, -10, 0, 10)).toEqual({ start: 0, end: 4 });
  });

  it('retrouve les index temporels par dichotomie', () => {
    const times = [0, 10, 20];
    expect(lastIndexAtOrBefore(times, -1)).toBe(-1);
    expect(lastIndexAtOrBefore(times, 0)).toBe(0);
    expect(lastIndexAtOrBefore(times, 15)).toBe(1);
    expect(lastIndexAtOrBefore(times, 20)).toBe(2);
    expect(lastIndexAtOrBefore(times, 999)).toBe(2);
    expect(nearestIndexByTime(times, 4)).toBe(0);
    expect(nearestIndexByTime(times, 6)).toBe(1);
    expect(nearestIndexByTime(times, 16)).toBe(2);
    expect(nearestIndexByTime([], 5)).toBe(-1);
  });
});
