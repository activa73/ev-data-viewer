/** Calcul des tuiles Web Mercator visibles pour le fond de carte. */

export const WEB_MERCATOR_RADIUS = 6378137;
export const WEB_MERCATOR_HALF_WORLD = Math.PI * WEB_MERCATOR_RADIUS;
export const WEB_MERCATOR_WORLD = WEB_MERCATOR_HALF_WORLD * 2;
export const MIN_TILE_ZOOM = 0;
export const MAX_TILE_ZOOM = 19;

export interface TilePlacement {
  x: number;
  y: number;
  /** Position du coin supérieur gauche à l'écran (pixels CSS). */
  screenX: number;
  screenY: number;
  /** Taille d'une tuile à l'écran (pixels CSS). */
  size: number;
}

export interface VisibleTiles {
  z: number;
  tiles: TilePlacement[];
  /** Vrai si la zone visible dépasse la carte tuilée ou le nombre maximal de tuiles. */
  truncated: boolean;
}

/** Choisit un zoom de tuiles dont la taille projetée reste entre 256 et 512 px. */
export function tileZoomForScale(scale: number, tileSize = 256): number {
  if (!Number.isFinite(scale) || scale <= 0) return MIN_TILE_ZOOM;
  const ideal = Math.log2((scale * WEB_MERCATOR_WORLD) / tileSize);
  return Math.min(MAX_TILE_ZOOM, Math.max(MIN_TILE_ZOOM, Math.floor(ideal)));
}

export interface TileViewTransform {
  width: number;
  height: number;
  /** Centre de la vue en coordonnées Web Mercator (mètres). */
  centerX: number;
  centerY: number;
  /** Position écran du centre de la vue. */
  originX: number;
  originY: number;
  scale: number;
  /** Taille de tuile cible en pixels CSS (256 par défaut). */
  tileSize?: number;
  maxTiles?: number;
}

/**
 * Calcule les tuiles visibles pour une transformation donnée. Les tuiles sont
 * dessinées avec l'échelle exacte de la vue pour rester alignées avec le trajet.
 */
export function visibleTiles(view: TileViewTransform): VisibleTiles {
  const { width, height, centerX, centerY, originX, originY, scale } = view;
  const z = tileZoomForScale(scale, view.tileSize ?? 256);
  const n = 2 ** z;
  const tileSpan = WEB_MERCATOR_WORLD / n;
  const size = tileSpan * scale;
  const minWorldX = centerX - originX / scale;
  const maxWorldX = centerX + (width - originX) / scale;
  const maxWorldY = centerY + originY / scale;
  const minWorldY = centerY - (height - originY) / scale;
  let txMin = Math.floor((minWorldX + WEB_MERCATOR_HALF_WORLD) / tileSpan);
  let txMax = Math.floor((maxWorldX + WEB_MERCATOR_HALF_WORLD) / tileSpan);
  let tyMin = Math.floor((WEB_MERCATOR_HALF_WORLD - maxWorldY) / tileSpan);
  let tyMax = Math.floor((WEB_MERCATOR_HALF_WORLD - minWorldY) / tileSpan);
  let truncated = false;
  if (txMin < 0) {
    txMin = 0;
    truncated = true;
  }
  if (tyMin < 0) {
    tyMin = 0;
    truncated = true;
  }
  if (txMax >= n) {
    txMax = n - 1;
    truncated = true;
  }
  if (tyMax >= n) {
    tyMax = n - 1;
    truncated = true;
  }
  const tiles: TilePlacement[] = [];
  const maxTiles = view.maxTiles ?? 64;
  outer: for (let ty = tyMin; ty <= tyMax; ty++) {
    for (let tx = txMin; tx <= txMax; tx++) {
      const tileWorldX = -WEB_MERCATOR_HALF_WORLD + tx * tileSpan;
      const tileWorldY = WEB_MERCATOR_HALF_WORLD - ty * tileSpan;
      tiles.push({
        x: tx,
        y: ty,
        screenX: originX + (tileWorldX - centerX) * scale,
        screenY: originY - (tileWorldY - centerY) * scale,
        size,
      });
      if (tiles.length >= maxTiles) {
        truncated = true;
        break outer;
      }
    }
  }
  return { z, tiles, truncated };
}
