import Phaser from "phaser";

type MapLayer = Phaser.Tilemaps.TilemapLayer | Phaser.Tilemaps.TilemapGPULayer;

export type ResourceType = "branch" | "fruit";

export type IslandResource = {
  id: string;
  type: ResourceType;
  x: number;
  y: number;
  createdAt: string;
};

const TILE_SIZE = 16;
const MAP_WIDTH = 80;
const MAP_HEIGHT = 60;

const TARGET_RESOURCE_COUNT = 8;
const MIN_DAILY_REPLENISH_COUNT = 2;
const MAX_DAILY_REPLENISH_COUNT = 3;
const MIN_RESOURCE_DISTANCE = 24;

export class ResourceManager {
  private scene: Phaser.Scene;
  private mapLayers: MapLayer[];

  private resources: Map<string, IslandResource> = new Map();

  private resourceObjects: Map<
    string,
    Phaser.GameObjects.Image | Phaser.GameObjects.Text
  > = new Map();

  // 讓多次存檔依序執行，避免較舊的資料覆蓋較新的資料。
  private saveQueue: Promise<void> = Promise.resolve();

  constructor(scene: Phaser.Scene, mapLayers: MapLayer[]) {
    this.scene = scene;
    this.mapLayers = mapLayers;
  }

  /**
   * 每次啟動都清空舊資源，重新隨機生成 8 個。
   * 不載入上一局的資源資料。
   */
  async start(): Promise<void> {
    this.clearResources();
    this.createBranchTexture();

    let createdCount = 0;

    while (this.resources.size < TARGET_RESOURCE_COUNT) {
      const success = this.spawnResource();

      if (!success) {
        break;
      }

      createdCount++;
    }

    // 啟動時直接覆寫舊存檔。
    await this.saveResources();

    console.log(
      `[Resources] Started: ${this.resources.size} resources created (${createdCount} new).`,
    );
  }

  /**
   * 清除所有資源及其畫面物件。
   */
  private clearResources(): void {
    for (const object of this.resourceObjects.values()) {
      object.destroy();
    }

    this.resourceObjects.clear();
    this.resources.clear();
  }

  /**
   * 使用 Phaser Graphics 繪製 32x32 樹枝素材。
   */
  private createBranchTexture(): void {
    const textureKey = "resource_branch";

    if (this.scene.textures.exists(textureKey)) {
      return;
    }

    const graphics = this.scene.make.graphics({
      x: 0,
      y: 0,
    });

    // 樹枝主幹
    graphics.lineStyle(5, 0x654321, 1);
    graphics.beginPath();
    graphics.moveTo(5, 27);
    graphics.lineTo(26, 5);
    graphics.strokePath();

    // 分枝
    graphics.beginPath();
    graphics.moveTo(12, 20);
    graphics.lineTo(7, 12);
    graphics.strokePath();

    graphics.beginPath();
    graphics.moveTo(18, 14);
    graphics.lineTo(25, 15);
    graphics.strokePath();

    graphics.beginPath();
    graphics.moveTo(21, 10);
    graphics.lineTo(19, 4);
    graphics.strokePath();

    // 木頭表面的淺色紋理
    graphics.lineStyle(1, 0xb88955, 1);

    graphics.beginPath();
    graphics.moveTo(7, 25);
    graphics.lineTo(25, 7);
    graphics.strokePath();

    graphics.generateTexture(textureKey, 32, 32);
    graphics.destroy();
  }

  /**
   * 隨機生成一個資源。
   */
  private spawnResource(): boolean {
    if (this.resources.size >= TARGET_RESOURCE_COUNT) {
      return false;
    }

    // 最多嘗試 100 次尋找合法位置。
    for (let attempt = 0; attempt < 100; attempt++) {
      const tileX = Phaser.Math.Between(0, MAP_WIDTH - 1);
      const tileY = Phaser.Math.Between(0, MAP_HEIGHT - 1);

      const x = tileX * TILE_SIZE + TILE_SIZE / 2;
      const y = tileY * TILE_SIZE + TILE_SIZE / 2;

      if (!this.isValidPosition(x, y)) {
        continue;
      }

      // 避免新資源與現有資源重疊。
      const tooClose = [...this.resources.values()].some((resource) => {
        return (
          Phaser.Math.Distance.Between(x, y, resource.x, resource.y) <
          MIN_RESOURCE_DISTANCE
        );
      });

      if (tooClose) {
        continue;
      }

      const resource: IslandResource = {
        id: crypto.randomUUID(),
        type: Math.random() < 0.5 ? "branch" : "fruit",
        x,
        y,
        createdAt: new Date().toISOString(),
      };

      this.addResource(resource);

      console.log("[Resources] Spawned:", resource);

      return true;
    }

    console.warn("[Resources] Could not find a valid spawn position.");

    return false;
  }

  /**
   * 檢查位置是否可以生成資源。
   */
  private isValidPosition(x: number, y: number): boolean {
    if (
      x < 0 ||
      y < 0 ||
      x >= MAP_WIDTH * TILE_SIZE ||
      y >= MAP_HEIGHT * TILE_SIZE
    ) {
      return false;
    }

    // 必須位於 Island_Ground 上。
    const groundLayer = this.mapLayers.find(
      (layer) => layer.layer.name === "Island_Ground",
    );

    if (!groundLayer) {
      return false;
    }

    const groundTiles =
      groundLayer.getTilesWithinWorldXY(x - 1, y - 1, 2, 2) ?? [];

    const hasGround = groundTiles.some((tile) => tile && tile.index !== -1);

    if (!hasGround) {
      return false;
    }

    // 避開所有有碰撞的圖塊。
    for (const layer of this.mapLayers) {
      const tiles = layer.getTilesWithinWorldXY(x - 1, y - 1, 2, 2) ?? [];

      const blocked = tiles.some(
        (tile) => tile && tile.index !== -1 && tile.collides,
      );

      if (blocked) {
        return false;
      }
    }

    // 避免生成在肉田附近。
    const distanceFromMeatFarm = Phaser.Math.Distance.Between(x, y, 528, 480);

    if (distanceFromMeatFarm < 40) {
      return false;
    }

    return true;
  }

  /**
   * 將資源加入遊戲畫面。
   */
  private addResource(resource: IslandResource): void {
    this.resources.set(resource.id, resource);

    let object: Phaser.GameObjects.Image | Phaser.GameObjects.Text;

    if (resource.type === "fruit") {
      object = this.scene.add.image(resource.x, resource.y, "resource_fruit");

      object.setDisplaySize(32, 32);
    } else {
      object = this.scene.add.image(resource.x, resource.y, "resource_branch");

      object.setDisplaySize(32, 32);
    }

    object.setOrigin(0.5, 0.5);
    object.setDepth(8);

    this.resourceObjects.set(resource.id, object);
  }

  /**
   * 取得目前場上所有資源。
   */
  getResources(): IslandResource[] {
    return [...this.resources.values()];
  }

  /**
   * 採集指定資源。
   * 成功後立即從地圖及記憶體移除，並更新存檔。
   */
  collectResource(resourceId: string): boolean {
    const resource = this.resources.get(resourceId);

    if (!resource) {
      return false;
    }

    const object = this.resourceObjects.get(resourceId);

    object?.destroy();

    this.resourceObjects.delete(resourceId);
    this.resources.delete(resourceId);

    console.log("[Resources] Collected:", resource);

    void this.saveResources();

    return true;
  }

  /**
   * 採集 Lumi 附近最近的一個資源。
   * maxDistance 為可採集距離。
   */
  collectNearestResource(
    x: number,
    y: number,
    maxDistance = 40,
  ): IslandResource | null {
    let nearest: IslandResource | null = null;
    let nearestDistance = maxDistance;

    for (const resource of this.resources.values()) {
      const distance = Phaser.Math.Distance.Between(
        x,
        y,
        resource.x,
        resource.y,
      );

      if (distance <= nearestDistance) {
        nearest = resource;
        nearestDistance = distance;
      }
    }

    if (!nearest) {
      return null;
    }

    const collected = { ...nearest };

    if (!this.collectResource(nearest.id)) {
      return null;
    }

    return collected;
  }

  /**
   * 每日補充資源。
   *
   * 場上少於 8 個時，隨機生成 2～3 個新資源。
   * 如果剩餘空間不足，則只生成到總數 8 個為止。
   * 生成成功後更新後端 JSON。
   */
  async replenishDailyResources(): Promise<void> {
    if (this.resources.size >= TARGET_RESOURCE_COUNT) {
      console.log("[Resources] Daily replenishment skipped: island is full.");
      return;
    }

    const requestedCount = Phaser.Math.Between(
      MIN_DAILY_REPLENISH_COUNT,
      MAX_DAILY_REPLENISH_COUNT,
    );

    const availableSlots = TARGET_RESOURCE_COUNT - this.resources.size;
    const targetCount = Math.min(requestedCount, availableSlots);

    let createdCount = 0;

    for (let i = 0; i < targetCount; i++) {
      const success = this.spawnResource();

      if (!success) {
        break;
      }

      createdCount++;
    }

    if (createdCount > 0) {
      await this.saveResources();

      console.log(
        `[Resources] Daily replenishment: +${createdCount}. Current: ${this.resources.size}/${TARGET_RESOURCE_COUNT}`,
      );
    } else {
      console.warn(
        "[Resources] Daily replenishment failed: no valid position.",
      );
    }
  }

  /**
   * 將目前所有資源保存到後端 JSON。
   */
  private saveResources(): Promise<void> {
    const resources = [...this.resources.values()];

    this.saveQueue = this.saveQueue.then(async () => {
      try {
        const response = await fetch("/api/resources", {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ resources }),
        });

        if (!response.ok) {
          throw new Error("Failed to save resources");
        }
      } catch (error) {
        console.error("[Resources] Failed to save:", error);
      }
    });

    return this.saveQueue;
  }

  /**
   * 保留場景清理介面。
   * ResourceManager 目前沒有背景生成計時器需要移除。
   */
  destroy(): void {
    // No background timers to clean up.
  }
}
