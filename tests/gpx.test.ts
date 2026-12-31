import { describe, expect, it } from 'vitest';
import {
  gpxBoundsForTimeWindow,
  gpxMatchesCsvName,
  gpxPositionAt,
  haversineMeters,
  parseGpx,
} from '../src/lib/gpx';

const SAMPLE_GPX = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="test" xmlns="http://www.topografix.com/GPX/1/1">
  <trk>
    <name>Trajet test</name>
    <trkseg>
      <trkpt lat="48.85000" lon="2.35000">
        <ele>35.0</ele>
        <time>2026-12-30T09:00:00.000Z</time>
      </trkpt>
      <trkpt lat="48.86000" lon="2.36000">
        <ele>40.0</ele>
        <time>2026-12-30T09:00:10.000Z</time>
      </trkpt>
      <trkpt lon="2.37000" lat="48.87000">
        <time>2026-12-30T09:00:30.000Z</time>
      </trkpt>
    </trkseg>
  </trk>
</gpx>`;

describe('parseGpx', () => {
  it('lit les points, altitudes, horodatages et calcule distance et durée', () => {
    const track = parseGpx(SAMPLE_GPX, '20261230-100000_Continue.gpx');
    expect(track.fileName).toBe('20261230-100000_Continue.gpx');
    expect(track.points).toHaveLength(3);
    expect(track.segments).toEqual([{ start: 0, end: 2 }]);
    expect(track.points[0]).toMatchObject({
      lat: 48.85,
      lon: 2.35,
      ele: 35,
      timeMs: Date.UTC(2026, 11, 30, 9, 0, 0),
    });
    expect(track.points[2].ele).toBeNull();
    expect(track.hasTimestamps).toBe(true);
    expect(track.durationSec).toBe(30);
    expect(track.distanceMeters).toBeGreaterThan(2500);
    expect(track.distanceMeters).toBeLessThan(3500);
    expect(track.timedPoints).toHaveLength(3);
  });

  it('gère les balises auto-fermantes et les segments multiples', () => {
    const gpx = `<gpx version="1.1">
      <trk><trkseg>
        <trkpt lat="48.0" lon="2.0"><time>2026-12-30T09:00:00Z</time></trkpt>
        <trkpt lat="48.1" lon="2.1" />
      </trkseg><trkseg>
        <trkpt lat="48.2" lon="2.2"><time>2026-12-30T09:05:00Z</time></trkpt>
      </trkseg></trk>
    </gpx>`;
    const track = parseGpx(gpx);
    expect(track.points).toHaveLength(3);
    expect(track.timedPoints).toHaveLength(2);
    expect(track.segments).toEqual([
      { start: 0, end: 1 },
      { start: 2, end: 2 },
    ]);
    expect(track.points[1].timeMs).toBeNull();
    expect(track.points[2].cumulativeMeters).toBeCloseTo(track.points[1].cumulativeMeters, 6);
  });

  it('retombe sur les waypoints sans trace et rejette un fichier invalide', () => {
    const wpt = '<gpx><wpt lat="48" lon="2"/><wpt lat="48.001" lon="2.001"/></gpx>';
    const track = parseGpx(wpt);
    expect(track.points).toHaveLength(2);
    expect(track.hasTimestamps).toBe(false);
    expect(() => parseGpx('<kml></kml>')).toThrow();
    expect(() => parseGpx('<gpx version="1.1"></gpx>')).toThrow();
  });
});

describe('gpxPositionAt', () => {
  const track = parseGpx(SAMPLE_GPX);

  it('interpole la position entre deux points', () => {
    const position = gpxPositionAt(track, Date.UTC(2026, 11, 30, 9, 0, 5));
    expect(position).not.toBeNull();
    expect(position?.lat).toBeCloseTo(48.855, 6);
    expect(position?.lon).toBeCloseTo(2.355, 6);
    expect(position?.ele).toBeCloseTo(37.5, 6);
    expect(position?.distanceMeters).toBeGreaterThan(0);
  });

  it('retourne null hors de la plage horodatée', () => {
    expect(gpxPositionAt(track, Date.UTC(2026, 11, 30, 8, 59, 59))).toBeNull();
    expect(gpxPositionAt(track, Date.UTC(2026, 11, 30, 9, 0, 31))).toBeNull();
  });

  it('retourne la position exacte aux extrémités', () => {
    const start = gpxPositionAt(track, Date.UTC(2026, 11, 30, 9, 0, 0));
    const end = gpxPositionAt(track, Date.UTC(2026, 11, 30, 9, 0, 30));
    expect(start?.lat).toBe(48.85);
    expect(end?.lat).toBe(48.87);
    expect(end?.distanceMeters).toBeCloseTo(track.distanceMeters, 6);
  });
});

describe('gpxBoundsForTimeWindow', () => {
  const track = parseGpx(
    `<gpx><trk><trkseg>
      <trkpt lat="45.000" lon="6.000"><time>2026-01-01T00:00:00Z</time></trkpt>
      <trkpt lat="45.002" lon="6.002"><time>2026-01-01T00:00:10Z</time></trkpt>
      <trkpt lat="45.004" lon="6.004"><time>2026-01-01T00:00:20Z</time></trkpt>
    </trkseg></trk></gpx>`,
  );
  const start = Date.UTC(2026, 0, 1, 0, 0, 0);

  it('recadre sur les points et bornes interpolées de la fenêtre', () => {
    const bounds = gpxBoundsForTimeWindow(track, start + 5000, start + 15000);
    expect(bounds).not.toBeNull();
    expect(bounds?.minLat).toBeCloseTo(45.001, 6);
    expect(bounds?.maxLat).toBeCloseTo(45.003, 6);
    expect(bounds?.minLon).toBeCloseTo(6.001, 6);
    expect(bounds?.maxLon).toBeCloseTo(6.003, 6);
  });

  it('retourne null hors de la plage horodatée', () => {
    expect(gpxBoundsForTimeWindow(track, start - 10000, start - 5000)).toBeNull();
    expect(gpxBoundsForTimeWindow(track, start + 30000, start + 40000)).toBeNull();
  });
});

describe('haversineMeters et nom de fichier', () => {
  it('mesure une distance cohérente', () => {
    const distance = haversineMeters(48.85, 2.35, 48.86, 2.36);
    expect(distance).toBeGreaterThan(1300);
    expect(distance).toBeLessThan(1500);
    expect(haversineMeters(48.85, 2.35, 48.85, 2.35)).toBe(0);
  });

  it('reconnaît le nom GPX associé au CSV', () => {
    expect(
      gpxMatchesCsvName(
        '20261230-100000_OBDCaptureSeries_Continue.gpx',
        '20261230-100000_OBDCaptureSeries_Continue.csv',
      ),
    ).toBe(true);
    expect(gpxMatchesCsvName('autre.gpx', 'trace.csv')).toBe(false);
  });
});
