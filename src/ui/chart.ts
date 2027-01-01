import {
  PLOT_PADDING,
  clamp,
  formatRawTick,
  niceTicks,
  panViewport,
  zoomViewport,
  type Viewport,
} from '../lib/chartMath';
import { decimalToHex } from '../lib/format';
import { formatAxisTime, formatClock, formatTimestampLocal } from '../lib/time';
import type { ParameterSeries, SeriesData, SeriesPoint } from '../lib/types';
import { escapeHtml } from './dom';
import { hexToRgba, parameterColor } from './palette';

export interface ChartCallbacks {
  onSeek?: (csvRelSec: number) => void;
  onViewportChange?: (viewport: Viewport) => void;
  onResetViewport?: () => void;
  /** Déplacement d'un des deux curseurs fixes A/B. */
  onCursorChange?: (cursor: 'A' | 'B', relSec: number) => void;
  /** Clic droit sur le tracé d'une courbe (désélection). */
  onCurveRightClick?: (key: string, kind: 'raw' | 'calc') => void;
}

interface ChartTheme {
  grid: string;
  axis: string;
  text: string;
  muted: string;
  accent: string;
  dot: string;
}

interface DragState {
  pointerId: number;
  startX: number;
  startViewport: Viewport;
  moved: boolean;
  mode: 'pan' | 'seek' | 'cursorA' | 'cursorB' | 'cursorH1' | 'cursorH2';
}

function lowerBound(points: SeriesPoint[], targetMs: number): number {
  let low = 0;
  let high = points.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (points[mid].timestampMs < targetMs) low = mid + 1;
    else high = mid;
  }
  return low;
}

function upperBound(points: SeriesPoint[], targetMs: number): number {
  let low = 0;
  let high = points.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (points[mid].timestampMs <= targetMs) low = mid + 1;
    else high = mid;
  }
  return low;
}

function distancePointToSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSq = dx * dx + dy * dy;
  if (lengthSq === 0) return Math.hypot(px - ax, py - ay);
  const t = clamp(((px - ax) * dx + (py - ay) * dy) / lengthSq, 0, 1);
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function nearestPointIndex(points: SeriesPoint[], targetMs: number): number {
  const length = points.length;
  if (length === 0) return -1;
  let low = 0;
  let high = length - 1;
  let before = -1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (points[mid].timestampMs <= targetMs) {
      before = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  if (before < 0) return 0;
  if (before >= length - 1) return length - 1;
  const after = before + 1;
  return targetMs - points[before].timestampMs <= points[after].timestampMs - targetMs
    ? before
    : after;
}

interface DisplayCurve {
  parameter: ParameterSeries;
  kind: 'raw' | 'calc';
  colorIndex: number;
}

export class TimeSeriesChart {
  private readonly wrap: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly cursorTooltip: HTMLDivElement;
  private readonly callbacks: ChartCallbacks;
  private readonly resizeObserver: ResizeObserver | null;
  private readonly onWindowResize: () => void;

  private series: SeriesData | null = null;
  private colorIndex = new Map<string, number>();
  private computedByKey = new Map<string, ParameterSeries>();
  private rawKeys = new Set<string>();
  private calcKeys = new Set<string>();
  private parameterFilter: Set<string> | null = null;
  private rowFilterActive = false;
  private domain: Viewport = { start: 0, end: 1 };
  private viewportState: Viewport = { start: 0, end: 1 };
  private playhead: number | null = null;
  private cursorARel: number | null = null;
  private cursorBRel: number | null = null;
  private cursorH1Value: number | null = null;
  private cursorH2Value: number | null = null;
  private cursorH1Visible = true;
  private cursorH2Visible = true;
  private lastYRange: { lo: number; hi: number } | null = null;
  private drag: DragState | null = null;
  private width = 0;
  private height = 0;
  private theme: ChartTheme = {
    grid: 'rgba(255,255,255,0.08)',
    axis: 'rgba(255,255,255,0.2)',
    text: '#e6edf7',
    muted: '#8a97ab',
    accent: '#4ea1ff',
    dot: '#4ea1ff',
  };

  constructor(container: HTMLElement, callbacks: ChartCallbacks = {}) {
    this.wrap = container;
    this.callbacks = callbacks;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'chart-canvas';
    this.cursorTooltip = document.createElement('div');
    this.cursorTooltip.className = 'chart-tooltip chart-cursor-tooltip hidden';
    this.wrap.append(this.canvas, this.cursorTooltip);
    const context = this.canvas.getContext('2d');
    if (!context) throw new Error('Canvas 2D indisponible.');
    this.ctx = context;
    this.readTheme();
    this.bindEvents();
    this.resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => this.resize())
        : null;
    this.resizeObserver?.observe(this.wrap);
    this.onWindowResize = () => this.resize();
    window.addEventListener('resize', this.onWindowResize);
    this.resize();
  }

  private isNearPlayhead(clientX: number): boolean {
    if (this.playhead == null) return false;
    const rect = this.canvas.getBoundingClientRect();
    const left = PLOT_PADDING.left;
    const plotWidth = rect.width - left - PLOT_PADDING.right;
    if (plotWidth <= 0) return false;
    const span = this.viewportState.end - this.viewportState.start;
    if (span <= 0) return false;
    const x = rect.left + left + ((this.playhead - this.viewportState.start) / span) * plotWidth;
    return Math.abs(clientX - x) <= 9;
  }

  private isNearCursor(clientX: number, rel: number | null): boolean {
    if (rel == null) return false;
    const rect = this.canvas.getBoundingClientRect();
    const left = PLOT_PADDING.left;
    const plotWidth = rect.width - left - PLOT_PADDING.right;
    if (plotWidth <= 0) return false;
    const span = this.viewportState.end - this.viewportState.start;
    if (span <= 0) return false;
    const x = rect.left + left + ((rel - this.viewportState.start) / span) * plotWidth;
    return Math.abs(clientX - x) <= 8;
  }

  setCursors(cursorA: number | null, cursorB: number | null): void {
    if (this.cursorARel === cursorA && this.cursorBRel === cursorB) return;
    this.cursorARel = cursorA;
    this.cursorBRel = cursorB;
    this.render();
  }

  /** Affiche ou masque les curseurs horizontaux H1/H2 propres à ce graphique. */
  setHorizontalCursorsVisible(h1: boolean, h2: boolean): void {
    if (this.cursorH1Visible === h1 && this.cursorH2Visible === h2) return;
    this.cursorH1Visible = h1;
    this.cursorH2Visible = h2;
    this.render();
  }

  private isNearHorizontalCursor(clientY: number, value: number | null): boolean {
    if (value == null || !this.lastYRange) return false;
    const rect = this.canvas.getBoundingClientRect();
    const { top, bottom } = PLOT_PADDING;
    const plotHeight = rect.height - top - bottom;
    if (plotHeight <= 0) return false;
    const { lo, hi } = this.lastYRange;
    if (hi === lo) return false;
    const y = rect.top + top + plotHeight - ((value - lo) / (hi - lo)) * plotHeight;
    return Math.abs(clientY - y) <= 8;
  }

  private valueFromClientY(clientY: number): number | null {
    if (!this.lastYRange) return null;
    const rect = this.canvas.getBoundingClientRect();
    const { top, bottom } = PLOT_PADDING;
    const plotHeight = rect.height - top - bottom;
    if (plotHeight <= 0) return null;
    const { lo, hi } = this.lastYRange;
    const ratio = clamp((rect.top + top + plotHeight - clientY) / plotHeight, 0, 1);
    return lo + ratio * (hi - lo);
  }

  private bindEvents(): void {
    this.canvas.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || !this.series) return;
      const nearA = this.isNearCursor(event.clientX, this.cursorARel);
      const nearB = !nearA && this.isNearCursor(event.clientX, this.cursorBRel);
      const nearH1 =
        !nearA &&
        !nearB &&
        this.cursorH1Visible &&
        this.isNearHorizontalCursor(event.clientY, this.cursorH1Value);
      const nearH2 =
        !nearA &&
        !nearB &&
        !nearH1 &&
        this.cursorH2Visible &&
        this.isNearHorizontalCursor(event.clientY, this.cursorH2Value);
      const seekMode =
        !nearA && !nearB && !nearH1 && !nearH2 && this.isNearPlayhead(event.clientX);
      this.canvas.setPointerCapture(event.pointerId);
      this.drag = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startViewport: { ...this.viewportState },
        moved: false,
        mode: nearA
          ? 'cursorA'
          : nearB
            ? 'cursorB'
            : nearH1
              ? 'cursorH1'
              : nearH2
                ? 'cursorH2'
                : seekMode
                  ? 'seek'
                  : 'pan',
      };
      this.hideCursorTooltip();
      if (seekMode) {
        this.canvas.classList.add('seeking');
        const rel = this.relFromClientX(event.clientX);
        if (rel != null) this.callbacks.onSeek?.(rel);
      }
    });
    this.canvas.addEventListener('pointermove', (event) => {
      if (this.drag) {
        if (this.drag.mode === 'cursorA' || this.drag.mode === 'cursorB') {
          this.drag.moved = true;
          const rel = this.relFromClientX(event.clientX);
          if (rel != null) {
            const cursor = this.drag.mode === 'cursorA' ? 'A' : 'B';
            this.callbacks.onCursorChange?.(cursor, rel);
            this.showCursorTooltip(cursor, rel);
          }
          return;
        }
        if (this.drag.mode === 'cursorH1' || this.drag.mode === 'cursorH2') {
          this.drag.moved = true;
          const value = this.valueFromClientY(event.clientY);
          if (value != null) {
            const cursor = this.drag.mode === 'cursorH1' ? 'H1' : 'H2';
            if (cursor === 'H1') this.cursorH1Value = value;
            else this.cursorH2Value = value;
            this.render();
            this.showHorizontalCursorTooltip(cursor, value, event.clientX, event.clientY);
          }
          return;
        }
        if (this.drag.mode === 'seek') {
          this.drag.moved = true;
          const rel = this.relFromClientX(event.clientX);
          if (rel != null) this.callbacks.onSeek?.(rel);
          return;
        }
        this.canvas.classList.remove('near-playhead');
        const dx = event.clientX - this.drag.startX;
        if (Math.abs(dx) > 3) {
          this.drag.moved = true;
          this.canvas.classList.add('dragging');
        }
        if (this.drag.moved) {
          const plotWidth = Math.max(1, this.width - PLOT_PADDING.left - PLOT_PADDING.right);
          const span = this.drag.startViewport.end - this.drag.startViewport.start;
          const delta = (-dx / plotWidth) * span;
          const next = panViewport(
            this.drag.startViewport,
            delta,
            this.domain.start,
            this.domain.end,
          );
          this.callbacks.onViewportChange?.(next);
        }
        return;
      }
      this.canvas.classList.toggle('near-playhead', this.isNearPlayhead(event.clientX));
    });
    const endDrag = (event: PointerEvent) => {
      if (!this.drag) return;
      const drag = this.drag;
      this.drag = null;
      this.canvas.classList.remove('dragging', 'seeking');
      this.hideCursorTooltip();
      this.canvas.classList.toggle('near-playhead', this.isNearPlayhead(event.clientX));
      if (this.canvas.hasPointerCapture(drag.pointerId)) {
        this.canvas.releasePointerCapture(drag.pointerId);
      }
      if (!drag.moved && drag.mode === 'pan') {
        const rel = this.relFromClientX(event.clientX);
        if (rel != null) this.callbacks.onSeek?.(rel);
      }
    };
    this.canvas.addEventListener('pointerup', endDrag);
    this.canvas.addEventListener('pointercancel', (event) => {
      if (!this.drag) return;
      this.drag = null;
      this.canvas.classList.remove('dragging', 'seeking');
      this.hideCursorTooltip();
      if (this.canvas.hasPointerCapture(event.pointerId)) {
        this.canvas.releasePointerCapture(event.pointerId);
      }
      this.render();
    });
    this.canvas.addEventListener('pointerleave', () => {
      if (this.drag) return;
      this.canvas.classList.remove('near-playhead');
    });
    this.canvas.addEventListener(
      'wheel',
      (event) => {
        if (!this.series) return;
        event.preventDefault();
        const center = this.relFromClientX(event.clientX) ?? (this.viewportState.start + this.viewportState.end) / 2;
        const factor = event.deltaY > 0 ? 1.25 : 0.8;
        const next = zoomViewport(
          this.viewportState,
          factor,
          center,
          this.domain.start,
          this.domain.end,
        );
        this.callbacks.onViewportChange?.(next);
      },
      { passive: false },
    );
    this.canvas.addEventListener('dblclick', () => {
      if (this.series) this.callbacks.onResetViewport?.();
    });
    this.canvas.addEventListener('contextmenu', (event) => {
      if (!this.series || !this.callbacks.onCurveRightClick) return;
      const curve = this.findCurveAt(event.clientX, event.clientY);
      if (!curve) return;
      event.preventDefault();
      this.callbacks.onCurveRightClick(curve.parameter.key, curve.kind);
    });
  }

  private buildDisplayCurves(): DisplayCurve[] {
    const series = this.series;
    const curves: DisplayCurve[] = [];
    if (!series) return curves;
    series.parameters.forEach((parameter, index) => {
      if (this.parameterFilter && !this.parameterFilter.has(parameter.key)) return;
      if (this.rawKeys.has(parameter.key) && parameter.hasNumeric && parameter.points.length > 0) {
        curves.push({ parameter, kind: 'raw', colorIndex: index });
      }
      if (this.calcKeys.has(parameter.key)) {
        const computed = this.computedByKey.get(parameter.key);
        if (computed?.hasNumeric && computed.points.length > 0) {
          curves.push({ parameter: computed, kind: 'calc', colorIndex: index });
        }
      }
    });
    return curves;
  }

  private computeYRange(curves: readonly DisplayCurve[]): { lo: number; hi: number } {
    let rawLo = Number.POSITIVE_INFINITY;
    let rawHi = Number.NEGATIVE_INFINITY;
    for (const curve of curves) {
      const curveMin = curve.parameter.scaleMin ?? curve.parameter.min;
      const curveMax = curve.parameter.scaleMax ?? curve.parameter.max;
      if (curveMin < rawLo) rawLo = curveMin;
      if (curveMax > rawHi) rawHi = curveMax;
    }
    if (!Number.isFinite(rawLo) || !Number.isFinite(rawHi)) {
      rawLo = 0;
      rawHi = 1;
    }
    if (rawLo === rawHi) {
      const pad = Math.max(1, Math.abs(rawLo) * 0.1);
      rawLo -= pad;
      rawHi += pad;
    } else {
      const pad = (rawHi - rawLo) * 0.08;
      rawLo -= pad;
      rawHi += pad;
    }
    return { lo: rawLo, hi: rawHi };
  }

  /** Courbe affichée la plus proche d'un point de l'écran, dans un rayon de 10 px. */
  private findCurveAt(clientX: number, clientY: number): DisplayCurve | null {
    const series = this.series;
    if (!series || this.width <= 1 || this.height <= 1) return null;
    const { left, right, top, bottom } = PLOT_PADDING;
    const plotWidth = this.width - left - right;
    const plotHeight = this.height - top - bottom;
    if (plotWidth <= 10 || plotHeight <= 10) return null;
    const rect = this.canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    const threshold = 10;
    if (
      x < left - threshold ||
      x > left + plotWidth + threshold ||
      y < top - threshold ||
      y > top + plotHeight + threshold
    ) {
      return null;
    }
    const curves = this.buildDisplayCurves();
    if (curves.length === 0) return null;
    const viewport = this.viewportState;
    const span = viewport.end - viewport.start;
    if (span <= 0) return null;
    const { lo, hi } = this.computeYRange(curves);
    const yOf = (value: number): number =>
      top + plotHeight - ((value - lo) / (hi - lo)) * plotHeight;
    const xOfRel = (rel: number): number =>
      left + ((rel - viewport.start) / span) * plotWidth;
    const startMs = series.startMs + viewport.start * 1000;
    const endMs = series.startMs + viewport.end * 1000;
    let best: DisplayCurve | null = null;
    let bestDistance = threshold;
    for (const curve of curves) {
      const points = curve.parameter.points;
      if (points.length === 0) continue;
      const first = lowerBound(points, startMs);
      const last = upperBound(points, endMs);
      const i0 = Math.max(0, first - 1);
      const i1 = Math.min(points.length, last + 1);
      let previous: { x: number; y: number } | null = null;
      for (let i = i0; i < i1; i++) {
        const point = points[i];
        if (point.value == null) {
          previous = null;
          continue;
        }
        const px = xOfRel((point.timestampMs - series.startMs) / 1000);
        const py = yOf(point.value);
        const distanceToPoint = Math.hypot(x - px, y - py);
        if (distanceToPoint < bestDistance) {
          bestDistance = distanceToPoint;
          best = curve;
        }
        if (previous) {
          const distanceToSegment = distancePointToSegment(
            x,
            y,
            previous.x,
            previous.y,
            px,
            py,
          );
          if (distanceToSegment < bestDistance) {
            bestDistance = distanceToSegment;
            best = curve;
          }
        }
        previous = { x: px, y: py };
      }
    }
    return best;
  }

  private relFromClientX(clientX: number): number | null {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0) return null;
    const plotWidth = rect.width - PLOT_PADDING.left - PLOT_PADDING.right;
    if (plotWidth <= 0) return null;
    const x = clientX - rect.left - PLOT_PADDING.left;
    const ratio = clamp(x / plotWidth, 0, 1);
    return this.viewportState.start + ratio * (this.viewportState.end - this.viewportState.start);
  }

  private buildTooltipRows(rel: number): string[] {
    const series = this.series;
    if (!series) return [];
    const targetMs = series.startMs + rel * 1000;
    const rows: string[] = [];
    series.parameters.forEach((parameter) => {
      if (this.parameterFilter && !this.parameterFilter.has(parameter.key)) return;
      const showRaw = this.rawKeys.has(parameter.key);
      const computed = this.computedByKey.get(parameter.key);
      const showCalc = this.calcKeys.has(parameter.key);
      if ((!showRaw && !showCalc) || parameter.points.length === 0) return;
      const color = parameterColor(this.colorIndex.get(parameter.key) ?? 0);
      if (showRaw) {
        const index = nearestPointIndex(parameter.points, targetMs);
        if (index >= 0) {
          const point = parameter.points[index];
          const hex = decimalToHex(point.rawValue);
          const valueText = point.rawValue === '' ? '—' : point.rawValue;
          const frame = point.rawFrame ? ` title="${escapeHtml(point.rawFrame)}"` : '';
          rows.push(
            `<div class="tip-row"><span class="tip-dot" style="background:${color}"></span>` +
              `<span class="tip-id" title="ECU/DID">${escapeHtml(parameter.ecu)}/${escapeHtml(parameter.did)}</span>` +
              `<span class="tip-name">${escapeHtml(parameter.name)}</span>` +
              `<span class="tip-value"${frame}>${escapeHtml(valueText)}${hex ? ` <em>${hex}</em>` : ''}</span></div>`,
          );
        }
      }
      if (showCalc && computed && computed.points.length > 0) {
        const index = nearestPointIndex(computed.points, targetMs);
        if (index >= 0) {
          const point = computed.points[index];
          const valueText = point.displayText ?? (point.value != null ? String(point.value) : '—');
          const sub = point.displaySub ?? '';
          const frame = point.rawFrame ? ` title="${escapeHtml(point.rawFrame)}"` : '';
          rows.push(
            `<div class="tip-row"><span class="tip-dot calc" style="border-color:${color}"></span>` +
              `<span class="tip-id" title="ECU/DID">${escapeHtml(parameter.ecu)}/${escapeHtml(parameter.did)}</span>` +
              `<span class="tip-name">${escapeHtml(parameter.name)} <em>calc</em></span>` +
              `<span class="tip-value"${frame}>${escapeHtml(valueText)}${sub ? ` <em>${escapeHtml(sub)}</em>` : ''}</span></div>`,
          );
        }
      }
    });
    return rows;
  }

  private showCursorTooltip(cursor: 'A' | 'B', relSec: number): void {
    const series = this.series;
    const targetMs = series ? series.startMs + relSec * 1000 : null;
    const rows = this.buildTooltipRows(relSec);
    this.cursorTooltip.innerHTML =
      `<div class="tip-time">Curseur ${cursor === 'A' ? 'V1' : 'V2'} · ${escapeHtml(formatClock(relSec))}` +
      (targetMs != null
        ? ` <span>· ${escapeHtml(formatTimestampLocal(targetMs))}</span>`
        : '') +
      `</div>` +
      rows.join('');
    this.cursorTooltip.classList.remove('hidden');
    const span = this.viewportState.end - this.viewportState.start;
    if (span <= 0) return;
    const left = PLOT_PADDING.left;
    const plotWidth = this.width - left - PLOT_PADDING.right;
    const x = left + ((relSec - this.viewportState.start) / span) * plotWidth;
    const tipRect = this.cursorTooltip.getBoundingClientRect();
    const tipWidth = tipRect.width || this.cursorTooltip.offsetWidth;
    const tipHeight = tipRect.height || this.cursorTooltip.offsetHeight;
    const tipLeft = clamp(x + 10, 6, Math.max(6, this.width - tipWidth - 6));
    const tipTop = clamp(4, 6, Math.max(6, this.height - tipHeight - 6));
    this.cursorTooltip.style.left = `${tipLeft}px`;
    this.cursorTooltip.style.top = `${tipTop}px`;
  }

  private showHorizontalCursorTooltip(
    cursor: 'H1' | 'H2',
    value: number,
    clientX: number,
    clientY: number,
  ): void {
    this.cursorTooltip.innerHTML =
      `<div class="tip-time">Curseur ${cursor} · ${escapeHtml(formatRawTick(value))}</div>`;
    this.cursorTooltip.classList.remove('hidden');
    const wrapRect = this.wrap.getBoundingClientRect();
    const tipWidth = this.cursorTooltip.offsetWidth;
    const tipHeight = this.cursorTooltip.offsetHeight;
    const left = clamp(clientX - wrapRect.left + 14, 6, Math.max(6, this.width - tipWidth - 6));
    const top = clamp(clientY - wrapRect.top + 16, 6, Math.max(6, this.height - tipHeight - 6));
    this.cursorTooltip.style.left = `${left}px`;
    this.cursorTooltip.style.top = `${top}px`;
  }

  private hideCursorTooltip(): void {
    this.cursorTooltip.classList.add('hidden');
  }

  setData(series: SeriesData | null): void {
    const previous = this.series;
    const isNewSeries =
      !previous ||
      !series ||
      previous.fileName !== series.fileName ||
      previous.startMs !== series.startMs;
    this.series = series;
    this.colorIndex = new Map();
    series?.parameters.forEach((parameter, index) => {
      this.colorIndex.set(parameter.key, index);
    });
    if (isNewSeries) {
      this.cursorH1Value = null;
      this.cursorH2Value = null;
      this.lastYRange = null;
    }
    this.render();
  }

  setComputedData(map: Map<string, ParameterSeries>): void {
    this.computedByKey = new Map(map);
    this.render();
  }

  setVisibleCurves(rawKeys: Set<string>, calcKeys: Set<string>): void {
    this.rawKeys = new Set(rawKeys);
    this.calcKeys = new Set(calcKeys);
    this.render();
  }

  setParameterFilter(keys: ReadonlySet<string> | null): void {
    this.parameterFilter = keys ? new Set(keys) : null;
    this.render();
  }

  /** Indique que les filtres du tableau restreignent les points affichés. */
  setRowFilterActive(active: boolean): void {
    if (this.rowFilterActive === active) return;
    this.rowFilterActive = active;
    this.render();
  }

  setDomain(start: number, end: number): void {
    this.domain = { start, end };
    this.render();
  }

  setViewport(viewport: Viewport): void {
    this.viewportState = { ...viewport };
    this.render();
  }

  setPlayhead(relSec: number | null): void {
    this.playhead = relSec;
    this.render();
  }

  refreshTheme(): void {
    this.readTheme();
    this.render();
  }

  private readTheme(): void {
    const styles = getComputedStyle(this.wrap);
    const read = (name: string, fallback: string): string =>
      styles.getPropertyValue(name).trim() || fallback;
    this.theme = {
      grid: read('--chart-grid', 'rgba(255,255,255,0.08)'),
      axis: read('--chart-axis', 'rgba(255,255,255,0.2)'),
      text: read('--text', '#e6edf7'),
      muted: read('--muted', '#8a97ab'),
      accent: read('--accent', '#4ea1ff'),
      dot: read('--accent', '#4ea1ff'),
    };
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

  private drawMessage(message: string): void {
    const ctx = this.ctx;
    ctx.fillStyle = this.theme.muted;
    ctx.font = '13px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(message, this.width / 2, this.height / 2);
  }

  private render(): void {
    const ctx = this.ctx;
    if (this.width <= 1 || this.height <= 1) return;
    ctx.clearRect(0, 0, this.width, this.height);
    const series = this.series;
    if (!series) {
      this.drawMessage('Aucune donnée continue chargée');
      return;
    }
    const { left, right, top, bottom } = PLOT_PADDING;
    const plotWidth = this.width - left - right;
    const plotHeight = this.height - top - bottom;
    if (plotWidth <= 10 || plotHeight <= 10) return;

    const curves = this.buildDisplayCurves();
    if (curves.length === 0) {
      if (this.parameterFilter) {
        this.drawMessage('Aucune courbe dans cette unité');
      } else if (
        this.rowFilterActive &&
        series.parameters.some(
          (parameter) => this.rawKeys.has(parameter.key) || this.calcKeys.has(parameter.key),
        )
      ) {
        this.drawMessage('Aucune mesure ne correspond aux filtres du tableau');
      } else {
        this.drawMessage('Sélectionnez au moins une courbe brute');
      }
      return;
    }

    const viewport = this.viewportState;
    const span = viewport.end - viewport.start;
    if (span <= 0) return;
    const xOf = (rel: number): number =>
      left + ((rel - viewport.start) / span) * plotWidth;

    // Échelle en valeurs réelles : min/max communs à toutes les courbes
    // affichées, sans normalisation en pourcentage.
    const { lo: rawLo, hi: rawHi } = this.computeYRange(curves);
    this.lastYRange = { lo: rawLo, hi: rawHi };
    if (this.cursorH1Value == null) this.cursorH1Value = rawLo + (rawHi - rawLo) * 0.33;
    else this.cursorH1Value = clamp(this.cursorH1Value, rawLo, rawHi);
    if (this.cursorH2Value == null) this.cursorH2Value = rawLo + (rawHi - rawLo) * 0.66;
    else this.cursorH2Value = clamp(this.cursorH2Value, rawLo, rawHi);
    const yOfRaw = (value: number): number =>
      top + plotHeight - ((value - rawLo) / (rawHi - rawLo)) * plotHeight;

    // Grille horizontale + graduations Y
    ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'right';
    const ticks = niceTicks(rawLo, rawHi, 5);
    for (const tick of ticks) {
      const y = yOfRaw(tick);
      if (y < top - 1 || y > top + plotHeight + 1) continue;
      ctx.strokeStyle = this.theme.grid;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(left, Math.round(y) + 0.5);
      ctx.lineTo(left + plotWidth, Math.round(y) + 0.5);
      ctx.stroke();
      ctx.fillStyle = this.theme.muted;
      ctx.fillText(formatRawTick(tick), left - 8, y);
    }

    // Grille verticale + graduations X
    const xTicks = niceTicks(viewport.start, viewport.end, 6);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (const tick of xTicks) {
      const x = xOf(tick);
      if (x < left - 1 || x > left + plotWidth + 1) continue;
      ctx.strokeStyle = this.theme.grid;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(Math.round(x) + 0.5, top);
      ctx.lineTo(Math.round(x) + 0.5, top + plotHeight);
      ctx.stroke();
      ctx.fillStyle = this.theme.muted;
      ctx.fillText(formatAxisTime(tick, span), x, top + plotHeight + 7);
    }

    // Courbes
    ctx.save();
    ctx.beginPath();
    ctx.rect(left, top, plotWidth, plotHeight);
    ctx.clip();

    for (const curve of curves) {
      const parameter = curve.parameter;
      if (parameter.points.length === 0) continue;
      const color = parameterColor(curve.colorIndex);
      const dashed = curve.kind === 'calc';
      const yOf = (value: number): number => yOfRaw(value);
      const points = parameter.points;
      const startMs = series.startMs + viewport.start * 1000;
      const endMs = series.startMs + viewport.end * 1000;
      const first = lowerBound(points, startMs);
      const last = upperBound(points, endMs);
      const i0 = Math.max(0, first - 1);
      const i1 = Math.min(points.length, last + 1);
      const count = i1 - i0;
      if (count <= 0) continue;

      const dense = count > Math.max(240, plotWidth * 2);
      if (!dense) {
        const visible: Array<{ x: number; y: number }> = [];
        let started = false;
        ctx.beginPath();
        for (let i = i0; i < i1; i++) {
          const point = points[i];
          if (point.value == null) {
            started = false;
            continue;
          }
          const rel = (point.timestampMs - series.startMs) / 1000;
          const x = xOf(rel);
          const y = yOf(point.value);
          if (!started) {
            ctx.moveTo(x, y);
            started = true;
          } else {
            ctx.lineTo(x, y);
          }
          visible.push({ x, y });
        }
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.6;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.setLineDash(dashed ? [6, 4] : []);
        ctx.stroke();
        ctx.setLineDash([]);
        if (visible.length <= 250) {
          ctx.fillStyle = color;
          for (const point of visible) {
            ctx.beginPath();
            ctx.arc(point.x, point.y, dashed ? 1.9 : 2.2, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      } else {
        const columnCount = Math.max(1, Math.floor(plotWidth));
        const minCol = new Float32Array(columnCount).fill(Number.POSITIVE_INFINITY);
        const maxCol = new Float32Array(columnCount).fill(Number.NEGATIVE_INFINITY);
        const hasCol = new Uint8Array(columnCount);
        for (let i = i0; i < i1; i++) {
          const point = points[i];
          if (point.value == null) continue;
          const rel = (point.timestampMs - series.startMs) / 1000;
          const x = xOf(rel);
          const y = yOf(point.value);
          const col = clamp(Math.floor(x - left), 0, columnCount - 1);
          hasCol[col] = 1;
          if (y < minCol[col]) minCol[col] = y;
          if (y > maxCol[col]) maxCol[col] = y;
        }
        // Trace une enveloppe par segment continu : les colonnes sans mesure
        // (valeurs nulles) laissent un trou au lieu de relier les points.
        let colIndex = 0;
        while (colIndex < columnCount) {
          if (!hasCol[colIndex]) {
            colIndex++;
            continue;
          }
          const run: Array<{ x: number; min: number; max: number }> = [];
          while (colIndex < columnCount && hasCol[colIndex]) {
            run.push({
              x: left + colIndex + 0.5,
              min: minCol[colIndex],
              max: maxCol[colIndex],
            });
            colIndex++;
          }
          ctx.beginPath();
          ctx.moveTo(run[0].x, run[0].max);
          for (let i = 1; i < run.length; i++) ctx.lineTo(run[i].x, run[i].max);
          for (let i = run.length - 1; i >= 0; i--) ctx.lineTo(run[i].x, run[i].min);
          ctx.closePath();
          ctx.fillStyle = hexToRgba(color, dashed ? 0.08 : 0.22);
          ctx.fill();
          ctx.beginPath();
          run.forEach((column, index) => {
            const mid = (column.min + column.max) / 2;
            if (index === 0) ctx.moveTo(column.x, mid);
            else ctx.lineTo(column.x, mid);
          });
          ctx.strokeStyle = color;
          ctx.lineWidth = 1.3;
          ctx.setLineDash(dashed ? [6, 4] : []);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }
    }

    // Curseur de lecture
    if (this.playhead != null) {
      const x = xOf(this.playhead);
      if (x >= left - 1 && x <= left + plotWidth + 1) {
        ctx.strokeStyle = this.theme.accent;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(x, top);
        ctx.lineTo(x, top + plotHeight);
        ctx.stroke();
        ctx.fillStyle = this.theme.accent;
        ctx.beginPath();
        ctx.moveTo(x - 5, top);
        ctx.lineTo(x + 5, top);
        ctx.lineTo(x, top + 7);
        ctx.closePath();
        ctx.fill();
      }
    }

    // Deux curseurs fixes de type oscilloscope (motifs de pointillés distincts).
    const drawOscilloCursor = (rel: number | null, dash: number[]) => {
      if (rel == null) return;
      const x = xOf(rel);
      if (x < left - 1 || x > left + plotWidth + 1) return;
      ctx.save();
      ctx.setLineDash(dash);
      ctx.strokeStyle = this.theme.muted;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(x, top);
      ctx.lineTo(x, top + plotHeight);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = this.theme.muted;
      ctx.beginPath();
      ctx.moveTo(x, top);
      ctx.lineTo(x - 4, top - 6);
      ctx.lineTo(x + 4, top - 6);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    };
    drawOscilloCursor(this.cursorARel, [4, 4]);
    drawOscilloCursor(this.cursorBRel, [8, 3, 2, 3]);
    ctx.restore();

    // Curseurs horizontaux H1/H2, propres à ce graphique.
    const drawHorizontalCursor = (
      value: number | null,
      visible: boolean,
      dash: number[],
    ) => {
      if (!visible || value == null) return;
      const y = yOfRaw(value);
      if (y < top - 1 || y > top + plotHeight + 1) return;
      ctx.save();
      ctx.setLineDash(dash);
      ctx.strokeStyle = this.theme.muted;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(left, y);
      ctx.lineTo(left + plotWidth, y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = this.theme.muted;
      ctx.beginPath();
      ctx.moveTo(left + plotWidth, y);
      ctx.lineTo(left + plotWidth + 6, y - 4);
      ctx.lineTo(left + plotWidth + 6, y + 4);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    };
    drawHorizontalCursor(this.cursorH1Value, this.cursorH1Visible, [1, 3]);
    drawHorizontalCursor(this.cursorH2Value, this.cursorH2Visible, [12, 4]);
  }

  destroy(): void {
    this.resizeObserver?.disconnect();
    window.removeEventListener('resize', this.onWindowResize);
    this.cursorTooltip.remove();
    this.canvas.remove();
  }
}
