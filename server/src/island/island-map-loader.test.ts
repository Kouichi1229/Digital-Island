import { describe, expect, it } from "vitest";
import { loadIslandMap } from "./island-map-loader";

describe("loadIslandMap", () => {
  it("應載入固定的 80 × 60 島嶼地圖", () => {
    const map = loadIslandMap();

    expect(map.width).toBe(80);
    expect(map.height).toBe(60);
    expect(map.walkable).toHaveLength(60);
    expect(map.occupied).toHaveLength(60);

    for (let y = 0; y < 60; y++) {
      expect(map.walkable[y]).toHaveLength(80);
      expect(map.occupied[y]).toHaveLength(80);
    }
  });

  it("可行走格數應為 1685", () => {
    const map = loadIslandMap();

    const count = map.walkable.flat().filter(Boolean).length;

    expect(count).toBe(1685);
  });

  it("物件占位格數應為 429", () => {
    const map = loadIslandMap();

    const count = map.occupied.flat().filter(Boolean).length;

    expect(count).toBe(429);
  });

  it("walkable 與 occupied 不應重疊", () => {
    const map = loadIslandMap();

    for (let y = 0; y < map.height; y++) {
      for (let x = 0; x < map.width; x++) {
        expect(map.walkable[y][x] && map.occupied[y][x]).toBe(false);
      }
    }
  });

  it("出生點應為 (40, 30)，且可以行走", () => {
    const map = loadIslandMap();

    expect(map.spawnTile).toEqual({ x: 40, y: 30 });
    expect(map.walkable[30][40]).toBe(true);
    expect(map.occupied[30][40]).toBe(false);
  });

  it("每一格都應被正確分類", () => {
    const map = loadIslandMap();

    let neither = 0;

    for (let y = 0; y < map.height; y++) {
      for (let x = 0; x < map.width; x++) {
        const walkable = map.walkable[y][x];
        const occupied = map.occupied[y][x];

        if (!walkable && !occupied) {
          neither++;
        }
      }
    }

    expect(neither).toBe(2686);
  });
});
