/** Parseur GPX 1.1 minimal (traces, waypoints, routes) et calculs de trajet. */

export interface GpxPoint {
  /** Index du point dans `GpxTrack.points`. */
  index: number;
  lat: number;
  lon: number;
  ele: number | null;
  /** Horodatage absolu (ms epoch), ou null si absent. */
  timeMs: number | null;
  /** Index du segment GPX (`trkseg`) pour ne pas relier les pauses. */
  segment: number;
  /** Distance parcourue depuis le début du trajet (mètres). */
  cumulativeMeters: number;
}

export type GpxTimedPoint = GpxPoint & { timeMs: number };

export interface GpxSegment {
  start: number;
  end: number;
}

export interface GpxTrack {
  fileName: string;
  points: GpxPoint[];
  segments: GpxSegment[];
  /** Points horodatés triés par temps croissant. */
  timedPoints: GpxTimedPoint[];
  hasTimestamps: boolean;
  startTimeMs: number | null;
  endTimeMs: number | null;
  durationSec: number;
  distanceMeters: number;
}

export interface GpxPosition {
  lat: number;
  lon: number;
  ele: number | null;
  timeMs: number;
  distanceMeters: number;
  beforeIndex: number;
  afterIndex: number;
}

interface RawGpxPoint {
  lat: number;
  lon: number;
  ele: number | null;
  timeMs: number | null;
  segment: number;
}

const EARTH_RADIUS_M = 6378137;
const EARTH_MEAN_RADIUS_M = 6371008.8;

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

/** Coordonnée X Web Mercator (mètres). */
export function mercatorX(lon: number): number {
  return EARTH_RADIUS_M * toRadians(lon);
}

/** Coordonnée Y Web Mercator (mètres). */
export function mercatorY(lat: number): number {
  return EARTH_RADIUS_M * Math.log(Math.tan(Math.PI / 4 + toRadians(lat) / 2));
}

/** Distance orthodromique entre deux coordonnées (mètres). */
export function haversineMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const dLat = toRadians(lat2 - lat1);
  const dLon = toRadians(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_MEAN_RADIUS_M * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}

function parseCoordinateAttribute(attributes: string, name: string): number | null {
  const match = new RegExp(`\\b${name}\\s*=\\s*["']([^"']+)["']`, 'i').exec(attributes);
  if (!match) return null;
  const value = Number(match[1].trim());
  return Number.isFinite(value) ? value : null;
}

function parsePointElements(source: string, segment: number, tag: string): RawGpxPoint[] {
  const points: RawGpxPoint[] = [];
  const openRe = new RegExp(`<${tag}\\b([^>]*)>`, 'gi');
  let match: RegExpExecArray | null;
  while ((match = openRe.exec(source)) !== null) {
    const attrs = match[1];
    const selfClosing = /\/\s*$/.test(attrs);
    const attrText = selfClosing ? attrs.replace(/\/\s*$/, '') : attrs;
    let body = '';
    if (!selfClosing) {
      const closeIndex = source.indexOf(`</${tag}>`, openRe.lastIndex);
      if (closeIndex >= 0) {
        body = source.slice(openRe.lastIndex, closeIndex);
        openRe.lastIndex = closeIndex + tag.length + 3;
      }
    }
    const lat = parseCoordinateAttribute(attrText, 'lat');
    const lon = parseCoordinateAttribute(attrText, 'lon');
    if (lat == null || lon == null) continue;
    if (lat < -90 || lat > 90 || lon < -180 || lon > 180) continue;
    const eleMatch = /<ele>\s*([^<]+?)\s*<\/ele>/i.exec(body);
    const eleValue = eleMatch ? Number(eleMatch[1]) : Number.NaN;
    const timeMatch = /<time>\s*([^<]+?)\s*<\/time>/i.exec(body);
    let timeMs: number | null = null;
    if (timeMatch) {
      const parsed = Date.parse(timeMatch[1].trim());
      if (Number.isFinite(parsed)) timeMs = parsed;
    }
    points.push({
      lat,
      lon,
      ele: Number.isFinite(eleValue) ? eleValue : null,
      timeMs,
      segment,
    });
  }
  return points;
}

/**
 * Lit un GPX 1.1 standard (`trk/trkseg/trkpt`, sinon `rtept` ou `wpt`).
 * Les points sans horodatage sont conservés pour le tracé mais ignorés par la
 * synchronisation temporelle.
 */
export function parseGpx(content: string, fileName = 'track.gpx'): GpxTrack {
  const text = (content ?? '').replace(/^\uFEFF/, '');
  if (!/<gpx\b/i.test(text)) {
    throw new Error('Fichier GPX invalide : balise <gpx> absente.');
  }
  const raw: RawGpxPoint[] = [];
  const segmentRe = /<trkseg\b[^>]*>([\s\S]*?)<\/trkseg>/gi;
  let segmentIndex = 0;
  let hasSegmentPoints = false;
  let segmentMatch: RegExpExecArray | null;
  while ((segmentMatch = segmentRe.exec(text)) !== null) {
    const points = parsePointElements(segmentMatch[1], segmentIndex, 'trkpt');
    if (points.length > 0) hasSegmentPoints = true;
    raw.push(...points);
    segmentIndex++;
  }
  if (!hasSegmentPoints) {
    // GPX sans <trkseg> : trace globale, puis route, puis waypoints.
    const trk = parsePointElements(text, 0, 'trkpt');
    if (trk.length > 0) raw.push(...trk);
    else {
      const rte = parsePointElements(text, 0, 'rtept');
      if (rte.length > 0) raw.push(...rte);
      else raw.push(...parsePointElements(text, 0, 'wpt'));
    }
  }
  if (raw.length === 0) {
    throw new Error('Aucun point GPS exploitable dans le fichier GPX.');
  }
  return buildGpxTrack(fileName, raw);
}

function buildGpxTrack(fileName: string, raw: RawGpxPoint[]): GpxTrack {
  const points: GpxPoint[] = [];
  const segments: GpxSegment[] = [];
  let currentSegment = -1;
  let segmentStart = 0;
  let cumulative = 0;
  let previous: RawGpxPoint | null = null;
  for (const rawPoint of raw) {
    if (rawPoint.segment !== currentSegment) {
      if (currentSegment >= 0 && points.length > segmentStart) {
        segments.push({ start: segmentStart, end: points.length - 1 });
      }
      currentSegment = rawPoint.segment;
      segmentStart = points.length;
      previous = null;
    }
    if (previous) {
      cumulative += haversineMeters(previous.lat, previous.lon, rawPoint.lat, rawPoint.lon);
    }
    points.push({
      index: points.length,
      lat: rawPoint.lat,
      lon: rawPoint.lon,
      ele: rawPoint.ele,
      timeMs: rawPoint.timeMs,
      segment: rawPoint.segment,
      cumulativeMeters: cumulative,
    });
    previous = rawPoint;
  }
  if (currentSegment >= 0 && points.length > segmentStart) {
    segments.push({ start: segmentStart, end: points.length - 1 });
  }
  const timedPoints = points
    .filter((point): point is GpxTimedPoint => point.timeMs != null)
    .sort((a, b) => a.timeMs - b.timeMs);
  const hasTimestamps = timedPoints.length > 0;
  const startTimeMs = hasTimestamps ? timedPoints[0].timeMs : null;
  const endTimeMs = hasTimestamps ? timedPoints[timedPoints.length - 1].timeMs : null;
  const durationSec =
    startTimeMs != null && endTimeMs != null ? Math.max(0, (endTimeMs - startTimeMs) / 1000) : 0;
  return {
    fileName,
    points,
    segments,
    timedPoints,
    hasTimestamps,
    startTimeMs,
    endTimeMs,
    durationSec,
    distanceMeters: cumulative,
  };
}

/**
 * Position interpolée sur le trajet à un instant absolu (ms epoch).
 * Retourne null si l'instant est hors de la plage horodatée du GPX.
 */
export function gpxPositionAt(track: GpxTrack, targetMs: number): GpxPosition | null {
  const timed = track.timedPoints;
  if (timed.length === 0) return null;
  const first = timed[0];
  const last = timed[timed.length - 1];
  if (targetMs < first.timeMs || targetMs > last.timeMs) return null;
  let low = 0;
  let high = timed.length - 1;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (timed[mid].timeMs < targetMs) low = mid + 1;
    else high = mid;
  }
  const after = timed[low];
  const before = after.timeMs === targetMs ? after : timed[Math.max(0, low - 1)];
  if (before.timeMs === after.timeMs) {
    return {
      lat: before.lat,
      lon: before.lon,
      ele: before.ele,
      timeMs: targetMs,
      distanceMeters: before.cumulativeMeters,
      beforeIndex: before.index,
      afterIndex: after.index,
    };
  }
  const ratio = (targetMs - before.timeMs) / (after.timeMs - before.timeMs);
  const ele =
    before.ele != null && after.ele != null
      ? before.ele + (after.ele - before.ele) * ratio
      : (before.ele ?? after.ele);
  return {
    lat: before.lat + (after.lat - before.lat) * ratio,
    lon: before.lon + (after.lon - before.lon) * ratio,
    ele,
    timeMs: targetMs,
    distanceMeters:
      before.cumulativeMeters +
      (after.cumulativeMeters - before.cumulativeMeters) * ratio,
    beforeIndex: before.index,
    afterIndex: after.index,
  };
}

export interface GpxBounds {
  minLat: number;
  maxLat: number;
  minLon: number;
  maxLon: number;
  pointCount: number;
}

/**
 * Emprise géographique de la trace sur une fenêtre temporelle (ms epoch).
 * Inclut les positions interpolées aux bornes. Retourne null si la fenêtre
 * ne recoupe pas la plage horodatée du GPX.
 */
export function gpxBoundsForTimeWindow(
  track: GpxTrack,
  startMs: number,
  endMs: number,
): GpxBounds | null {
  if (!track.hasTimestamps || endMs < startMs) return null;
  let minLat = Number.POSITIVE_INFINITY;
  let maxLat = Number.NEGATIVE_INFINITY;
  let minLon = Number.POSITIVE_INFINITY;
  let maxLon = Number.NEGATIVE_INFINITY;
  let pointCount = 0;
  const add = (lat: number, lon: number): void => {
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
    if (lon < minLon) minLon = lon;
    if (lon > maxLon) maxLon = lon;
    pointCount++;
  };
  const start = gpxPositionAt(track, startMs);
  if (start) add(start.lat, start.lon);
  const end = gpxPositionAt(track, endMs);
  if (end) add(end.lat, end.lon);
  for (const point of track.timedPoints) {
    if (point.timeMs < startMs) continue;
    if (point.timeMs > endMs) break;
    add(point.lat, point.lon);
  }
  if (pointCount === 0) return null;
  return { minLat, maxLat, minLon, maxLon, pointCount };
}

/** Vérifie que le GPX porte le même nom de base que le CSV. */
export function gpxMatchesCsvName(gpxFileName: string, csvFileName: string): boolean {
  const gpxBase = gpxFileName.replace(/\.gpx$/i, '').toLowerCase();
  const csvBase = csvFileName.replace(/\.csv$/i, '').toLowerCase();
  return gpxBase === csvBase;
}
