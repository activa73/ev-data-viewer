import {
  mercatorX,
  mercatorY,
  type GpxPoint,
  type GpxPosition,
  type GpxTrack,
} from '../lib/gpx';
import { hexToRgba } from './palette';

export interface GpsMapCallbacks {
  /** Temps relatif CSV (par rapport au début du CSV) du point GPX cliqué. */
  onSeek?: (gpxRelCsvSec: number) => void;
}

interface GpsMapTheme {
  bg: string;
  grid: string;
  border: string;
  text: string;
  muted: string;
  accent: string;
}

const PADDING = { left: 28, right: 24, top: 44, bottom: 38 };
const HIT_RADIUS = 18;
const MAX_RENDERED_POINTS = 1600;
const SCALE_CANDIDATES = [
  1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000,
  200000, 500000, 1000000,
];

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

function niceStep(target: number): number {
  const steps = [
    10, 5, 2, 1, 0.5, 0.2, 0.1, 0.05, 0.02, 0.01, 0.005, 0.002, 0.001, 0.0005, 0.0002,
    0.0001, 0.00005, 0.00002, 0.00001,
  ];
  if (!Number.isFinite(target) || target <= 0) return 0.001;
  for (const step of steps) {
    if (target >= step) return step;
  }
  return steps[steps.length - 1];
}

function formatCoordinate(value: number, axis: 'lat' | 'lon', step: number): string {
  const decimals =
    step >= 1 ? 0 : step >= 0.1 ? 1 : step >= 0.01 ? 2 : step >= 0.001 ? 3 : step >= 0.0001 ? 4 : 5;
  const suffix =
    axis === 'lat' ? (value >= 0 ? 'N' : 'S') : value >= 0 ? 'E' : 'O';
  return `${Math.abs(value).toFixed(decimals)}°${suffix}`;
}

function formatScaleDistance(meters: number): string {
  if (meters >= 1000) {
    const km = meters / 1000;
    return `${km.toLocaleString('fr-FR', { maximumFractionDigits: 3 })} km`;
  }
  return `${meters.toLocaleString('fr-FR')} m`;
}

interface ScreenPoint {
  index: number;
  x: number;
  y: number;
}

export class GpsMap {
  private readonly wrap: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly callbacks: GpsMapCallbacks;
  private readonly resizeObserver: ResizeObserver | null;
  private readonly onWindowResize: () => void;

  private track: GpxTrack | null = null;
  private seriesStartMs = 0;
  private position: GpxPosition | null = null;
  private screenPoints: ScreenPoint[] = [];
  private width = 0;
  private height = 0;
  private theme: GpsMapTheme = {
    bg: '#101722',
    grid: 'rgba(255,255,255,0.08)',
    border: 'rgba(255,255,255,0.18)',
    text: '#e6edf7',
    muted: '#8a97ab',
    accent: '#4ea1ff',
  };

  constructor(container: HTMLElement, callbacks: GpsMapCallbacks = {}) {
    this.wrap = container;
    this.callbacks = callbacks;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'gps-map-canvas';
    this.wrap.append(this.canvas);
    const context = this.canvas.getContext('2d');
    if (!context) throw new Error('Canvas 2D indisponible.');
    this.ctx = context;
    this.readTheme();
    this.canvas.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      const hit = this.findNearest(event.clientX, event.clientY);
      if (!hit || !this.track) return;
      const point = this.track.points[hit.index];
      if (!point || point.timeMs == null) return;
      this.callbacks.onSeek?.((point.timeMs - this.seriesStartMs) / 1000);
    });
    this.canvas.addEventListener('pointermove', (event) => {
      const hit = this.findNearest(event.clientX, event.clientY);
      this.canvas.classList.toggle('near-track', !!hit);
    });
    this.canvas.addEventListener('pointerleave', () => {
      this.canvas.classList.remove('near-track');
    });
    this.resizeObserver =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => this.resize()) : null;
    this.resizeObserver?.observe(this.wrap);
    this.onWindowResize = () => this.resize();
    window.addEventListener('resize', this.onWindowResize);
    this.resize();
  }

  setTrack(track: GpxTrack | null, seriesStartMs: number): void {
    this.track = track;
    this.seriesStartMs = seriesStartMs;
    this.position = null;
    this.screenPoints = [];
    this.render();
  }

  setPosition(position: GpxPosition | null): void {
    this.position = position;
    this.render();
  }

  refreshTheme(): void {
    this.readTheme();
    this.render();
  }

  resize(): void {
    const rect = this.wrap.getBoundingClientRect();
    this.width = Math.max(1, rect.width);
    this.height = Math.max(1, rect.height);
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.round(this.width * dpr);
    this.canvas.height = Math.round(this.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.render();
  }

  destroy(): void {
    this.resizeObserver?.disconnect();
    window.removeEventListener('resize', this.onWindowResize);
    this.canvas.remove();
    this.screenPoints = [];
    this.track = null;
  }

  private readTheme(): void {
    const styles = getComputedStyle(this.wrap);
    const read = (name: string, fallback: string): string =>
      styles.getPropertyValue(name).trim() || fallback;
    this.theme = {
      bg: read('--bg-panel-2', '#101722'),
      grid: read('--chart-grid', 'rgba(255,255,255,0.08)'),
      border: read('--border-soft', 'rgba(255,255,255,0.18)'),
      text: read('--text', '#e6edf7'),
      muted: read('--muted', '#8a97ab'),
      accent: read('--accent', '#4ea1ff'),
    };
  }

  private findNearest(clientX: number, clientY: number): ScreenPoint | null {
    if (this.screenPoints.length === 0) return null;
    const rect = this.canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    let best: ScreenPoint | null = null;
    let bestDist = HIT_RADIUS;
    for (const point of this.screenPoints) {
      const dist = Math.hypot(point.x - x, point.y - y);
      if (dist <= bestDist) {
        best = point;
        bestDist = dist;
      }
    }
    return best;
  }

  private drawMessage(message: string): void {
    const ctx = this.ctx;
    ctx.fillStyle = this.theme.muted;
    ctx.font = '13px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(message, this.width / 2, this.height / 2);
  }

  private drawFlag(x: number, y: number, kind: 'start' | 'finish'): void {
    const ctx = this.ctx;
    const poleHeight = 17;
    const flagW = 15;
    const flagH = 10;
    ctx.save();
    ctx.strokeStyle = this.theme.muted;
    ctx.lineWidth = 1.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x, y - poleHeight);
    ctx.stroke();
    ctx.fillStyle = this.theme.muted;
    ctx.beginPath();
    ctx.arc(x, y, 2.2, 0, Math.PI * 2);
    ctx.fill();
    const fx = x + 1;
    const fy = y - poleHeight;
    if (kind === 'start') {
      ctx.fillStyle = '#2ea043';
      ctx.fillRect(fx, fy, flagW, flagH);
      ctx.strokeStyle = 'rgba(0,0,0,0.45)';
      ctx.lineWidth = 1;
      ctx.strokeRect(fx + 0.5, fy + 0.5, flagW - 1, flagH - 1);
    } else {
      const columns = 4;
      const rows = 2;
      const cellW = flagW / columns;
      const cellH = flagH / rows;
      for (let row = 0; row < rows; row++) {
        for (let col = 0; col < columns; col++) {
          ctx.fillStyle = (row + col) % 2 === 0 ? '#111827' : '#f8fafc';
          ctx.fillRect(fx + col * cellW, fy + row * cellH, cellW, cellH);
        }
      }
      ctx.strokeStyle = 'rgba(0,0,0,0.55)';
      ctx.lineWidth = 1;
      ctx.strokeRect(fx + 0.5, fy + 0.5, flagW - 1, flagH - 1);
    }
    ctx.restore();
  }

  private render(): void {
    const ctx = this.ctx;
    if (this.width <= 1 || this.height <= 1) return;
    ctx.clearRect(0, 0, this.width, this.height);
    ctx.fillStyle = this.theme.bg;
    ctx.fillRect(0, 0, this.width, this.height);
    ctx.strokeStyle = this.theme.border;
    ctx.lineWidth = 1;
    ctx.strokeRect(0.5, 0.5, this.width - 1, this.height - 1);
    const track = this.track;
    if (!track || track.points.length === 0) {
      this.screenPoints = [];
      this.drawMessage('Aucun tracé GPS');
      return;
    }

    let minLat = Number.POSITIVE_INFINITY;
    let maxLat = Number.NEGATIVE_INFINITY;
    let minLon = Number.POSITIVE_INFINITY;
    let maxLon = Number.NEGATIVE_INFINITY;
    for (const point of track.points) {
      if (point.lat < minLat) minLat = point.lat;
      if (point.lat > maxLat) maxLat = point.lat;
      if (point.lon < minLon) minLon = point.lon;
      if (point.lon > maxLon) maxLon = point.lon;
    }
    let minX = mercatorX(minLon);
    let maxX = mercatorX(maxLon);
    let minY = mercatorY(minLat);
    let maxY = mercatorY(maxLat);
    const minSpan = 20;
    if (maxX - minX < minSpan) {
      const center = (minX + maxX) / 2;
      minX = center - minSpan / 2;
      maxX = center + minSpan / 2;
    }
    if (maxY - minY < minSpan) {
      const center = (minY + maxY) / 2;
      minY = center - minSpan / 2;
      maxY = center + minSpan / 2;
    }
    const plotLeft = PADDING.left;
    const plotRight = this.width - PADDING.right;
    const plotTop = PADDING.top;
    const plotBottom = this.height - PADDING.bottom;
    const plotWidth = plotRight - plotLeft;
    const plotHeight = plotBottom - plotTop;
    if (plotWidth <= 10 || plotHeight <= 10) return;
    const spanX = Math.max(1, maxX - minX);
    const spanY = Math.max(1, maxY - minY);
    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;
    const scale = Math.min((plotWidth * 0.88) / spanX, (plotHeight * 0.88) / spanY);
    const originX = plotLeft + plotWidth / 2;
    const originY = plotTop + plotHeight / 2;
    const project = (lat: number, lon: number): { x: number; y: number } => ({
      x: originX + (mercatorX(lon) - centerX) * scale,
      y: originY - (mercatorY(lat) - centerY) * scale,
    });

    // Quadrillage géographique : pas choisi pour garder des labels lisibles
    // à l'écran, même quand le trajet est étroit dans une seule direction.
    const meanLat = (minLat + maxLat) / 2;
    const metersPerDegreeProjected = mercatorX(1) - mercatorX(0);
    const pxPerDegreeLon = metersPerDegreeProjected * scale;
    const pxPerDegreeLat =
      (metersPerDegreeProjected * scale) / Math.max(0.05, Math.cos(toRadians(meanLat)));
    const latStep = niceStep(48 / pxPerDegreeLat);
    const lonStep = niceStep(110 / pxPerDegreeLon);
    ctx.save();
    ctx.font = '9px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.lineWidth = 1;
    ctx.strokeStyle = this.theme.grid;
    ctx.fillStyle = this.theme.muted;
    ctx.textBaseline = 'middle';
    const firstLon = Math.ceil((minLon - lonStep * 0.5) / lonStep) * lonStep;
    for (let lon = firstLon; lon <= maxLon + lonStep * 0.5; lon += lonStep) {
      const x = project(0, lon).x;
      if (x < plotLeft - 1 || x > plotRight + 1) continue;
      ctx.beginPath();
      ctx.moveTo(x, plotTop);
      ctx.lineTo(x, plotBottom);
      ctx.stroke();
      ctx.textAlign = 'center';
      ctx.fillText(formatCoordinate(lon, 'lon', lonStep), x, this.height - 9);
    }
    const firstLat = Math.ceil((minLat - latStep * 0.5) / latStep) * latStep;
    for (let lat = firstLat; lat <= maxLat + latStep * 0.5; lat += latStep) {
      const y = project(lat, 0).y;
      if (y < plotTop - 1 || y > plotBottom + 1) continue;
      ctx.beginPath();
      ctx.moveTo(plotLeft, y);
      ctx.lineTo(plotRight, y);
      ctx.stroke();
      ctx.textAlign = 'left';
      ctx.fillText(formatCoordinate(lat, 'lat', latStep), 4, y - 1);
    }
    ctx.restore();

    // Tracé du ou des segments, échantillonné si nécessaire.
    const step = Math.max(1, Math.floor(track.points.length / MAX_RENDERED_POINTS));
    const segmentPaths: Array<Array<{ point: GpxPoint; x: number; y: number }>> = [];
    this.screenPoints = [];
    for (const segment of track.segments) {
      const path: Array<{ point: GpxPoint; x: number; y: number }> = [];
      for (let index = segment.start; index <= segment.end; index += step) {
        const point = track.points[index];
        if (!point) continue;
        const screen = project(point.lat, point.lon);
        path.push({ point, x: screen.x, y: screen.y });
        this.screenPoints.push({ index: point.index, x: screen.x, y: screen.y });
      }
      if (segment.end > segment.start && (segment.end - segment.start) % step !== 0) {
        const point = track.points[segment.end];
        if (point) {
          const screen = project(point.lat, point.lon);
          path.push({ point, x: screen.x, y: screen.y });
          this.screenPoints.push({ index: point.index, x: screen.x, y: screen.y });
        }
      }
      segmentPaths.push(path);
    }

    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.strokeStyle = hexToRgba(this.theme.accent, 0.2);
    ctx.lineWidth = 7;
    for (const path of segmentPaths) {
      if (path.length === 0) continue;
      ctx.beginPath();
      path.forEach((entry, index) => {
        if (index === 0) ctx.moveTo(entry.x, entry.y);
        else ctx.lineTo(entry.x, entry.y);
      });
      ctx.stroke();
    }
    ctx.strokeStyle = this.theme.accent;
    ctx.lineWidth = 2.4;
    for (const path of segmentPaths) {
      if (path.length === 0) continue;
      if (path.length === 1) {
        ctx.fillStyle = this.theme.accent;
        ctx.beginPath();
        ctx.arc(path[0].x, path[0].y, 3, 0, Math.PI * 2);
        ctx.fill();
        continue;
      }
      ctx.beginPath();
      path.forEach((entry, index) => {
        if (index === 0) ctx.moveTo(entry.x, entry.y);
        else ctx.lineTo(entry.x, entry.y);
      });
      ctx.stroke();
    }
    ctx.restore();

    // Drapeaux départ (vert) et arrivée (damier).
    const firstPoint = track.points[0];
    const lastPoint = track.points[track.points.length - 1];
    const firstScreen = project(firstPoint.lat, firstPoint.lon);
    this.drawFlag(firstScreen.x, firstScreen.y, 'start');
    const lastScreen = project(lastPoint.lat, lastPoint.lon);
    const sameSpot =
      Math.hypot(firstScreen.x - lastScreen.x, firstScreen.y - lastScreen.y) < 2;
    this.drawFlag(
      sameSpot ? lastScreen.x + 14 : lastScreen.x,
      lastScreen.y,
      'finish',
    );

    // Point mobile synchronisé avec le temps relatif.
    if (this.position) {
      const mobile = project(this.position.lat, this.position.lon);
      ctx.save();
      ctx.fillStyle = hexToRgba(this.theme.accent, 0.22);
      ctx.beginPath();
      ctx.arc(mobile.x, mobile.y, 12, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = this.theme.accent;
      ctx.beginPath();
      ctx.arc(mobile.x, mobile.y, 5.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();
    }

    // Échelle métrique.
    const metersPerPixel = Math.cos(toRadians(meanLat)) / scale;
    let scaleDistance = SCALE_CANDIDATES[SCALE_CANDIDATES.length - 1];
    for (const candidate of SCALE_CANDIDATES) {
      if (candidate / metersPerPixel >= 55) {
        scaleDistance = candidate;
        break;
      }
    }
    const barPx = Math.max(20, Math.min(plotWidth * 0.6, scaleDistance / metersPerPixel));
    const scaleX = plotLeft;
    const scaleY = this.height - 24;
    ctx.save();
    ctx.strokeStyle = this.theme.muted;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(scaleX, scaleY - 4);
    ctx.lineTo(scaleX, scaleY);
    ctx.lineTo(scaleX + barPx, scaleY);
    ctx.lineTo(scaleX + barPx, scaleY - 4);
    ctx.stroke();
    ctx.fillStyle = this.theme.muted;
    ctx.font = '9px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillText(formatScaleDistance(scaleDistance), scaleX + barPx + 6, scaleY + 1);
    ctx.restore();

    // Flèche du nord.
    const northX = this.width - 20;
    const northY = 28;
    ctx.save();
    ctx.strokeStyle = this.theme.muted;
    ctx.fillStyle = this.theme.muted;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(northX, northY);
    ctx.lineTo(northX, northY - 15);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(northX, northY - 20);
    ctx.lineTo(northX - 4, northY - 12);
    ctx.lineTo(northX + 4, northY - 12);
    ctx.closePath();
    ctx.fill();
    ctx.font = 'bold 10px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText('N', northX, northY + 3);
    ctx.restore();
  }
}
