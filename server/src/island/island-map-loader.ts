import fs from "node:fs";
import path from "node:path";

export const MAP_WIDTH = 80;
export const MAP_HEIGHT = 60;

export interface TilePosition {
  x: number;
  y: number;
}

export interface IslandMapData {
  width: number;
  height: number;
  walkable: boolean[][];
  occupied: boolean[][];
  spawnTile: TilePosition;
}

interface TiledLayer {
  name: string;
  type: string;
  width?: number;
  height?: number;
  data?: number[];
}

interface TiledTileset {
  firstgid: number;
  tiles?: Array<{
    id: number;
    properties?: Array<{
      name: string;
      value: unknown;
    }>;
  }>;
}

interface TiledMap {
  width: number;
  height: number;
  tilewidth: number;
  tileheight: number;
  layers: TiledLayer[];
  tilesets: TiledTileset[];
}

const MAP_RELATIVE_PATH = "client/public/assets/maps/island_v2_phaser.json";

const SPAWN_TILE: TilePosition = {
  x: 40,
  y: 30,
};

// Shore GID 131 is the only non-blocking shore tile.
const WALKABLE_SHORE_GID = 131;

const REQUIRED_LAYERS = [
  "Shore",
  "Island_Ground",
  "Cliff_Details",
  "Rocks",
  "Nature",
];

function getMapPath(): string {
  const candidates = [
    path.resolve(process.cwd(), MAP_RELATIVE_PATH),
    path.resolve(process.cwd(), "..", MAP_RELATIVE_PATH),
  ];

  const mapPath = candidates.find((candidate) => fs.existsSync(candidate));

  if (!mapPath) {
    throw new Error(
      `Island map file not found. Checked:\n${candidates.join("\n")}`,
    );
  }

  return mapPath;
}

function buildBlockedGids(tilesets: TiledTileset[]): Set<number> {
  const blockedGids = new Set<number>();

  for (const tileset of tilesets) {
    for (const tile of tileset.tiles ?? []) {
      const blocked = tile.properties?.some(
        (property) => property.name === "blocked" && property.value === true,
      );

      if (blocked) {
        blockedGids.add(tileset.firstgid + tile.id);
      }
    }
  }

  return blockedGids;
}

function validateMap(map: TiledMap): void {
  if (map.width !== MAP_WIDTH || map.height !== MAP_HEIGHT) {
    throw new Error(
      `Unexpected map size: ${map.width}x${map.height}. Expected ${MAP_WIDTH}x${MAP_HEIGHT}.`,
    );
  }

  if (map.tilewidth !== 16 || map.tileheight !== 16) {
    throw new Error("Unexpected tile size. Expected 16x16.");
  }

  if (!Array.isArray(map.layers) || !Array.isArray(map.tilesets)) {
    throw new Error("Invalid Tiled map: missing layers or tilesets.");
  }
}

export function loadIslandMap(): IslandMapData {
  const mapPath = getMapPath();
  const raw = fs.readFileSync(mapPath, "utf-8");
  const map = JSON.parse(raw) as TiledMap;

  validateMap(map);

  const layerMap = new Map(map.layers.map((layer) => [layer.name, layer]));

  for (const layerName of REQUIRED_LAYERS) {
    const layer = layerMap.get(layerName);

    if (!layer || layer.type !== "tilelayer" || !layer.data) {
      throw new Error(`Missing or invalid map layer: ${layerName}`);
    }

    if (layer.data.length !== MAP_WIDTH * MAP_HEIGHT) {
      throw new Error(`Invalid tile data length: ${layerName}`);
    }
  }

  const shore = layerMap.get("Shore")!.data!;
  const ground = layerMap.get("Island_Ground")!.data!;

  const blockedGids = buildBlockedGids(map.tilesets);

  const walkable: boolean[][] = Array.from({ length: MAP_HEIGHT }, () =>
    Array<boolean>(MAP_WIDTH).fill(false),
  );

  const occupied: boolean[][] = Array.from({ length: MAP_HEIGHT }, () =>
    Array<boolean>(MAP_WIDTH).fill(false),
  );

  const obstacleLayers = REQUIRED_LAYERS.map(
    (name) => layerMap.get(name)!.data!,
  );

  const objectLayers = ["Rocks", "Nature"].map(
    (name) => layerMap.get(name)!.data!,
  );

  for (let y = 0; y < MAP_HEIGHT; y += 1) {
    for (let x = 0; x < MAP_WIDTH; x += 1) {
      const index = y * MAP_WIDTH + x;

      const hasLand =
        ground[index] !== 0 || shore[index] === WALKABLE_SHORE_GID;

      const hasBlockedTerrain = obstacleLayers.some((layer) => {
        const gid = layer[index];
        return gid !== 0 && blockedGids.has(gid);
      });

      const hasObject = objectLayers.some((layer) => layer[index] !== 0);

      occupied[y][x] = hasObject;
      walkable[y][x] = hasLand && !hasBlockedTerrain;
    }
  }

  if (
    SPAWN_TILE.x < 0 ||
    SPAWN_TILE.x >= MAP_WIDTH ||
    SPAWN_TILE.y < 0 ||
    SPAWN_TILE.y >= MAP_HEIGHT
  ) {
    throw new Error("Spawn tile is outside the map.");
  }

  if (!walkable[SPAWN_TILE.y][SPAWN_TILE.x]) {
    throw new Error("Spawn tile is not walkable.");
  }

  return {
    width: MAP_WIDTH,
    height: MAP_HEIGHT,
    walkable,
    occupied,
    spawnTile: { ...SPAWN_TILE },
  };
}
