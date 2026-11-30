import Phaser from "phaser";
import { gameClock } from "../GameClock";
import {
  perceiveEnvironment,
  type EnvironmentSnapshot,
  type BlockedDirectionObservation,
  type BlockedObstacleType,
  type CardinalDirection,
} from "../EnvironmentPerception";
import { recordEnvironment } from "../EnvironmentRecorder";
import { recordCollision } from "../EnvironmentRecorder";
import { recordUpdateDiagnostic } from "../DiagnosticsRecorder";
import { ResourceManager } from "../ResourceManager";

export type LumiDirection = "up" | "down" | "left" | "right";

export type LumiNeedsSnapshot = {
  hunger: number;
  thirst: number;
  warning: string;
};

export type LumiDeath = {
  reason: "hunger" | "thirst";
  survivalMinutes: number;
  message: string;
};

export type LumiSnapshot = {
  x: number;
  y: number;
  direction: LumiDirection;
  isMoving: boolean;
  gameTime: string;
  environment: EnvironmentSnapshot;
  needs: LumiNeedsSnapshot;
  resources: import("../ResourceManager").IslandResource[];
};

export type LumiActionExecution = {
  actionId: string;
  action: "move_up" | "move_down" | "move_left" | "move_right" | "stop";
  durationSeconds: number;
};

const MIN_ACTION_DURATION_SECONDS = 1;
const MAX_ACTION_DURATION_SECONDS = 5;

const DIRECTIONS = ["down", "up", "left", "right"] as const;

const TILE_SIZE = 16;

const DAILY_REPLENISHMENT_MINUTE = 6 * 60;

// 淡水池：Terrain_Grass 本地 Tile ID 0。
// 對應地圖中的 Island_Ground 圖層座標。
const FRESHWATER_TILE_COORDINATES = [
  { x: 71, y: 22 },
  { x: 72, y: 22 },
  { x: 70, y: 23 },
  { x: 71, y: 23 },
  { x: 72, y: 23 },
  { x: 73, y: 23 },
  { x: 71, y: 24 },
  { x: 72, y: 24 },
] as const;

const FRESHWATER_INTERACTION_DISTANCE = 24;
const INTERACTION_COOLDOWN_MS = 15_000;
const MAX_RECENT_EXPERIENCES = 5;

const TILESETS = [
  {
    name: "Nature_CoconutTrees — CoconutTrees",
    key: "coconut-trees",
    path: "assets/tilesets/miniworld/MiniWorldSprites/Nature/CoconutTrees.png",
  },
  {
    name: "Nature_PineTrees — PineTrees",
    key: "pine-trees",
    path: "assets/tilesets/miniworld/MiniWorldSprites/Nature/PineTrees.png",
  },
  {
    name: "Nature_Rocks — Rocks",
    key: "nature-rocks",
    path: "assets/tilesets/miniworld/MiniWorldSprites/Nature/Rocks.png",
  },
  {
    name: "Nature_Trees — Trees",
    key: "nature-trees",
    path: "assets/tilesets/miniworld/MiniWorldSprites/Nature/Trees.png",
  },
  {
    name: "Terrain_Cliff",
    key: "terrain-cliff",
    path: "assets/tilesets/miniworld/MiniWorldSprites/Ground/Cliff.png",
  },
  {
    name: "Terrain_CliffWater",
    key: "terrain-cliff-water",
    path: "assets/tilesets/miniworld/MiniWorldSprites/Ground/Cliff-Water.png",
  },
  {
    name: "Terrain_DeadGrass",
    key: "terrain-dead-grass",
    path: "assets/tilesets/miniworld/MiniWorldSprites/Ground/DeadGrass.png",
  },
  {
    name: "Terrain_Grass",
    key: "terrain-grass",
    path: "assets/tilesets/miniworld/MiniWorldSprites/Ground/Grass.png",
  },
  {
    name: "Terrain_Shore",
    key: "terrain-shore",
    path: "assets/tilesets/miniworld/MiniWorldSprites/Ground/Shore.png",
  },
  {
    name: "Terrain_TexturedGrass",
    key: "terrain-textured-grass",
    path: "assets/tilesets/miniworld/MiniWorldSprites/Ground/TexturedGrass.png",
  },
  {
    name: "Terrain_Winter",
    key: "terrain-winter",
    path: "assets/tilesets/miniworld/MiniWorldSprites/Ground/Winter.png",
  },
];

const LAYERS = [
  "Ocean",
  "Shore",
  "Island_Ground",
  "Cliff_Details",
  "Rocks",
  "Nature",
];

type LightingKeyframe = {
  minute: number;
  color: number;
  alpha: number;
};

const LIGHTING_KEYFRAMES: LightingKeyframe[] = [
  { minute: 0, color: 0x17284b, alpha: 0.38 },
  { minute: 330, color: 0x17284b, alpha: 0.38 },
  { minute: 360, color: 0xf6d99b, alpha: 0.16 },
  { minute: 540, color: 0xffffff, alpha: 0 },
  { minute: 990, color: 0xffffff, alpha: 0 },
  { minute: 1020, color: 0xd58a65, alpha: 0.18 },
  { minute: 1140, color: 0x263653, alpha: 0.4 },
  { minute: 1440, color: 0x17284b, alpha: 0.38 },
];

function interpolateColor(start: number, end: number, t: number) {
  const r1 = (start >> 16) & 0xff;
  const g1 = (start >> 8) & 0xff;
  const b1 = start & 0xff;

  const r2 = (end >> 16) & 0xff;
  const g2 = (end >> 8) & 0xff;
  const b2 = end & 0xff;

  const r = Math.round(r1 + (r2 - r1) * t);
  const g = Math.round(g1 + (g2 - g1) * t);
  const b = Math.round(b1 + (b2 - b1) * t);

  return (r << 16) | (g << 8) | b;
}

function getLighting(totalMinutes: number) {
  const index = LIGHTING_KEYFRAMES.findIndex(
    (frame, i) =>
      i < LIGHTING_KEYFRAMES.length - 1 &&
      totalMinutes >= frame.minute &&
      totalMinutes < LIGHTING_KEYFRAMES[i + 1].minute,
  );

  const current = LIGHTING_KEYFRAMES[index];
  const next = LIGHTING_KEYFRAMES[index + 1];

  const progress =
    (totalMinutes - current.minute) / (next.minute - current.minute);

  return {
    color: interpolateColor(current.color, next.color, progress),
    alpha: current.alpha + (next.alpha - current.alpha) * progress,
  };
}

export class IslandScene extends Phaser.Scene {
  private lightOverlay!: Phaser.GameObjects.Graphics;

  private lumi!: Phaser.Physics.Arcade.Sprite;

  private mapLayers: (
    | Phaser.Tilemaps.TilemapLayer
    | Phaser.Tilemaps.TilemapGPULayer
  )[] = [];

  private lumiDirection: LumiDirection = "down";

  private lastSnapshotTime = 0;
  private lastEnvironmentRecordTime = 0;

  private recordedCollisionTiles = new Set<string>();

  // 最近實際碰撞而無法通行的方向。
  private recentBlockedDirections: Array<
    BlockedDirectionObservation & {
      recordedAt: number;
    }
  > = [];

  // 最近五次停留的區域。
  private recentExplorationRegions: string[] = [];

  private currentExplorationRegion: string | null = null;
  private currentExplorationRegionSince = 0;
  private currentExplorationRegionRecorded = false;

  private activeAction: LumiActionExecution | null = null;

  private actionElapsedMs = 0;

  private lastActionUpdateTime: number | null = null;

  private visibilityHandler?: () => void;
  private resourceManager!: ResourceManager;

  // 遊戲時間每日資源補給追蹤。
  private lastObservedGameMinute = 0;
  private gameDay = 0;
  private lastReplenishedGameDay = 0;

  // 生存狀態
  private hunger = 100;
  private thirst = 100;

  private isDead = false;
  private survivalStartedAt = 0;
  private lastNeedsUpdateAt = 0;

  private hungerElapsedMs = 0;
  private thirstElapsedMs = 0;

  private readonly HUNGER_INTERVAL = 90_000;
  private readonly THIRST_INTERVAL = 45_000;

  // 淡水池與肉田各自獨立計算冷卻時間。
  private lastFreshwaterInteractionAt = 0;
  private lastMeatFarmInteractionAt = 0;

  // 最近的互動經歷，會隨環境快照傳送。
  private recentExperiences: string[] = [];

  constructor() {
    super("IslandScene");
  }

  preload() {
    this.load.tilemapTiledJSON(
      "island-map",
      "assets/maps/island_v2_phaser.json",
    );

    for (const tileset of TILESETS) {
      this.load.image(tileset.key, tileset.path);
    }

    this.load.image(
      "meat-farm-seedling",
      "assets/food/meat-farm/stage_1_seedling.png",
    );

    this.load.image(
      "meat-farm-growing",
      "assets/food/meat-farm/stage_2_growing.png",
    );

    this.load.image(
      "meat-farm-mature",
      "assets/food/meat-farm/stage_3_mature.png",
    );

    this.load.image(
      "meat-farm-harvested",
      "assets/food/meat-farm/stage_4_harvested.png",
    );

    // Resource sprites
    this.load.image("resource_fruit", "assets/ecosystem/food/09_berry_red.png");

    for (const direction of DIRECTIONS) {
      for (let i = 0; i < 4; i++) {
        const key = `lumi-${direction}-${i}`;

        this.load.image(
          key,
          `assets/creatures/lumi/frames/walk-${direction}/frame-${String(i).padStart(2, "0")}.png`,
        );
      }
    }
  }

  create() {
    // 使用現實時間作為 Lumi 的生存時間基準。
    this.survivalStartedAt = Date.now();
    this.lastNeedsUpdateAt = this.survivalStartedAt;

    // 記錄初始遊戲時間，避免開局 06:00 被誤判成新一天。
    this.lastObservedGameMinute = gameClock.getSnapshot().totalMinutes;
    this.gameDay = 0;
    this.lastReplenishedGameDay = 0;

    const map = this.make.tilemap({ key: "island-map" });

    const tilesets = TILESETS.map(({ name, key }) => {
      const tileset = map.addTilesetImage(name, key);

      if (!tileset) {
        throw new Error(`Failed to load tileset: ${name}`);
      }

      return tileset;
    });

    this.mapLayers = LAYERS.map((layerName) => {
      const layer = map.createLayer(layerName, tilesets, 0, 0);

      if (!layer) {
        throw new Error(`Failed to create map layer: ${layerName}`);
      }

      layer.setCollisionByProperty({ blocked: true });

      return layer;
    });

    console.log(
      "Map Layer Types:",
      this.mapLayers.map((layer) => ({
        name: layer.layer.name,
        type: layer.constructor.name,
      })),
    );

    for (const direction of DIRECTIONS) {
      this.anims.create({
        key: `lumi-walk-${direction}`,
        frames: Array.from({ length: 4 }, (_, i) => ({
          key: `lumi-${direction}-${i}`,
        })),
        frameRate: 6,
        repeat: -1,
      });
    }

    const meatFarm = this.add.image(528, 480, "meat-farm-mature");

    meatFarm.setOrigin(0.5, 1);
    meatFarm.setScale(0.075);
    meatFarm.setDepth(9);

    this.physics.add.existing(meatFarm, true);

    this.lumi = this.physics.add.sprite(640, 480, "lumi-down-0");

    this.lumi.setOrigin(0.5, 1);
    this.lumi.setScale(0.375);
    this.lumi.setDepth(10);

    const body = this.lumi.body as Phaser.Physics.Arcade.Body;

    body.onCollide = true;

    body.setSize(32, 20);
    body.setOffset(24, 58);
    body.setCollideWorldBounds(true);

    for (const layer of this.mapLayers) {
      this.physics.add.collider(this.lumi, layer);
    }

    this.physics.world.on(
      "tilecollide",
      (
        gameObject: Phaser.GameObjects.GameObject,
        tile: Phaser.Tilemaps.Tile,
        _body: Phaser.Physics.Arcade.Body,
      ) => {
        if (gameObject !== this.lumi) {
          return;
        }

        // 即使這個碰撞位置以前記錄過，也要更新受阻方向。
        this.recordBlockedDirection(tile);

        const collisionKey = `${tile.layer.name}:${tile.x}:${tile.y}:${tile.index}`;

        if (this.recordedCollisionTiles.has(collisionKey)) {
          return;
        }

        this.recordedCollisionTiles.add(collisionKey);

        recordCollision({
          timestamp: new Date().toISOString(),
          gameTime: gameClock.getSnapshot().formattedTime,
          lumiX: this.lumi.x,
          lumiY: this.lumi.y,
          targetType: "tile",
          layer: tile.layer.name,
          tileIndex: tile.index,
          targetX: tile.getCenterX(),
          targetY: tile.getCenterY(),
        });
      },
    );

    // 碰到肉田時採集並食用。
    this.physics.add.collider(this.lumi, meatFarm, () => {
      this.handleMeatFarmInteraction();
    });

    // 初始化島嶼資源生成系統。
    this.resourceManager = new ResourceManager(this, this.mapLayers);

    void this.resourceManager.start();

    // 初始保持靜止，不播放走路動畫。
    this.lumi.setTexture("lumi-down-0");

    console.log("DigitalIsland V2 map loaded!");
    console.log("Lumi initialized!");
    console.log("Map dimensions:", map.width, "x", map.height);

    this.lightOverlay = this.add.graphics();
    this.lightOverlay.setScrollFactor(0);
    this.lightOverlay.setDepth(1000);

    // 背景分頁時暫停移動與行動計時。
    this.visibilityHandler = () => {
      if (document.visibilityState === "hidden") {
        this.lumi.setVelocity(0, 0);
        this.lastActionUpdateTime = null;
        return;
      }

      if (this.activeAction) {
        this.lastActionUpdateTime = performance.now();
        this.applyActiveActionMovement();
      }
    };

    document.addEventListener("visibilitychange", this.visibilityHandler);

    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.resourceManager?.destroy();

      if (this.visibilityHandler) {
        document.removeEventListener(
          "visibilitychange",
          this.visibilityHandler,
        );
      }

      this.lumi.setVelocity(0, 0);
      this.activeAction = null;
      this.lastActionUpdateTime = null;
    });

    this.updateLighting();

    // 通知 GameCanvas：Lumi 與遊戲環境已完成初始化。
    this.events.emit("lumi-ready");
  }

  /**
   * 記錄 Lumi 最近發生的互動經歷。
   */
  private addExperience(experience: string): void {
    this.recentExperiences.push(experience);

    if (this.recentExperiences.length > MAX_RECENT_EXPERIENCES) {
      this.recentExperiences.shift();
    }

    console.log("[Lumi Experience]", experience);

    this.events.emit("lumi-experience", experience);
  }

  /**
   * 判斷遊戲時間是否進入新的一天早上 06:00。
   *
   * GameClock 的 getSnapshot().totalMinutes 是一天內的分鐘數，
   * 因此透過時間從午夜跨日（數值變小）來累加遊戲天數。
   *
   * 只有從 06:00 之前跨到 06:00 或之後，
   * 且該遊戲日尚未補給時，才執行每日資源補給。
   */
  private updateDailyResourceReplenishment(): void {
    const currentGameMinute = gameClock.getSnapshot().totalMinutes;
    const previousGameMinute = this.lastObservedGameMinute;

    // 遊戲時間從午夜跨日。
    if (currentGameMinute < previousGameMinute) {
      this.gameDay++;

      console.log(`[GameClock] New game day: ${this.gameDay}`);
    }

    const enteredMorning =
      previousGameMinute < DAILY_REPLENISHMENT_MINUTE &&
      currentGameMinute >= DAILY_REPLENISHMENT_MINUTE;

    this.lastObservedGameMinute = currentGameMinute;

    if (!enteredMorning) {
      return;
    }

    // 防止同一個遊戲日重複觸發。
    if (this.lastReplenishedGameDay === this.gameDay) {
      return;
    }

    this.lastReplenishedGameDay = this.gameDay;

    console.log(
      `[Resources] Daily replenishment triggered on game day ${this.gameDay}.`,
    );

    if (!this.resourceManager) {
      console.warn(
        "[Resources] Daily replenishment skipped: ResourceManager is not ready.",
      );
      return;
    }

    void this.resourceManager.replenishDailyResources();
  }

  /**
   * 判斷 Lumi 是否接近淡水池。
   *
   * 淡水池位於 Island_Ground 圖層，
   * 只檢查指定的 8 個地圖座標，不把 Ocean 或 Shore 當成淡水。
   */
  private isNearFreshwater(): boolean {
    if (!this.lumi?.body) {
      return false;
    }

    const body = this.lumi.body as Phaser.Physics.Arcade.Body;

    const freshwaterLayer = this.mapLayers.find(
      (layer) => layer.layer.name === "Island_Ground",
    );

    if (!freshwaterLayer) {
      return false;
    }

    const centerX = body.center.x;
    const centerY = body.center.y;

    for (const coordinate of FRESHWATER_TILE_COORDINATES) {
      const tile = freshwaterLayer.getTileAt(coordinate.x, coordinate.y);

      if (!tile || tile.index === -1) {
        continue;
      }

      const tileCenterX = (coordinate.x + 0.5) * TILE_SIZE;
      const tileCenterY = (coordinate.y + 0.5) * TILE_SIZE;

      const distance = Phaser.Math.Distance.Between(
        centerX,
        centerY,
        tileCenterX,
        tileCenterY,
      );

      if (distance <= FRESHWATER_INTERACTION_DISTANCE) {
        return true;
      }
    }

    return false;
  }

  /**
   * Lumi 接近淡水池時自動喝水。
   * 每次恢復 40 點口渴值，冷卻 15 秒。
   */
  private handleFreshwaterInteraction(): void {
    if (this.isDead) {
      return;
    }

    const now = Date.now();

    if (now - this.lastFreshwaterInteractionAt < INTERACTION_COOLDOWN_MS) {
      return;
    }

    this.lastFreshwaterInteractionAt = now;

    this.restoreNeeds(0, 40);

    const experience = "喝到了清涼的淡水";

    this.addExperience(experience);

    this.events.emit("lumi-freshwater-drunk", {
      thirst: this.thirst,
      experience,
    });
  }

  /**
   * Lumi 碰到肉田時採集並吃掉肉。
   * 飢餓值 +45、口渴值 +5，冷卻 15 秒。
   */
  private handleMeatFarmInteraction(): void {
    if (this.isDead) {
      return;
    }

    const now = Date.now();

    if (now - this.lastMeatFarmInteractionAt < INTERACTION_COOLDOWN_MS) {
      return;
    }

    this.lastMeatFarmInteractionAt = now;

    this.restoreNeeds(45, 5);

    const experience = "我剛在肉田吃到一塊肉";

    this.addExperience(experience);

    this.events.emit("lumi-meat-farm-eaten", {
      hunger: this.hunger,
      thirst: this.thirst,
      experience,
    });
  }

  /**
   * 由 GameCanvas 呼叫，讓 Phaser 執行 Backend 核准的行動。
   */
  startLumiAction(action: LumiActionExecution): void {
    if (this.isDead) {
      return;
    }

    if (this.activeAction !== null) {
      throw new Error("Lumi is already executing an action");
    }

    if (
      typeof action.actionId !== "string" ||
      action.actionId.length === 0 ||
      !Number.isFinite(action.durationSeconds) ||
      action.durationSeconds < MIN_ACTION_DURATION_SECONDS ||
      action.durationSeconds > MAX_ACTION_DURATION_SECONDS
    ) {
      throw new Error("Invalid Lumi action execution data");
    }

    const validActions = [
      "move_up",
      "move_down",
      "move_left",
      "move_right",
      "stop",
    ];

    if (!validActions.includes(action.action)) {
      throw new Error("Invalid Lumi action type");
    }

    this.activeAction = action;
    this.actionElapsedMs = 0;

    this.lastActionUpdateTime =
      document.visibilityState === "visible" ? performance.now() : null;

    this.applyActiveActionMovement();
  }

  /**
   * 根據目前行動設定 Lumi 的速度與動畫。
   */
  private applyActiveActionMovement(): void {
    if (!this.activeAction || !this.lumi || this.isDead) {
      return;
    }

    if (document.visibilityState === "hidden") {
      this.lumi.setVelocity(0, 0);
      return;
    }

    const speed = 100;

    switch (this.activeAction.action) {
      case "move_up":
        this.lumiDirection = "up";
        this.lumi.setVelocity(0, -speed);
        break;

      case "move_down":
        this.lumiDirection = "down";
        this.lumi.setVelocity(0, speed);
        break;

      case "move_left":
        this.lumiDirection = "left";
        this.lumi.setVelocity(-speed, 0);
        break;

      case "move_right":
        this.lumiDirection = "right";
        this.lumi.setVelocity(speed, 0);
        break;

      case "stop":
        this.lumi.setVelocity(0, 0);
        this.lumi.anims.stop();
        this.lumi.setTexture(`lumi-${this.lumiDirection}-0`);
        return;
    }

    this.lumi.play(`lumi-walk-${this.lumiDirection}`, true);
  }

  /**
   * 行動時間結束後停止 Lumi，並回報 actionId。
   */
  private finishLumiAction(): void {
    if (!this.activeAction) {
      return;
    }

    const actionId = this.activeAction.actionId;

    this.lumi.setVelocity(0, 0);
    this.lumi.anims.stop();
    this.lumi.setTexture(`lumi-${this.lumiDirection}-0`);

    this.activeAction = null;
    this.actionElapsedMs = 0;
    this.lastActionUpdateTime = null;

    this.events.emit("lumi-action-completed", actionId);
  }

  /**
   * 取得目前正在執行的移動方向。
   */
  private getActiveMovementDirection(): CardinalDirection | null {
    if (!this.activeAction) {
      return null;
    }

    switch (this.activeAction.action) {
      case "move_up":
        return "up";

      case "move_down":
        return "down";

      case "move_left":
        return "left";

      case "move_right":
        return "right";

      case "stop":
        return null;
    }
  }

  /**
   * 記錄 Lumi 實際碰撞而無法通行的方向。
   *
   * 只記錄正在執行的移動方向，不根據附近地形猜測。
   */
  private recordBlockedDirection(tile: Phaser.Tilemaps.Tile): void {
    const direction = this.getActiveMovementDirection();

    if (!direction) {
      return;
    }

    const layerName = tile.layer.name;

    let obstacleType: BlockedObstacleType = "obstacle";

    if (layerName === "Ocean" || layerName === "Shore") {
      obstacleType = "water";
    } else if (
      layerName.toLowerCase().includes("cliff") ||
      layerName.toLowerCase().includes("rock")
    ) {
      obstacleType = "cliff";
    }

    // 同一方向只保留最近一次碰撞結果。
    this.recentBlockedDirections = this.recentBlockedDirections.filter(
      (item) => item.direction !== direction,
    );

    this.recentBlockedDirections.push({
      direction,
      obstacleType,
      recordedAt: Date.now(),
    });
  }

  /**
   * 只保留最近 8 秒內發生的碰撞。
   */
  private getRecentBlockedDirections(): BlockedDirectionObservation[] {
    const now = Date.now();

    this.recentBlockedDirections = this.recentBlockedDirections.filter(
      (item) => now - item.recordedAt <= 8_000,
    );

    return this.recentBlockedDirections.map(({ direction, obstacleType }) => ({
      direction,
      obstacleType,
    }));
  }

  /**
   * 將世界座標轉換成粗略區域。
   *
   * 只用於 Lumi 自己的探索記憶，
   * 不會把座標交給 AI。
   */
  private getExplorationRegion(x: number, y: number): string {
    if (y >= 640) {
      if (x < 426) {
        return "島的南半部偏西側";
      }

      if (x > 854) {
        return "島的南半部偏東側";
      }

      return "島的南半部";
    }

    if (y <= 320) {
      if (x < 426) {
        return "島的北半部偏西側";
      }

      if (x > 854) {
        return "島的北半部偏東側";
      }

      return "島的北半部";
    }

    if (x < 426) {
      return "島的西側";
    }

    if (x > 854) {
      return "島的東側";
    }

    return "島的中央地帶";
  }

  /**
   * Lumi 在同一個區域停留至少 5 秒，
   * 才將該區域記錄為一次停留。
   *
   * 最多保留最近五次。
   */
  private updateExplorationHistory(): void {
    if (!this.lumi) {
      return;
    }

    const now = Date.now();

    const region = this.getExplorationRegion(this.lumi.x, this.lumi.y);

    if (region !== this.currentExplorationRegion) {
      this.currentExplorationRegion = region;
      this.currentExplorationRegionSince = now;
      this.currentExplorationRegionRecorded = false;
      return;
    }

    if (this.currentExplorationRegionRecorded) {
      return;
    }

    if (now - this.currentExplorationRegionSince < 5_000) {
      return;
    }

    this.recentExplorationRegions.push(region);

    if (this.recentExplorationRegions.length > 5) {
      this.recentExplorationRegions.shift();
    }

    this.currentExplorationRegionRecorded = true;

    console.log("[Lumi Exploration Memory]", this.recentExplorationRegions);
  }

  /**
   * 取得 Lumi 目前狀態快照。
   */
  getLumiSnapshot(): LumiSnapshot | null {
    if (!this.lumi || !this.lumi.body) {
      return null;
    }

    const body = this.lumi.body as Phaser.Physics.Arcade.Body;
    const gameTime = gameClock.getSnapshot();

    this.updateExplorationHistory();

    const environment = {
      ...perceiveEnvironment(
        this.mapLayers,
        this.lumi.x,
        this.lumi.y,
        96,
        this.getRecentBlockedDirections(),
        this.recentExplorationRegions,
      ),
      experiences: [...this.recentExperiences],
    };

    const now = this.time.now;

    if (now - this.lastEnvironmentRecordTime >= 1000) {
      this.lastEnvironmentRecordTime = now;

      recordEnvironment(
        {
          x: this.lumi.x,
          y: this.lumi.y,
          direction: this.lumiDirection,
          isMoving: body.velocity.lengthSq() > 0,
          gameTime: gameTime.formattedTime,
        },
        environment,
      );
    }

    return {
      x: this.lumi.x,
      y: this.lumi.y,
      direction: this.lumiDirection,
      isMoving: body.velocity.lengthSq() > 0,
      gameTime: gameTime.formattedTime,
      environment,
      needs: this.getNeedsSnapshot(),
      resources: this.resourceManager?.getResources() ?? [],
    };
  }

  update() {
    recordUpdateDiagnostic();

    gameClock.advanceTo();

    // 每當遊戲時間進入新的一天 06:00，執行一次資源補給。
    this.updateDailyResourceReplenishment();

    this.updateLighting();

    // 使用現實時間計算生存狀態。
    this.updateNeeds();

    // 死亡後不再採集、移動或執行其他行動。
    if (this.isDead) {
      return;
    }

    // Lumi 接近淡水池時自動喝水。
    if (this.isNearFreshwater()) {
      this.handleFreshwaterInteraction();
    }

    // Lumi 靠近動態資源時，自動採集。
    if (this.resourceManager && this.lumi?.body) {
      const body = this.lumi.body as Phaser.Physics.Arcade.Body;

      const collectedResource = this.resourceManager.collectNearestResource(
        body.center.x,
        body.center.y,
        28,
      );

      if (collectedResource) {
        console.log(
          `[Lumi] Collected ${collectedResource.type}:`,
          collectedResource.id,
        );

        // 只有紅莓等食物能恢復生存狀態。
        if (collectedResource.type === "fruit") {
          this.restoreNeeds(30, 25);

          this.addExperience("我採集並吃掉了一顆紅莓");

          console.log("[Lumi] Ate a berry.");
        }

        this.events.emit("lumi-resource-collected", collectedResource);
      }
    }

    // 只計算瀏覽器前景期間實際經過的時間。
    if (this.activeAction && document.visibilityState === "visible") {
      const now = performance.now();

      if (this.lastActionUpdateTime !== null) {
        const elapsed = Math.max(0, now - this.lastActionUpdateTime);

        this.actionElapsedMs += elapsed;
      }

      this.lastActionUpdateTime = now;

      if (this.actionElapsedMs >= this.activeAction.durationSeconds * 1000) {
        this.finishLumiAction();
      }
    }

    const now = this.time.now;

    if (now - this.lastSnapshotTime >= 200) {
      this.lastSnapshotTime = now;

      const snapshot = this.getLumiSnapshot();

      if (snapshot) {
        this.events.emit("lumi-snapshot", snapshot);
      }
    }
  }

  /**
   * 取得目前飢餓與口渴狀態。
   */
  private getNeedsSnapshot(): LumiNeedsSnapshot {
    const warnings: string[] = [];

    if (this.hunger < 60) {
      warnings.push("狀態警告：你開始感到飢餓，請優先尋找食物。");
    }

    if (this.thirst < 60) {
      warnings.push("狀態警告：你開始感到口渴，請優先尋找淡水池。");
    }

    return {
      hunger: this.hunger,
      thirst: this.thirst,
      warning: warnings.join(" "),
    };
  }

  /**
   * 食用食物或飲水後恢復狀態。
   */
  private restoreNeeds(hunger: number, thirst: number): void {
    if (this.isDead) {
      return;
    }

    this.hunger = Math.min(100, this.hunger + hunger);
    this.thirst = Math.min(100, this.thirst + thirst);

    console.log("[Lumi Needs] Restored:", {
      hunger: this.hunger,
      thirst: this.thirst,
    });

    this.events.emit("lumi-needs-updated", this.getNeedsSnapshot());
  }

  /**
   * 按照現實時間扣除飢餓值與口渴值。
   */
  private updateNeeds(): void {
    if (this.isDead || this.lastNeedsUpdateAt === 0) {
      return;
    }

    const now = Date.now();
    const elapsed = Math.max(0, now - this.lastNeedsUpdateAt);

    this.lastNeedsUpdateAt = now;

    this.hungerElapsedMs += elapsed;
    this.thirstElapsedMs += elapsed;

    const hungerTicks = Math.floor(this.hungerElapsedMs / this.HUNGER_INTERVAL);

    const thirstTicks = Math.floor(this.thirstElapsedMs / this.THIRST_INTERVAL);

    if (hungerTicks === 0 && thirstTicks === 0) {
      return;
    }

    this.hungerElapsedMs %= this.HUNGER_INTERVAL;
    this.thirstElapsedMs %= this.THIRST_INTERVAL;

    const previousHunger = this.hunger;
    const previousThirst = this.thirst;

    this.hunger = Math.max(0, this.hunger - hungerTicks);
    this.thirst = Math.max(0, this.thirst - thirstTicks);

    if (previousHunger !== this.hunger || previousThirst !== this.thirst) {
      console.log("[Lumi Needs]", {
        hunger: this.hunger,
        thirst: this.thirst,
      });

      this.events.emit("lumi-needs-updated", this.getNeedsSnapshot());
    }

    // 飢餓或口渴任一歸零，立即死亡。
    if (this.hunger <= 0) {
      this.handleDeath("hunger");
    } else if (this.thirst <= 0) {
      this.handleDeath("thirst");
    }
  }

  /**
   * Lumi 死亡。
   */
  private handleDeath(reason: "hunger" | "thirst"): void {
    if (this.isDead) {
      return;
    }

    this.isDead = true;

    this.lumi.setVelocity(0, 0);
    this.lumi.anims.stop();
    this.lumi.setTexture(`lumi-${this.lumiDirection}-0`);

    this.activeAction = null;
    this.actionElapsedMs = 0;
    this.lastActionUpdateTime = null;

    const survivalMinutes = Math.floor(
      (Date.now() - this.survivalStartedAt) / 60_000,
    );

    const cause = reason === "hunger" ? "飢餓" : "口渴";

    const death: LumiDeath = {
      reason,
      survivalMinutes,
      message: `Lumi 因${cause}倒下了（存活時間：${survivalMinutes} 分鐘）`,
    };

    console.error("[Lumi] Died:", death);

    this.events.emit("lumi-death", death);
  }

  /**
   * 提供死亡狀態給 GameCanvas。
   */
  isLumiDead(): boolean {
    return this.isDead;
  }

  private updateLighting() {
    if (!this.lightOverlay) {
      return;
    }

    const snapshot = gameClock.getSnapshot();
    const lighting = getLighting(snapshot.totalMinutes);

    this.lightOverlay.clear();
    this.lightOverlay.fillStyle(lighting.color, lighting.alpha);
    this.lightOverlay.fillRect(0, 0, 1280, 960);
  }
}
