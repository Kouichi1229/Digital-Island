export const MAP_WIDTH = 80;
export const MAP_HEIGHT = 60;
export const TILE_SIZE = 16;

export const RESOURCE_TYPES = [
  "berry_bush",
  "mango_tree",
  "banana_tree",
  "water_spring",
] as const;

export type ResourceType = (typeof RESOURCE_TYPES)[number];

export interface Tile {
  x: number;
  y: number;
}

export interface EcosystemEntity extends Tile {
  type: ResourceType;
}

export type ResourceConfig = Record<
  ResourceType,
  {
    count: number;
    minDistance: number;
  }
>;

export interface EcosystemConfig {
  /**
   * 每種資源的生成數量與最小間距。
   */
  resources: ResourceConfig;

  /**
   * 最多嘗試生成幾次，包含第一次。
   */
  maxAttempts: number;
}

export interface GenerateEcosystemInput {
  seed: number;

  walkable: boolean[][];

  occupied: boolean[][];

  spawnTile: Tile;

  config: EcosystemConfig;
}

export interface GenerateEcosystemResult {
  seed: number;

  entities: EcosystemEntity[];

  attempts: number;
}
