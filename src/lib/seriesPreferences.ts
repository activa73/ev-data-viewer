import type { OffsetStorageLike } from './sync';
import { formatClock } from './time';

export type PanelKey = 'charts' | 'audio' | 'gps' | 'sync' | 'playback' | 'analysis' | 'measures';

export const PANEL_LABELS: Record<PanelKey, string> = {
  charts: 'Graphiques',
  audio: 'Audio',
  gps: 'GPS',
  sync: 'Synchronisation',
  playback: 'Lecture',
  analysis: 'Analyse',
  measures: 'Mesures',
};

const PANELS_COLLAPSED_KEY = 'ev-data-viewer.panels-collapsed-v1';
export const FORMULA_KEY_PREFIX = 'ev-data-viewer.formula.v1.';
export const CURVES_KEY_PREFIX = 'ev-data-viewer.curves.v1.';
export const UNIT_KEY_PREFIX = 'ev-data-viewer.unit.v1.';

export const SERIES_COLUMNS_KEY = 'ev-data-viewer.series-column-widths';
export const SERIES_COLUMN_DEFAULTS = [82, 172, 52, 104, 64, 180, 82, 90, 150, 108, 68];
export const SELECT_COLUMN_WIDTH = 34;

const UNIT_CHARTS_COLLAPSED_KEY = 'ev-data-viewer.unit-charts-collapsed-v1';

export function getStorage(): OffsetStorageLike | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

export function formulaStorageKey(parameterKey: string): string {
  return `ev-data-viewer.formula.v1.${parameterKey}`;
}

export function curvesStorageKey(parameterKey: string): string {
  return `ev-data-viewer.curves.v1.${parameterKey}`;
}

export function unitStorageKey(parameterKey: string): string {
  return `ev-data-viewer.unit.v1.${parameterKey}`;
}

export function readStoredItem(key: string): string | null {
  const storage = getStorage();
  if (!storage) return null;
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

export function loadCollapsedPanels(): Set<PanelKey> {
  const stored = readStoredItem(PANELS_COLLAPSED_KEY);
  if (!stored) return new Set();
  try {
    const parsed = JSON.parse(stored) as unknown;
    if (!Array.isArray(parsed)) return new Set();
    return new Set(
      parsed.filter(
        (value): value is PanelKey =>
          typeof value === 'string' && value in PANEL_LABELS,
      ),
    );
  } catch {
    return new Set();
  }
}

export function saveCollapsedPanels(panels: ReadonlySet<PanelKey>): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(PANELS_COLLAPSED_KEY, JSON.stringify([...panels]));
  } catch {
    // Stockage indisponible.
  }
}

export function formatRelative(relSec: number): string {
  return relSec < 0 ? `-${formatClock(-relSec)}` : formatClock(relSec);
}

export function loadUnitChartsCollapsed(): boolean {
  const storage = getStorage();
  if (!storage) return false;
  try {
    return storage.getItem(UNIT_CHARTS_COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
}

export function saveUnitChartsCollapsed(collapsed: boolean): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(UNIT_CHARTS_COLLAPSED_KEY, collapsed ? '1' : '0');
  } catch {
    // stockage indisponible
  }
}
