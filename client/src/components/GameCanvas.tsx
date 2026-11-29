import { useEffect, useRef } from "react";
import Phaser from "phaser";
import { gameConfig } from "../game/config";
import type {
  IslandScene,
  LumiSnapshot,
  LumiActionExecution,
  LumiDeath,
} from "../game/scenes/IslandScene";
import type { LumiNeeds } from "../game/LumiNeeds";

type GameCanvasProps = {
  onLumiSnapshot?: (snapshot: LumiSnapshot) => void;
  onLumiThought?: (thought: string) => void;
  onLumiDeath?: (message: string) => void;
  onLumiNeeds?: (needs: LumiNeeds) => void;
  lumiNeeds: LumiNeeds;
};

function GameCanvas({
  onLumiSnapshot,
  onLumiThought,
  onLumiDeath,
  onLumiNeeds,
  lumiNeeds,
}: GameCanvasProps) {
  // 保存最新需求值，但不因需求值更新而重新建立 Phaser。
  const lumiNeedsRef = useRef(lumiNeeds);
  lumiNeedsRef.current = lumiNeeds;

  useEffect(() => {
    const game = new Phaser.Game(gameConfig);

    let disposed = false;
    let autonomyStopped = false;
    let lumiDead = false;

    let decisionAbortController: AbortController | null = null;
    let thoughtAbortController: AbortController | null = null;
    let completionAbortController: AbortController | null = null;

    let cycleBusy = false;
    let recoveryMonitor: ReturnType<typeof setInterval> | null = null;
    let islandScene: IslandScene | null = null;

    let thoughtBusy = false;

    function isUnavailable(scene?: IslandScene | null): boolean {
      return (
        disposed ||
        lumiDead ||
        autonomyStopped ||
        (scene?.isLumiDead() ?? false)
      );
    }

    function stopRecoveryMonitor(): void {
      if (recoveryMonitor !== null) {
        clearInterval(recoveryMonitor);
        recoveryMonitor = null;
      }
    }

    function handleLumiDeath(death: LumiDeath): void {
      if (disposed || lumiDead) {
        return;
      }

      console.log("[Autonomy] Lumi died:", death);

      lumiDead = true;
      autonomyStopped = true;
      cycleBusy = false;

      stopRecoveryMonitor();

      decisionAbortController?.abort();
      decisionAbortController = null;

      thoughtAbortController?.abort();
      thoughtAbortController = null;

      completionAbortController?.abort();
      completionAbortController = null;

      onLumiDeath?.(death.message);
    }

    async function requestLumiThought(snapshot: LumiSnapshot): Promise<void> {
      if (disposed || lumiDead || thoughtBusy || islandScene?.isLumiDead()) {
        return;
      }

      thoughtBusy = true;

      const controller = new AbortController();
      thoughtAbortController = controller;

      try {
        const response = await fetch("/api/lumi/think", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          signal: controller.signal,
          body: JSON.stringify({
            observation: JSON.stringify({
              ...snapshot,
              needs: {
                ...lumiNeedsRef.current,
                ...snapshot.needs,
              },
            }),
          }),
        });

        if (!response.ok) {
          throw new Error(`Lumi thinking failed: ${response.status}`);
        }

        const result = (await response.json()) as {
          content?: string;
        };

        if (isUnavailable(islandScene)) {
          return;
        }

        if (typeof result.content !== "string" || !result.content.trim()) {
          throw new Error("Lumi returned an empty thought");
        }

        onLumiThought?.(result.content);
        console.log("[Lumi Thought]", result.content);
      } catch (error) {
        if (error instanceof Error && error.name === "AbortError") {
          return;
        }

        if (!disposed && !lumiDead) {
          console.warn("[Lumi Thought] Request failed:", error);
        }
      } finally {
        if (thoughtAbortController === controller) {
          thoughtAbortController = null;
        }

        thoughtBusy = false;
      }
    }

    async function requestNextAction(
      scene: IslandScene,
      snapshot: LumiSnapshot,
    ): Promise<void> {
      if (isUnavailable(scene) || cycleBusy) {
        return;
      }

      cycleBusy = true;

      const controller = new AbortController();
      decisionAbortController = controller;

      try {
        const response = await fetch("/api/lumi/decide", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          signal: controller.signal,
          body: JSON.stringify({
            observation: JSON.stringify({
              ...snapshot,
              needs: {
                ...lumiNeedsRef.current,
                ...snapshot.needs,
              },
            }),
          }),
        });

        if (!response.ok) {
          const result = await response.json().catch(() => null);

          throw new Error(
            result?.error ?? `Lumi decision failed: ${response.status}`,
          );
        }

        const action = (await response.json()) as LumiActionExecution;

        if (isUnavailable(scene)) {
          cycleBusy = false;
          return;
        }

        console.log("[Autonomy] AI action received:", action);

        scene.startLumiAction(action);
      } catch (error) {
        cycleBusy = false;

        if (error instanceof Error && error.name === "AbortError") {
          return;
        }

        if (!isUnavailable(scene)) {
          autonomyStopped = true;

          console.error("[Autonomy] Lumi autonomy stopped:", error);
        }
      } finally {
        if (decisionAbortController === controller) {
          decisionAbortController = null;
        }
      }
    }

    async function handleActionCompleted(
      scene: IslandScene,
      actionId: string,
    ): Promise<void> {
      if (isUnavailable(scene)) {
        return;
      }

      const controller = new AbortController();
      completionAbortController = controller;

      try {
        const response = await fetch("/api/lumi/complete", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          signal: controller.signal,
          body: JSON.stringify({ actionId }),
        });

        if (!response.ok) {
          const result = await response.json().catch(() => null);

          throw new Error(
            result?.error ?? `Action completion failed: ${response.status}`,
          );
        }

        if (isUnavailable(scene)) {
          return;
        }

        console.log("[Autonomy] Action completed:", actionId);

        cycleBusy = false;
        autonomyStopped = false;

        const snapshot = scene.getLumiSnapshot();

        if (snapshot && !isUnavailable(scene)) {
          void requestLumiThought(snapshot);
          await requestNextAction(scene, snapshot);
        }
      } catch (error) {
        cycleBusy = false;

        if (error instanceof Error && error.name === "AbortError") {
          return;
        }

        if (!isUnavailable(scene)) {
          autonomyStopped = true;

          console.error("[Autonomy] Action completion failed:", error);
        }
      } finally {
        if (completionAbortController === controller) {
          completionAbortController = null;
        }
      }
    }

    async function checkBackendRecovery(): Promise<void> {
      if (
        disposed ||
        lumiDead ||
        !autonomyStopped ||
        cycleBusy ||
        !islandScene ||
        islandScene.isLumiDead()
      ) {
        return;
      }

      try {
        const response = await fetch("/api/lumi/state");

        if (!response.ok) {
          return;
        }

        const result = (await response.json()) as {
          state: string;
        };

        if (
          disposed ||
          lumiDead ||
          islandScene.isLumiDead() ||
          result.state !== "idle"
        ) {
          return;
        }

        const snapshot = islandScene.getLumiSnapshot();

        if (!snapshot || isUnavailable(islandScene)) {
          return;
        }

        console.log("[Autonomy] Backend recovered. Resuming Lumi.");

        autonomyStopped = false;

        await requestNextAction(islandScene, snapshot);
      } catch (error) {
        if (!disposed && !lumiDead) {
          console.warn("[Autonomy] Recovery status check failed:", error);
        }
      }
    }

    function startRecoveryMonitor(): void {
      if (recoveryMonitor !== null || lumiDead || disposed) {
        return;
      }

      recoveryMonitor = setInterval(() => {
        void checkBackendRecovery();
      }, 5_000);
    }

    game.events.once(Phaser.Core.Events.READY, () => {
      console.log("[Autonomy] Phaser READY");

      islandScene = game.scene.getScene("IslandScene") as IslandScene | null;

      if (!islandScene) {
        autonomyStopped = true;

        console.error("[Autonomy] IslandScene could not be found.");
        return;
      }

      // Lumi 位置與狀態更新。
      islandScene.events.on("lumi-snapshot", (snapshot: LumiSnapshot) => {
        if (isUnavailable(islandScene)) {
          return;
        }

        onLumiSnapshot?.(snapshot);
      });

      // Lumi 飢餓與口渴需求更新。
      islandScene.events.on("lumi-needs-updated", (needs: LumiNeeds) => {
        if (disposed || lumiDead || islandScene?.isLumiDead()) {
          return;
        }

        onLumiNeeds?.({
          hunger: needs.hunger,
          thirst: needs.thirst,
        });
      });

      islandScene.events.on("lumi-action-completed", (actionId: string) => {
        if (!islandScene || isUnavailable(islandScene)) {
          return;
        }

        void handleActionCompleted(islandScene, actionId);
      });

      islandScene.events.once("lumi-death", (death: LumiDeath) => {
        handleLumiDeath(death);
      });

      islandScene.events.once("lumi-ready", () => {
        if (isUnavailable(islandScene)) {
          return;
        }

        console.log("[Autonomy] Lumi initialization completed");

        const snapshot = islandScene!.getLumiSnapshot();

        console.log("[Autonomy] Initial snapshot:", snapshot);

        if (!snapshot) {
          autonomyStopped = true;

          console.error("[Autonomy] Initial snapshot is unavailable.");
          return;
        }

        onLumiSnapshot?.(snapshot);

        // 使用目前 React 保存的需求值初始化 UI。
        // 後續需求變化由 lumi-needs-updated 事件負責更新。
        onLumiNeeds?.(lumiNeedsRef.current);

        void requestLumiThought(snapshot);

        startRecoveryMonitor();

        void requestNextAction(islandScene!, snapshot);
      });
    });

    return () => {
      disposed = true;
      autonomyStopped = true;

      stopRecoveryMonitor();

      decisionAbortController?.abort();
      decisionAbortController = null;

      thoughtAbortController?.abort();
      thoughtAbortController = null;

      completionAbortController?.abort();
      completionAbortController = null;

      game.destroy(true);
    };
  }, [onLumiSnapshot, onLumiThought, onLumiDeath, onLumiNeeds]);

  return <div id="game-container" />;
}

export default GameCanvas;
