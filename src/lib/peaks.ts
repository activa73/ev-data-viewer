/**
 * Calcule une enveloppe min/max sous forme de paires [min0, max0, min1, max1, ...]
 * pour afficher l'onde sonore sans conserver tous les échantillons.
 */
export function computePeaks(samples: Float32Array, targetPeaks: number): Float32Array {
  const length = samples.length;
  if (length === 0 || targetPeaks <= 0) return new Float32Array(0);
  const count = Math.min(targetPeaks, length);
  const bucket = length / count;
  const out = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    const start = Math.floor(i * bucket);
    const end = Math.min(length, Math.max(start + 1, Math.floor((i + 1) * bucket)));
    let min = 1;
    let max = -1;
    for (let j = start; j < end; j++) {
      const value = samples[j];
      if (value < min) min = value;
      if (value > max) max = value;
    }
    out[i * 2] = Math.max(-1, Math.min(1, min));
    out[i * 2 + 1] = Math.max(-1, Math.min(1, max));
  }
  return out;
}

/** Résolution de l'onde : ~5 ms par pic, bornée pour limiter la mémoire. */
export function targetPeakCount(durationSec: number): number {
  return Math.max(1000, Math.min(200_000, Math.round(durationSec * 200)));
}
