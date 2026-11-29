import { describe, it, expect } from "vitest";

import {
  MAP_HEIGHT,
  MAP_WIDTH,
  type EcosystemConfig,
  type GenerateEcosystemInput,
  type ResourceType,
  type Tile,
} from "./ecosystem.types";

import { generateEcosystem } from "./generateEcosystem";

/**
 * Test configuration.
 *
 * 數量與間距全部由 config 控制。
 */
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

/**
 * Build a completely walkable test map.
 */
function createWalkableMap(): boolean[][] {
  return Array.from({ length: MAP_HEIGHT }, () =>
    Array<boolean>(MAP_WIDTH).fill(true),
  );
}

/**
 * Build an empty occupied map.
 */
function createOccupiedMap(): boolean[][] {
  return Array.from({ length: MAP_HEIGHT }, () =>
    Array<boolean>(MAP_WIDTH).fill(false),
  );
}

/**
 * Create standard test input.
 */
function createInput(
  overrides: Partial<GenerateEcosystemInput> = {},
): GenerateEcosystemInput {
  return {
    seed: 123456789,

    walkable: createWalkableMap(),

    occupied: createOccupiedMap(),

    spawnTile: {
      x: 40,
      y: 30,
    },

    config: TEST_CONFIG,

    ...overrides,
  };
}

/**
 * Independent BFS implementation for testing.
 *
 * Generated entities block movement except the target.
 */
function bfsReachable(
  start: Tile,
  target: Tile,
  walkable: boolean[][],
  occupied: boolean[][],
  blockedTiles: Tile[],
): boolean {
  const queue: Tile[] = [start];

  const visited = new Set<string>();

  const blocked = new Set(
    blockedTiles
      .filter((tile) => tile.x !== target.x || tile.y !== target.y)
      .map((tile) => `${tile.x},${tile.y}`),
  );

  const directions = [
    [0, -1],
    [0, 1],
    [-1, 0],
    [1, 0],
  ];

  visited.add(`${start.x},${start.y}`);

  let head = 0;

  while (head < queue.length) {
    const current = queue[head++];

    if (current.x === target.x && current.y === target.y) {
      return true;
    }

    for (const [dx, dy] of directions) {
      const x = current.x + dx;
      const y = current.y + dy;

      if (x < 0 || x >= MAP_WIDTH || y < 0 || y >= MAP_HEIGHT) {
        continue;
      }

      const key = `${x},${y}`;

      if (visited.has(key)) {
        continue;
      }

      if (!walkable[y][x] || occupied[y][x]) {
        continue;
      }

      if (blocked.has(key)) {
        continue;
      }

      visited.add(key);
      queue.push({ x, y });
    }
  }

  return false;
}

const FOOD_TYPES = new Set<ResourceType>([
  "berry_bush",
  "mango_tree",
  "banana_tree",
]);

describe("generateEcosystem", () => {
  it("should generate identical results with the same seed", () => {
    const input = createInput();

    const first = generateEcosystem(input);

    const second = generateEcosystem(input);

    expect(first).toEqual(second);

    expect(first.seed).toBe(input.seed);

    expect(first.attempts).toBe(second.attempts);
  });

  it("should place every resource on walkable tiles", () => {
    const input = createInput();

    const result = generateEcosystem(input);

    expect(result.entities.length).toBeGreaterThan(0);

    for (const entity of result.entities) {
      expect(input.walkable[entity.y][entity.x]).toBe(true);
    }
  });

  it("should never overlap occupied tiles or other entities", () => {
    const input = createInput();

    // Add existing occupied tiles.
    input.occupied[10][10] = true;
    input.occupied[10][11] = true;
    input.occupied[11][10] = true;

    const result = generateEcosystem(input);

    const positions = new Set<string>();

    for (const entity of result.entities) {
      const key = `${entity.x},${entity.y}`;

      // No overlapping entities.
      expect(positions.has(key)).toBe(false);

      positions.add(key);

      // No occupied tile.
      expect(input.occupied[entity.y][entity.x]).toBe(false);

      // Minimum distance.
      for (const other of result.entities) {
        if (entity === other) {
          continue;
        }

        const dx = entity.x - other.x;
        const dy = entity.y - other.y;

        const distance = Math.sqrt(dx * dx + dy * dy);

        const requiredDistance = Math.max(
          input.config.resources[entity.type].minDistance,
          input.config.resources[other.type].minDistance,
        );

        expect(distance).toBeGreaterThanOrEqual(requiredDistance);
      }
    }
  });

  it("should guarantee BFS reachability to at least one water source and one food resource", () => {
    const input = createInput();

    const result = generateEcosystem(input);

    const waterEntities = result.entities.filter(
      (entity) => entity.type === "water_spring",
    );

    const foodEntities = result.entities.filter((entity) =>
      FOOD_TYPES.has(entity.type),
    );

    expect(waterEntities.length).toBeGreaterThan(0);

    expect(foodEntities.length).toBeGreaterThan(0);

    const blockedTiles = result.entities;

    const reachableWater = waterEntities.some((entity) =>
      bfsReachable(
        input.spawnTile,
        entity,
        input.walkable,
        input.occupied,
        blockedTiles,
      ),
    );

    const reachableFood = foodEntities.some((entity) =>
      bfsReachable(
        input.spawnTile,
        entity,
        input.walkable,
        input.occupied,
        blockedTiles,
      ),
    );

    expect(reachableWater).toBe(true);

    expect(reachableFood).toBe(true);
  });

  it("should throw when resource placement is impossible", () => {
    const walkable = createWalkableMap();

    // Only spawn tile is walkable.
    // Every other tile is impossible to use.
    for (let y = 0; y < MAP_HEIGHT; y++) {
      for (let x = 0; x < MAP_WIDTH; x++) {
        walkable[y][x] = false;
      }
    }

    walkable[30][40] = true;

    const input = createInput({
      walkable,

      config: {
        ...TEST_CONFIG,
        maxAttempts: 3,
      },
    });

    expect(() => {
      generateEcosystem(input);
    }).toThrow(/Ecosystem generation failed/);
  });
});
