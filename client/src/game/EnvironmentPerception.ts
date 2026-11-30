import Phaser from "phaser";

export type WaterSourceType = "freshwater" | "seawater";

export type CardinalDirection = "up" | "down" | "left" | "right";

export type BlockedObstacleType = "water" | "cliff" | "obstacle";

export type BlockedDirectionObservation = {
  direction: CardinalDirection;
  obstacleType: BlockedObstacleType;
};

export type EnvironmentTileObservation = {
  layer: string;
  tileIndex: number;
  x: number;
  y: number;
  distance: number;
  isCollidable: boolean;
  waterSource: WaterSourceType | null;
};

export type EnvironmentSnapshot = {
  centerX: number;
  centerY: number;
  radius: number;
  nearbyTiles: EnvironmentTileObservation[];
  experiences: string[];
  blockedDirections: BlockedDirectionObservation[];
  recentRegions: string[];
};

type MapLayer = Phaser.Tilemaps.TilemapLayer | Phaser.Tilemaps.TilemapGPULayer;

const FRESHWATER_TILE_GID = 125;

const FRESHWATER_TILE_COORDINATES = new Set([
  "71,22",
  "72,22",
  "70,23",
  "71,23",
  "72,23",
  "73,23",
  "71,24",
  "72,24",
]);

function identifyWaterSource(
  layerName: string,
  tileIndex: number,
  tileX: number,
  tileY: number,
): WaterSourceType | null {
  if (
    layerName === "Island_Ground" &&
    tileIndex === FRESHWATER_TILE_GID &&
    FRESHWATER_TILE_COORDINATES.has(`${tileX},${tileY}`)
  ) {
    return "freshwater";
  }

  if (layerName === "Ocean" || layerName === "Shore") {
    return "seawater";
  }

  return null;
}

export function perceiveEnvironment(
  layers: MapLayer[],
  centerX: number,
  centerY: number,
  radius = 96,
  blockedDirections: BlockedDirectionObservation[] = [],
  recentRegions: string[] = [],
): EnvironmentSnapshot {
  const nearbyTiles: EnvironmentTileObservation[] = [];

  for (const layer of layers) {
    const tiles = layer.getTilesWithinWorldXY(
      centerX - radius,
      centerY - radius,
      radius * 2,
      radius * 2,
    );

    if (!tiles) {
      continue;
    }

    for (const tile of tiles) {
      if (!tile || tile.index === -1) {
        continue;
      }

      const x = tile.getCenterX();
      const y = tile.getCenterY();

      const distance = Phaser.Math.Distance.Between(centerX, centerY, x, y);

      if (distance > radius) {
        continue;
      }

      const waterSource = identifyWaterSource(
        layer.layer.name,
        tile.index,
        tile.x,
        tile.y,
      );

      nearbyTiles.push({
        layer: layer.layer.name,
        tileIndex: tile.index,
        x,
        y,
        distance: Math.round(distance * 100) / 100,
        isCollidable: tile.isInteresting(true, false),
        waterSource,
      });
    }
  }

  return {
    centerX,
    centerY,
    radius,
    nearbyTiles,
    experiences: [],
    blockedDirections: [...blockedDirections],
    recentRegions: [...recentRegions],
  };
}
