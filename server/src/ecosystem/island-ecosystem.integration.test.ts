import { describe, expect, it } from "vitest";

import { loadIslandMap } from "../island/island-map-loader";
import {
  RESOURCE_TYPES,
  type EcosystemConfig,
  type EcosystemEntity,
  type ResourceType,
  type Tile,
} from "./ecosystem.types";
import { generateEcosystem } from "./generateEcosystem";

const TEST_CONFIG: EcosystemConfig = {
  maxAttempts: 20,
  resources: {
    berry_bush: {
      count: 5,
      minDistance: 3,
    },
    mango_tree: {
      count: 3,
      minDistance: 4,
    },
    banana_tree: {
      count: 3,
      minDistance: 4,
    },
    water_spring: {
      count: 2,
      minDistance: 5,
    },
  },
};

const SEED = 123456789;

const FOOD_TYPES = new Set<ResourceType>([
  "berry_bush",
  "mango_tree",
  "banana_tree",
]);

function bfsReachable(
  start: Tile,
  target: Tile,
  walkable: boolean[][],
  occupied: boolean[][],
  entities: EcosystemEntity[],
): boolean {
  const width = walkable[0].length;
  const height = walkable.length;

  const targetKey = target.y * width + target.x;

  const blocked = new Set(
    entities
      .filter(
        (entity) => entity.x !== target.x || entity.y !== target.y,
      )
      .map((entity) => entity.y * width + entity.x),
  );

  const visited = new Uint8Array(width * height);
  const queue = new Int32Array(width * height);

  const startKey = start.y * width + start.x;

  let head = 0;
  let tail = 0;

  visited[startKey] = 1;
  queue[tail++] = startKey;

  const directions = [
    [0, -1],
    [0, 1],
    [-1, 0],
    [1, 0],
  ] as const;

  while (head < tail) {
    const currentKey = queue[head++];

    if (currentKey === targetKey) {
      return true;
    }

    const x = currentKey % width;
    const y = Math.floor(currentKey / width);

    for (const [dx, dy] of directions) {
      const nextX = x + dx;
      const nextY = y + dy;

      if (
        nextX < 0 ||
        nextX >= width ||
        nextY < 0 ||
        nextY >= height
      ) {
        continue;
      }

      const nextKey = nextY * width + nextX;

      if (visited[nextKey]) {
        continue;
      }

      if (!walkable[nextY][nextX] || occupied[nextY][nextX]) {
        continue;
      }

      if (blocked.has(nextKey)) {
        continue;
      }

      visited[nextKey] = 1;
      queue[tail++] = nextKey;
    }
  }

  return false;
}

describe("Island map + ecosystem integration", () => {
  const map = loadIslandMap();

  const input = {
    seed: SEED,
    walkable: map.walkable,
    occupied: map.occupied,
    spawnTile: map.spawnTile,
    config: TEST_CONFIG,
  };

  it("應能直接使用固定島嶼地圖生成生態", () => {
    const result = generateEcosystem(input);

    expect(result.entities).toHaveLength(13);
    expect(result.seed).toBe(SEED);
    expect(result.attempts).toBeGreaterThanOrEqual(1);
    expect(result.attempts).toBeLessThanOrEqual(
      TEST_CONFIG.maxAttempts,
    );
  });

  it("每種資源的生成數量應符合設定", () => {
    const result = generateEcosystem(input);

    for (const type of RESOURCE_TYPES) {
      const count = result.entities.filter(
        (entity) => entity.type === type,
      ).length;

      expect(count).toBe(TEST_CONFIG.resources[type].count);
    }
  });

  it("所有資源都必須位於可行走且未占用的格子", () => {
    const result = generateEcosystem(input);

    for (const entity of result.entities) {
      expect(map.walkable[entity.y][entity.x]).toBe(true);
      expect(map.occupied[entity.y][entity.x]).toBe(false);

      expect(entity).not.toMatchObject(map.spawnTile);
    }
  });

  it("資源之間不得重疊，且必須符合最小間距", () => {
    const result = generateEcosystem(input);

    for (let i = 0; i < result.entities.length; i++) {
      for (let j = i + 1; j < result.entities.length; j++) {
        const a = result.entities[i];
        const b = result.entities[j];

        const dx = a.x - b.x;
        const dy = a.y - b.y;
        const distance = Math.sqrt(dx * dx + dy * dy);

        const requiredDistance = Math.max(
          TEST_CONFIG.resources[a.type].minDistance,
          TEST_CONFIG.resources[b.type].minDistance,
        );

        expect(distance).toBeGreaterThanOrEqual(requiredDistance);
      }
    }
  });

  it("相同地圖、設定與 seed 應產生完全相同的結果", () => {
    const first = generateEcosystem(input);
    const second = generateEcosystem(input);

    expect(second).toEqual(first);
  });

  it("出生點必須能抵達至少一個水源與一個食物來源", () => {
    const result = generateEcosystem(input);

    const waterEntities = result.entities.filter(
      (entity) => entity.type === "water_spring",
    );

    const foodEntities = result.entities.filter(
      (entity) => FOOD_TYPES.has(entity.type),
    );

    const reachableWater = waterEntities.some((entity) =>
      bfsReachable(
        map.spawnTile,
        entity,
        map.walkable,
        map.occupied,
        result.entities,
      ),
    );

    const reachableFood = foodEntities.some((entity) =>
      bfsReachable(
        map.spawnTile,
        entity,
        map.walkable,
        map.occupied,
        result.entities,
      ),
    );

    expect(reachableWater).toBe(true);
    expect(reachableFood).toBe(true);
  });
});
