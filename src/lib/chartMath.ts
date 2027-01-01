export const PLOT_PADDING = { left: 62, right: 16, top: 18, bottom: 26 } as const;

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export interface Viewport {
  start: number;
  end: number;
}

export function clampViewport(viewport: Viewport, domainStart: number, domainEnd: number): Viewport {
  const domainSpan = domainEnd - domainStart;
  if (domainSpan <= 0) return { start: domainStart, end: domainEnd };
  const minSpan = Math.min(domainSpan, Math.max(0.02, domainSpan / 2000));
  let span = clamp(viewport.end - viewport.start, minSpan, domainSpan);
  let start = viewport.start;
  if (start < domainStart) start = domainStart;
  if (start + span > domainEnd) start = domainEnd - span;
  if (start < domainStart) start = domainStart;
  return { start, end: start + span };
}

export function zoomViewport(
  viewport: Viewport,
  factor: number,
  center: number,
  domainStart: number,
  domainEnd: number,
): Viewport {
  const domainSpan = domainEnd - domainStart;
  if (domainSpan <= 0) return { start: domainStart, end: domainEnd };
  const minSpan = Math.min(domainSpan, Math.max(0.02, domainSpan / 2000));
  const currentSpan = viewport.end - viewport.start;
  const newSpan = clamp(currentSpan * factor, minSpan, domainSpan);
  const ratio = currentSpan > 0 ? (center - viewport.start) / currentSpan : 0.5;
  const start = center - ratio * newSpan;
  return clampViewport({ start, end: start + newSpan }, domainStart, domainEnd);
}

export function panViewport(
  viewport: Viewport,
  delta: number,
  domainStart: number,
  domainEnd: number,
): Viewport {
  return clampViewport(
    { start: viewport.start + delta, end: viewport.end + delta },
    domainStart,
    domainEnd,
  );
}

export function niceStep(rawStep: number): number {
  if (!Number.isFinite(rawStep) || rawStep <= 0) return 1;
  const exponent = Math.floor(Math.log10(rawStep));
  const fraction = rawStep / 10 ** exponent;
  let nice: number;
  if (fraction <= 1) nice = 1;
  else if (fraction <= 2) nice = 2;
  else if (fraction <= 2.5) nice = 2.5;
  else if (fraction <= 5) nice = 5;
  else nice = 10;
  return nice * 10 ** exponent;
}

export function niceTicks(min: number, max: number, targetCount = 5): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [];
  if (min === max) return [min];
  const span = max - min;
  const step = niceStep(span / Math.max(1, targetCount - 1));
  const start = Math.ceil(min / step) * step;
  const ticks: number[] = [];
  const epsilon = step * 1e-9;
  for (let value = start; value <= max + epsilon; value += step) {
    ticks.push(Math.abs(value) < epsilon ? 0 : value);
    if (ticks.length > 100) break;
  }
  return ticks;
}

/** Première ligne dont l'horodatage est <= cible (recherche binaire). */
export function lastIndexAtOrBefore(sorted: ArrayLike<number>, target: number): number {
  let low = 0;
  let high = sorted.length - 1;
  let result = -1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (sorted[mid] <= target) {
      result = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return result;
}

/** Index du point le plus proche en temps (recherche binaire). */
export function nearestIndexByTime(sorted: ArrayLike<number>, target: number): number {
  const length = sorted.length;
  if (length === 0) return -1;
  const before = lastIndexAtOrBefore(sorted, target);
  if (before < 0) return 0;
  if (before >= length - 1) return length - 1;
  const after = before + 1;
  return target - sorted[before] <= sorted[after] - target ? before : after;
}

export function formatRawTick(value: number): string {
  if (!Number.isFinite(value)) return '';
  if (Number.isInteger(value)) return String(value);
  if (Math.abs(value) >= 1000) return value.toFixed(0);
  return value.toPrecision(4).replace(/\.?0+$/, '');
}

export interface DisplayRange {
  min: number;
  max: number;
  /** Vrai si au moins une valeur extrême a été exclue de l'échelle. */
  trimmed: boolean;
}

function sortedQuantile(sorted: number[], q: number): number {
  const position = (sorted.length - 1) * q;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  if (lower === upper) return sorted[lower];
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
}

/**
 * Bornes robustes pour l'échelle d'un graphique.
 *
 * Les valeurs situées au-delà de clôtures de Tukey éloignées
 * (`Q1 - 3·IQR`, `Q3 + 3·IQR`) sont ignorées afin qu'une valeur aberrante
 * isolée (capteur non initialisé, sentinelle, trame corrompue) ne comprime pas
 * toute la courbe sur une ligne. Les signaux à valeur majoritaire constante
 * (ex. 0 avec quelques valeurs utiles) sont traités récursivement sur les
 * valeurs différentes du médian. Une distribution naturelle (rampe, valeurs
 * réparties) conserve ses bornes réelles.
 */
function robustBounds(sorted: number[]): { min: number; max: number } {
  const count = sorted.length;
  if (count === 0) return { min: 0, max: 0 };
  const fullMin = sorted[0];
  const fullMax = sorted[count - 1];
  if (count < 4 || fullMin === fullMax) return { min: fullMin, max: fullMax };

  const q1 = sortedQuantile(sorted, 0.25);
  const q3 = sortedQuantile(sorted, 0.75);
  const iqr = q3 - q1;
  if (iqr > 0) {
    const lowFence = q1 - 3 * iqr;
    const highFence = q3 + 3 * iqr;
    let low = 0;
    while (low < count && sorted[low] < lowFence) low++;
    let high = count - 1;
    while (high >= 0 && sorted[high] > highFence) high--;
    if (low <= high) return { min: sorted[low], max: sorted[high] };
    return { min: fullMin, max: fullMax };
  }

  // Plus de la moitié des valeurs sont identiques (IQR nul) : on analyse
  // séparément les valeurs différentes du médian avant de les recombiner.
  const median = q1;
  const rest: number[] = [];
  for (const value of sorted) {
    if (value !== median) rest.push(value);
  }
  if (rest.length === 0) return { min: median, max: median };
  if (rest.length === 1) {
    const outlier = rest[0];
    const magnitude = Math.abs(median);
    if (count >= 8 && magnitude > 0 && Math.abs(outlier - median) > 50 * magnitude) {
      return { min: median, max: median };
    }
    return { min: Math.min(median, outlier), max: Math.max(median, outlier) };
  }
  const restRange = robustBounds(rest);
  return {
    min: Math.min(median, restRange.min),
    max: Math.max(median, restRange.max),
  };
}

export function computeDisplayRange(
  values: Iterable<number | null | undefined>,
  options: { trimOutliers?: boolean } = {},
): DisplayRange | null {
  const finite: number[] = [];
  for (const value of values) {
    if (value != null && Number.isFinite(value)) finite.push(value);
  }
  if (finite.length === 0) return null;
  finite.sort((a, b) => a - b);
  if (options.trimOutliers === false) {
    return { min: finite[0], max: finite[finite.length - 1], trimmed: false };
  }
  const bounds = robustBounds(finite);
  return {
    min: bounds.min,
    max: bounds.max,
    trimmed: bounds.min !== finite[0] || bounds.max !== finite[finite.length - 1],
  };
}
