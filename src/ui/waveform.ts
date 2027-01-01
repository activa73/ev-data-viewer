import {
  PLOT_PADDING,
  clamp,
  panViewport,
  zoomViewport,
  type Viewport,
} from '../lib/chartMath';
import type { AudioTrack } from '../audio/audioPlayer';
import { formatClock } from '../lib/time';

/** Marges verticales réduites pour dilater l'onde en hauteur, sans élargir la zone. */
const WAVEFORM_PADDING = {
  left: PLOT_PADDING.left,
  right: PLOT_PADDING.right,
  top: 4,
  bottom: 4,
} as const;

export interface WaveformCallbacks {
  onSeek?: (audioSec: number) => void;
  onViewportChange?: (viewport: Viewport) => void;
  onResetViewport?: () => void;
  /** Déplacement d'un des deux curseurs fixes A/B. */
  onCursorChange?: (cursor: 'A' | 'B', csvRelSec: number) => void;
}

interface WaveformDrag {
  pointerId: number;
  startX: number;
  startViewport: Viewport;
  moved: boolean;
  mode: 'seek' | 'pan' | 'cursorA' | 'cursorB';
}

interface WaveformTheme {
  wave: string;
  center: string;
  cursor: string;
  text: string;
}

export class WaveformView {
  private readonly wrap: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly statusEl: HTMLDivElement;
  private readonly cursorTooltip: HTMLDivElement;
  private readonly callbacks: WaveformCallbacks;
  private readonly resizeObserver: ResizeObserver | null;
  private readonly onWindowResize: () => void;

  private track: AudioTrack | null = null;
  private peaks: Float32Array | null = null;
  private duration = 0;
  private offset = 0;
  private domain: Viewport = { start: 0, end: 1 };
  private viewportState: Viewport = { start: 0, end: 1 };
  private playheadAudio: number | null = null;
  private cursorARel: number | null = null;
  private cursorBRel: number | null = null;
  private statusText: string | null = null;
  private drag: WaveformDrag | null = null;
  private width = 0;
  private height = 0;
  private theme: WaveformTheme = {
    wave: '#4ea1ff',
    center: 'rgba(255,255,255,0.15)',
    cursor: '#e6edf7',
    text: '#8a97ab',
  };

  constructor(container: HTMLElement, callbacks: WaveformCallbacks = {}) {
    this.wrap = container;
    this.callbacks = callbacks;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'waveform-canvas';
    this.canvas.title =
      'Molette : zoom synchronisé · glisser : déplacer · clic : lecture · glisser un curseur A/B : le déplacer · double-clic : vue complète';
    this.statusEl = document.createElement('div');
    this.statusEl.className = 'waveform-status';
    this.cursorTooltip = document.createElement('div');
    this.cursorTooltip.className = 'chart-cursor-tooltip hidden';
    this.wrap.append(this.canvas, this.statusEl, this.cursorTooltip);
    const context = this.canvas.getContext('2d');
    if (!context) throw new Error('Canvas 2D indisponible.');
    this.ctx = context;
    this.readTheme();
    this.bindEvents();
    this.resizeObserver =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => this.resize()) : null;
    this.resizeObserver?.observe(this.wrap);
    this.onWindowResize = () => this.resize();
    window.addEventListener('resize', this.onWindowResize);
    this.resize();
  }

  private isNearCursor(clientX: number): boolean {
    if (!this.track || this.playheadAudio == null) return false;
    const rect = this.canvas.getBoundingClientRect();
    const plotWidth = rect.width - WAVEFORM_PADDING.left - WAVEFORM_PADDING.right;
    if (plotWidth <= 0) return false;
    const span = this.viewportState.end - this.viewportState.start;
    if (span <= 0) return false;
    const rel = this.playheadAudio - this.offset;
    const x =
      rect.left + WAVEFORM_PADDING.left + ((rel - this.viewportState.start) / span) * plotWidth;
    return Math.abs(clientX - x) <= 9;
  }

  private isNearFixedCursor(clientX: number, rel: number | null): boolean {
    if (rel == null) return false;
    const rect = this.canvas.getBoundingClientRect();
    const plotWidth = rect.width - WAVEFORM_PADDING.left - WAVEFORM_PADDING.right;
    if (plotWidth <= 0) return false;
    const span = this.viewportState.end - this.viewportState.start;
    if (span <= 0) return false;
    const x = rect.left + WAVEFORM_PADDING.left + ((rel - this.viewportState.start) / span) * plotWidth;
    return Math.abs(clientX - x) <= 8;
  }

  private relFromClientX(clientX: number): number | null {
    const rect = this.canvas.getBoundingClientRect();
    const plotWidth = rect.width - WAVEFORM_PADDING.left - WAVEFORM_PADDING.right;
    if (plotWidth <= 0) return null;
    const ratio = clamp(
      (clientX - rect.left - WAVEFORM_PADDING.left) / plotWidth,
      0,
      1,
    );
    const span = this.viewportState.end - this.viewportState.start;
    return this.viewportState.start + ratio * span;
  }

  private bindEvents(): void {
    const seekAt = (clientX: number): void => {
      if (!this.track || this.duration <= 0) return;
      const csvRel = this.relFromClientX(clientX);
      if (csvRel == null) return;
      const audioSec = clamp(csvRel + this.offset, 0, this.duration);
      this.callbacks.onSeek?.(audioSec);
    };
    this.canvas.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || !this.track) return;
      const nearA = this.isNearFixedCursor(event.clientX, this.cursorARel);
      const nearB = !nearA && this.isNearFixedCursor(event.clientX, this.cursorBRel);
      const seekMode = !nearA && !nearB && this.isNearCursor(event.clientX);
      this.canvas.setPointerCapture(event.pointerId);
      this.drag = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startViewport: { ...this.viewportState },
        moved: false,
        mode: nearA ? 'cursorA' : nearB ? 'cursorB' : seekMode ? 'seek' : 'pan',
      };
      this.hideCursorTooltip();
      if (seekMode) {
        this.canvas.classList.add('seeking');
        this.canvas.classList.remove('near-cursor');
        seekAt(event.clientX);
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
        if (this.drag.mode === 'seek') {
            this.drag.moved = true;
          seekAt(event.clientX);
          return;
        }
        const dx = event.clientX - this.drag.startX;
        if (Math.abs(dx) > 3) {
          this.drag.moved = true;
          this.canvas.classList.add('dragging');
        }
        if (this.drag.moved) {
          const rect = this.canvas.getBoundingClientRect();
          const plotWidth = Math.max(
            1,
            rect.width - WAVEFORM_PADDING.left - WAVEFORM_PADDING.right,
          );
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
      this.canvas.classList.toggle('near-cursor', this.isNearCursor(event.clientX));
    });
    const stop = (event: PointerEvent) => {
      if (!this.drag) return;
      const drag = this.drag;
      this.drag = null;
      this.canvas.classList.remove('seeking', 'dragging');
      this.hideCursorTooltip();
      this.canvas.classList.toggle('near-cursor', this.isNearCursor(event.clientX));
      if (this.canvas.hasPointerCapture(drag.pointerId)) {
        this.canvas.releasePointerCapture(drag.pointerId);
      }
      if (!drag.moved && drag.mode === 'pan') {
        seekAt(event.clientX);
      }
    };
    this.canvas.addEventListener('pointerup', stop);
    this.canvas.addEventListener('pointercancel', (event) => {
      if (!this.drag) return;
      this.drag = null;
      this.canvas.classList.remove('seeking', 'dragging');
      this.hideCursorTooltip();
      if (this.canvas.hasPointerCapture(event.pointerId)) {
        this.canvas.releasePointerCapture(event.pointerId);
      }
    });
    this.canvas.addEventListener('pointerleave', () => {
      if (!this.drag) this.canvas.classList.remove('near-cursor');
    });
    this.canvas.addEventListener(
      'wheel',
      (event) => {
        if (!this.track) return;
        event.preventDefault();
        const center =
          this.relFromClientX(event.clientX) ??
          (this.viewportState.start + this.viewportState.end) / 2;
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
      if (this.track) this.callbacks.onResetViewport?.();
    });
  }

  private readTheme(): void {
    const styles = getComputedStyle(this.wrap);
    const read = (name: string, fallback: string): string =>
      styles.getPropertyValue(name).trim() || fallback;
    this.theme = {
      wave: read('--accent', '#4ea1ff'),
      center: read('--chart-grid', 'rgba(255,255,255,0.15)'),
      cursor: read('--text', '#e6edf7'),
      text: read('--muted', '#8a97ab'),
    };
  }

  setTrack(track: AudioTrack | null): void {
    this.track = track;
    this.duration = track?.duration ?? 0;
    this.peaks = null;
    this.playheadAudio = null;
    this.updateStatus();
    this.render();
  }

  setPeaks(peaks: Float32Array | null, duration: number): void {
    this.peaks = peaks && peaks.length > 0 ? peaks : null;
    if (duration > 0) this.duration = duration;
    this.updateStatus();
    this.render();
  }

  setStatus(text: string | null): void {
    this.statusText = text;
    this.updateStatus();
    this.render();
  }

  setDomain(start: number, end: number): void {
    this.domain = { start, end };
  }

  setViewport(viewport: Viewport): void {
    this.viewportState = { ...viewport };
    this.render();
  }

  setOffset(offsetSec: number): void {
    this.offset = offsetSec;
    this.render();
  }

  setPlayhead(audioSec: number | null): void {
    this.playheadAudio = audioSec;
    this.render();
  }

  private showCursorTooltip(cursor: 'A' | 'B', relSec: number): void {
    this.cursorTooltip.textContent = `${cursor === 'A' ? 'V1' : 'V2'} · ${formatClock(relSec)}`;
    this.cursorTooltip.classList.remove('hidden');
    const span = this.viewportState.end - this.viewportState.start;
    if (span <= 0) return;
    const plotWidth = this.width - WAVEFORM_PADDING.left - WAVEFORM_PADDING.right;
    const x =
      WAVEFORM_PADDING.left + ((relSec - this.viewportState.start) / span) * plotWidth;
    const tipWidth = this.cursorTooltip.offsetWidth;
    this.cursorTooltip.style.left = `${clamp(x + 8, 6, Math.max(6, this.width - tipWidth - 6))}px`;
    this.cursorTooltip.style.top = '4px';
  }

  private hideCursorTooltip(): void {
    this.cursorTooltip.classList.add('hidden');
  }

  /** Deux curseurs fixes A/B synchronisés avec les graphiques. */
  setCursors(cursorA: number | null, cursorB: number | null): void {
    if (this.cursorARel === cursorA && this.cursorBRel === cursorB) return;
    this.cursorARel = cursorA;
    this.cursorBRel = cursorB;
    this.render();
  }

  get hasTrack(): boolean {
    return this.track != null;
  }

  refreshTheme(): void {
    this.readTheme();
    this.render();
  }

  private updateStatus(): void {
    if (!this.track) {
      this.statusEl.textContent = 'Aucun fichier audio associé';
      this.statusEl.classList.remove('hidden');
      return;
    }
    if (this.statusText) {
      this.statusEl.textContent = this.statusText;
      this.statusEl.classList.remove('hidden');
      return;
    }
    if (!this.peaks && this.duration > 0) {
      this.statusEl.textContent = "Calcul de l'onde sonore…";
      this.statusEl.classList.remove('hidden');
      return;
    }
    this.statusEl.classList.add('hidden');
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

  private render(): void {
    const ctx = this.ctx;
    if (this.width <= 1 || this.height <= 1) return;
    ctx.clearRect(0, 0, this.width, this.height);
    const { left, right, top, bottom } = WAVEFORM_PADDING;
    const plotWidth = this.width - left - right;
    const plotHeight = this.height - top - bottom;
    if (plotWidth <= 10 || plotHeight <= 10) return;
    const span = this.viewportState.end - this.viewportState.start;
    if (span <= 0) return;
    const xOf = (rel: number): number =>
      left + ((rel - this.viewportState.start) / span) * plotWidth;

    const centerY = top + plotHeight / 2;
    ctx.strokeStyle = this.theme.center;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(left, Math.round(centerY) + 0.5);
    ctx.lineTo(left + plotWidth, Math.round(centerY) + 0.5);
    ctx.stroke();

    if (this.track && this.peaks && this.duration > 0) {
      const peakCount = this.peaks.length / 2;
      const columns: Array<{ x: number; min: number; max: number }> = [];
      const amplitude = plotHeight / 2 - 2;
      for (let col = 0; col < Math.floor(plotWidth); col++) {
        const timeStart = this.viewportState.start + (col / plotWidth) * span + this.offset;
        const timeEnd = this.viewportState.start + ((col + 1) / plotWidth) * span + this.offset;
        if (timeEnd < 0 || timeStart > this.duration) continue;
        const clampedStart = clamp(timeStart, 0, this.duration);
        const clampedEnd = clamp(timeEnd, 0, this.duration);
        let p0 = Math.floor((clampedStart / this.duration) * peakCount);
        let p1 = Math.ceil((clampedEnd / this.duration) * peakCount);
        p0 = clamp(p0, 0, peakCount - 1);
        p1 = clamp(Math.max(p1, p0 + 1), 1, peakCount);
        let min = 1;
        let max = -1;
        for (let p = p0; p < p1; p++) {
          const lo = this.peaks[p * 2];
          const hi = this.peaks[p * 2 + 1];
          if (lo < min) min = lo;
          if (hi > max) max = hi;
        }
        if (max < min) continue;
        columns.push({
          x: left + col + 0.5,
          min: centerY - max * amplitude,
          max: centerY - min * amplitude,
        });
      }
      if (columns.length > 0) {
        ctx.beginPath();
        ctx.moveTo(columns[0].x, columns[0].min);
        for (let i = 1; i < columns.length; i++) ctx.lineTo(columns[i].x, columns[i].min);
        for (let i = columns.length - 1; i >= 0; i--) ctx.lineTo(columns[i].x, columns[i].max);
        ctx.closePath();
        ctx.fillStyle = this.theme.wave;
        ctx.globalAlpha = 0.75;
        ctx.fill();
        ctx.globalAlpha = 1;
      }
    }

    if (this.track && this.playheadAudio != null) {
      const rel = this.playheadAudio - this.offset;
      const x = xOf(rel);
      if (x >= left - 1 && x <= left + plotWidth + 1) {
        ctx.strokeStyle = this.theme.cursor;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(x, top);
        ctx.lineTo(x, top + plotHeight);
        ctx.stroke();
        ctx.fillStyle = this.theme.cursor;
        ctx.beginPath();
        ctx.arc(x, top + 2, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Deux curseurs fixes A/B (motifs de pointillés distincts).
    const drawFixedCursor = (rel: number | null, dash: number[]) => {
      if (rel == null) return;
      const x = xOf(rel);
      if (x < left - 1 || x > left + plotWidth + 1) return;
      ctx.save();
      ctx.setLineDash(dash);
      ctx.strokeStyle = this.theme.text;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(x, top);
      ctx.lineTo(x, top + plotHeight);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = this.theme.text;
      ctx.beginPath();
      ctx.moveTo(x, top);
      ctx.lineTo(x - 4, top - 6);
      ctx.lineTo(x + 4, top - 6);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    };
    drawFixedCursor(this.cursorARel, [4, 4]);
    drawFixedCursor(this.cursorBRel, [8, 3, 2, 3]);
  }

  destroy(): void {
    this.resizeObserver?.disconnect();
    window.removeEventListener('resize', this.onWindowResize);
    this.canvas.remove();
    this.statusEl.remove();
    this.cursorTooltip.remove();
  }
}
