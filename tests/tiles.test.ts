import { describe, expect, it } from 'vitest';
import { mercatorX, mercatorY } from '../src/lib/gpx';
import {
  WEB_MERCATOR_WORLD,
  tileZoomForScale,
  visibleTiles,
} from '../src/lib/tiles';

describe('tileZoomForScale', () => {
  it('choisit un zoom dont la tuile mesure entre 256 et 512 px', () => {
    for (const z of [0, 5, 10, 14, 18]) {
      const exact = (256 * 2 ** z) / WEB_MERCATOR_WORLD;
      expect(tileZoomForScale(exact)).toBe(z);
      expect(tileZoomForScale(exact * 1.9)).toBe(z);
      expect(tileZoomForScale(exact * 2.1)).toBe(z + 1);
    }
    expect(tileZoomForScale(0)).toBe(0);
    expect(tileZoomForScale(Number.NaN)).toBe(0);
  });
});

describe('visibleTiles', () => {
  it('place les tuiles autour du centre avec la bonne échelle', () => {
    const z = 14;
    const scale = (256 * 2 ** z) / WEB_MERCATOR_WORLD;
    const centerX = mercatorX(2.35222);
    const centerY = mercatorY(48.8566);
    const width = 512;
    const height = 256;
    const result = visibleTiles({
      width,
      height,
      centerX,
      centerY,
      originX: width / 2,
      originY: height / 2,
      scale,
    });
    expect(result.z).toBe(z);
    expect(result.tiles.length).toBeGreaterThanOrEqual(2);
    expect(result.tiles.length).toBeLessThanOrEqual(6);
    const n = 2 ** z;
    const expectedX = Math.floor(((2.35222 + 180) / 360) * n);
    const expectedY = (() => {
      const lat = (48.8566 * Math.PI) / 180;
      return Math.floor(
        ((1 - Math.log(Math.tan(lat) + 1 / Math.cos(lat)) / Math.PI) / 2) * n,
      );
    })();
    const centerTile = result.tiles.find(
      (tile) => tile.x === expectedX && tile.y === expectedY,
    );
    expect(centerTile).toBeDefined();
    expect(centerTile?.size).toBeCloseTo(256, 6);
    expect(centerTile?.screenX).toBeLessThanOrEqual(width / 2);
    expect((centerTile?.screenX ?? 0) + (centerTile?.size ?? 0)).toBeGreaterThanOrEqual(
      width / 2,
    );
    expect(centerTile?.screenY).toBeLessThanOrEqual(height / 2);
    expect((centerTile?.screenY ?? 0) + (centerTile?.size ?? 0)).toBeGreaterThanOrEqual(
      height / 2,
    );
    for (const tile of result.tiles) {
      expect(tile.x).toBeGreaterThanOrEqual(0);
      expect(tile.x).toBeLessThan(n);
      expect(tile.y).toBeGreaterThanOrEqual(0);
      expect(tile.y).toBeLessThan(n);
    }
  });

  it('adapte le zoom à la taille de tuile demandée', () => {
    const scale = (256 * 2 ** 14) / WEB_MERCATOR_WORLD;
    const base = {
      width: 512,
      height: 256,
      centerX: mercatorX(2.35222),
      centerY: mercatorY(48.8566),
      originX: 256,
      originY: 128,
      scale,
    };
    expect(visibleTiles(base).z).toBe(14);
    expect(visibleTiles({ ...base, tileSize: 128 }).z).toBe(15);
  });

  it('borne les tuiles au monde et signale la troncature', () => {
    const scale = 256 / WEB_MERCATOR_WORLD;
    const result = visibleTiles({
      width: 1024,
      height: 256,
      centerX: 0,
      centerY: 0,
      originX: 512,
      originY: 128,
      scale,
    });
    expect(result.z).toBe(0);
    expect(result.truncated).toBe(true);
    expect(result.tiles).toHaveLength(1);
    expect(result.tiles[0].x).toBe(0);
    expect(result.tiles[0].y).toBe(0);
    expect(result.tiles[0].screenX).toBeCloseTo(384, 6);
    expect(result.tiles[0].screenY).toBeCloseTo(0, 6);
    expect(result.tiles[0].size).toBeCloseTo(256, 6);
  });

  it('respecte la limite du nombre de tuiles demandé', () => {
    const scale = (256 * 2 ** 14) / WEB_MERCATOR_WORLD;
    const result = visibleTiles({
      width: 1024,
      height: 1024,
      centerX: mercatorX(2.35222),
      centerY: mercatorY(48.8566),
      originX: 512,
      originY: 512,
      scale,
      maxTiles: 3,
    });
    expect(result.tiles).toHaveLength(3);
    expect(result.truncated).toBe(true);
  });
});
