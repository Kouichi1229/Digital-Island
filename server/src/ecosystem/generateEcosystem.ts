import {
  MAP_HEIGHT,
  MAP_WIDTH,
  RESOURCE_TYPES,
  type EcosystemEntity,
  type EcosystemConfig,
  type GenerateEcosystemInput,
  type GenerateEcosystemResult,
  type ResourceType,
  type Tile,
} from "./ecosystem.types";

/**
 * Mulberry32 deterministic PRNG.
 *
 * 相同 seed 必定產生相同隨機序列。
 */
function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;

  return function random(): number {
    state += 0x6d2b79f5;

    let value = state;

    value = Math.imul(value ^ (value >>> 15), value | 1);

    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);

    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Derive a deterministic seed for each retry.
 *
 * 使用 unsigned 32-bit arithmetic。
 */
function deriveSeed(seed: number, attempt: number): number {
  return (seed + Math.imul(attempt, 0x9e3779b9)) >>> 0;
}

/**
 * Fisher-Yates shuffle.
 *
 * 不修改輸入陣列。
 */
function shuffle<T>(items: readonly T[], random: () => number): T[] {
  const result = [...items];

  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));

    [result[i], result[j]] = [result[j], result[i]];
  }

  return result;
}

/**
 * Validate coordinates.
 */
function isInsideMap(tile: Tile): boolean {
  return (
    Number.isInteger(tile.x) &&
    Number.isInteger(tile.y) &&
    tile.x >= 0 &&
    tile.x < MAP_WIDTH &&
    tile.y >= 0 &&
    tile.y < MAP_HEIGHT
  );
}

/**
 * Validate map dimensions and cell types.
 */
function validateMaps(walkable: boolean[][], occupied: boolean[][]): void {
  if (
    !Array.isArray(walkable) ||
    !Array.isArray(occupied) ||
    walkable.length !== MAP_HEIGHT ||
    occupied.length !== MAP_HEIGHT
  ) {
    throw new Error(`Map height must be exactly ${MAP_HEIGHT}.`);
  }

  for (let y = 0; y < MAP_HEIGHT; y++) {
    if (
      !Array.isArray(walkable[y]) ||
      !Array.isArray(occupied[y]) ||
      walkable[y].length !== MAP_WIDTH ||
      occupied[y].length !== MAP_WIDTH
    ) {
      throw new Error(`Map row ${y} must contain exactly ${MAP_WIDTH} cells.`);
    }

    for (let x = 0; x < MAP_WIDTH; x++) {
      if (
        typeof walkable[y][x] !== "boolean" ||
        typeof occupied[y][x] !== "boolean"
      ) {
        throw new Error(`Invalid map cell at (${x}, ${y}).`);
      }
    }
  }
}

/**
 * Validate ecosystem configuration.
 */
function validateConfig(config: EcosystemConfig): void {
  if (!config || typeof config !== "object") {
    throw new Error("Ecosystem config is required.");
  }

  if (!Number.isInteger(config.maxAttempts) || config.maxAttempts < 1) {
    throw new Error("maxAttempts must be a positive integer.");
  }

  if (!config.resources || typeof config.resources !== "object") {
    throw new Error("Resource configuration is required.");
  }

  for (const type of RESOURCE_TYPES) {
    const resource = config.resources[type];

    if (!resource || typeof resource !== "object") {
      throw new Error(`Missing resource configuration: ${type}.`);
    }

    if (!Number.isInteger(resource.count) || resource.count < 0) {
      throw new Error(`Invalid count for resource: ${type}.`);
    }

    if (!Number.isFinite(resource.minDistance) || resource.minDistance < 0) {
      throw new Error(`Invalid minDistance for resource: ${type}.`);
    }
  }

  const foodCount =
    config.resources.berry_bush.count +
    config.resources.mango_tree.count +
    config.resources.banana_tree.count;

  const waterCount = config.resources.water_spring.count;

  if (foodCount < 1) {
    throw new Error("At least one food resource must be configured.");
  }

  if (waterCount < 1) {
    throw new Error("At least one water resource must be configured.");
  }
}

/**
 * Check Euclidean distance between two tiles.
 */
function getDistance(a: Tile, b: Tile): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;

  return Math.sqrt(dx * dx + dy * dy);
}

/**
 * Check whether a candidate conflicts with existing entities.
 *
 * The effective minimum distance is the larger of the
 * candidate's and existing entity's configured distances.
 *
 * Same-tile overlap is always forbidden.
 */
function hasSpacingConflict(
  candidate: Tile,
  candidateType: ResourceType,
  entities: EcosystemEntity[],
  config: EcosystemConfig,
): boolean {
  const candidateDistance = config.resources[candidateType].minDistance;

  for (const entity of entities) {
    const existingDistance = config.resources[entity.type].minDistance;

    const requiredDistance = Math.max(candidateDistance, existingDistance);

    const actualDistance = getDistance(candidate, entity);

    if (actualDistance === 0 || actualDistance < requiredDistance) {
      return true;
    }
  }

  return false;
}

/**
 * Get all candidate tiles that are:
 * - walkable
 * - not occupied
 * - not the spawn tile
 */
function getCandidateTiles(
  walkable: boolean[][],
  occupied: boolean[][],
  spawnTile: Tile,
): Tile[] {
  const candidates: Tile[] = [];

  for (let y = 0; y < MAP_HEIGHT; y++) {
    for (let x = 0; x < MAP_WIDTH; x++) {
      if (!walkable[y][x]) {
        continue;
      }

      if (occupied[y][x]) {
        continue;
      }

      if (x === spawnTile.x && y === spawnTile.y) {
        continue;
      }

      candidates.push({ x, y });
    }
  }

  return candidates;
}

/**
 * Check whether a tile is reachable using BFS.
 *
 * Generated entities are treated as blocking tiles,
 * except for the resource currently being checked.
 *
 * Movement is limited to four directions.
 */
function isReachable(
  start: Tile,
  target: Tile,
  walkable: boolean[][],
  occupied: boolean[][],
  entities: EcosystemEntity[],
): boolean {
  if (!isInsideMap(start) || !isInsideMap(target)) {
    return false;
  }

  if (!walkable[start.y][start.x] || occupied[start.y][start.x]) {
    return false;
  }

  if (!walkable[target.y][target.x] || occupied[target.y][target.x]) {
    return false;
  }

  const targetKey = target.y * MAP_WIDTH + target.x;

  const blocked = new Set<number>();

  for (const entity of entities) {
    const key = entity.y * MAP_WIDTH + entity.x;

    if (key !== targetKey) {
      blocked.add(key);
    }
  }

  const visited = new Uint8Array(MAP_WIDTH * MAP_HEIGHT);

  const queue = new Int32Array(MAP_WIDTH * MAP_HEIGHT);

  let head = 0;
  let tail = 0;

  const startKey = start.y * MAP_WIDTH + start.x;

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

    const x = currentKey % MAP_WIDTH;
    const y = Math.floor(currentKey / MAP_WIDTH);

    for (const [dx, dy] of directions) {
      const nextX = x + dx;
      const nextY = y + dy;

      if (nextX < 0 || nextX >= MAP_WIDTH || nextY < 0 || nextY >= MAP_HEIGHT) {
        continue;
      }

      if (!walkable[nextY][nextX]) {
        continue;
      }

      if (occupied[nextY][nextX]) {
        continue;
      }

      const nextKey = nextY * MAP_WIDTH + nextX;

      if (visited[nextKey]) {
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

/**
 * Validate that at least one water source and one food
 * resource can be reached from spawnTile.
 */
function validateReachability(
  entities: EcosystemEntity[],
  input: GenerateEcosystemInput,
): boolean {
  const foodTypes = new Set<ResourceType>([
    "berry_bush",
    "mango_tree",
    "banana_tree",
  ]);

  const waterEntities = entities.filter(
    (entity) => entity.type === "water_spring",
  );

  const foodEntities = entities.filter((entity) => foodTypes.has(entity.type));

  const hasReachableWater = waterEntities.some((entity) =>
    isReachable(
      input.spawnTile,
      entity,
      input.walkable,
      input.occupied,
      entities,
    ),
  );

  if (!hasReachableWater) {
    return false;
  }

  const hasReachableFood = foodEntities.some((entity) =>
    isReachable(
      input.spawnTile,
      entity,
      input.walkable,
      input.occupied,
      entities,
    ),
  );

  return hasReachableFood;
}

/**
 * Generate one ecosystem attempt.
 *
 * Returns null if the attempt cannot satisfy the
 * requested resource counts.
 */
function generateAttempt(
  input: GenerateEcosystemInput,
  attemptSeed: number,
): EcosystemEntity[] | null {
  const random = createMulberry32(attemptSeed);

  const candidates = shuffle(
    getCandidateTiles(input.walkable, input.occupied, input.spawnTile),
    random,
  );

  const entities: EcosystemEntity[] = [];

  for (const type of RESOURCE_TYPES) {
    const requiredCount = input.config.resources[type].count;

    let placedCount = 0;

    for (const candidate of candidates) {
      if (placedCount >= requiredCount) {
        break;
      }

      if (hasSpacingConflict(candidate, type, entities, input.config)) {
        continue;
      }

      entities.push({
        type,
        x: candidate.x,
        y: candidate.y,
      });

      placedCount++;
    }

    if (placedCount !== requiredCount) {
      return null;
    }
  }

  return entities;
}

/**
 * Generate a deterministic static ecosystem.
 *
 * Guarantees:
 * 1. All entities are placed on walkable tiles.
 * 2. No entity overlaps an occupied tile.
 * 3. No two entities overlap.
 * 4. Configured minimum distances are respected.
 * 5. At least one water source is reachable from spawn.
 * 6. At least one food resource is reachable from spawn.
 * 7. Same seed + same input always returns the same result.
 *
 * Throws when generation fails after maxAttempts.
 *
 * Pure function:
 * - No database access.
 * - No filesystem access.
 * - No global random state.
 * - No mutation of input arguments.
 */
export function generateEcosystem(
  input: GenerateEcosystemInput,
): GenerateEcosystemResult {
  if (!input || typeof input !== "object") {
    throw new Error("GenerateEcosystem input is required.");
  }

  if (!Number.isInteger(input.seed) || !Number.isFinite(input.seed)) {
    throw new Error("Seed must be a finite integer.");
  }

  validateMaps(input.walkable, input.occupied);

  validateConfig(input.config);

  if (!isInsideMap(input.spawnTile)) {
    throw new Error("spawnTile is outside the map.");
  }

  if (!input.walkable[input.spawnTile.y][input.spawnTile.x]) {
    throw new Error("spawnTile must be walkable.");
  }

  if (input.occupied[input.spawnTile.y][input.spawnTile.x]) {
    throw new Error("spawnTile cannot be occupied.");
  }

  let lastFailure = "Unknown generation failure.";

  for (let attempt = 1; attempt <= input.config.maxAttempts; attempt++) {
    const attemptSeed = deriveSeed(input.seed, attempt - 1);

    const entities = generateAttempt(input, attemptSeed);

    if (!entities) {
      lastFailure = "Unable to place all configured resources.";

      continue;
    }

    if (!validateReachability(entities, input)) {
      lastFailure = "Water or food resources are unreachable from spawnTile.";

      continue;
    }

    return {
      seed: input.seed >>> 0,
      entities,
      attempts: attempt,
    };
  }

  throw new Error(
    [
      "Ecosystem generation failed.",
      `Seed: ${input.seed >>> 0}.`,
      `Attempts: ${input.config.maxAttempts}.`,
      `Reason: ${lastFailure}`,
    ].join(" "),
  );
}
