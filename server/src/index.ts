import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import "dotenv/config";
import { askLumiAI } from "./lumi/lumi-ai";
import express from "express";
import cors from "cors";
import {
  completeLumiAction,
  getLumiControllerState,
  recoverLumiController,
  requestLumiAction,
} from "./lumi/lumi-controller";
import {
  initializeLumiGeneration,
  appendLumiEvent,
  completeGeneration,
} from "./lumi/lumi-storage";

const app = express();
const PORT = 3000;
const resourcesFile = path.join(__dirname, "../data/resources.json");

// 啟動時建立本次 Generation
initializeLumiGeneration();

app.use(cors());
app.use(express.json({ limit: "1mb" }));

app.get("/api/health", (_req, res) => {
  res.json({
    status: "ok",
    service: "digital-island-server",
  });
});

app.post("/api/lumi/think", async (req, res) => {
  const { observation } = req.body ?? {};

  if (typeof observation !== "string" || observation.length === 0) {
    res.status(400).json({
      error: "A valid observation string is required",
    });
    return;
  }

  try {
    const thought = await askLumiAI(observation);
    res.json(thought);
  } catch (error) {
    console.error("Lumi thinking failed:", error);

    res.status(503).json({
      error: error instanceof Error ? error.message : "Lumi thinking failed",
    });
  }
});

app.get("/api/lumi/state", (_req, res) => {
  res.json({
    state: getLumiControllerState(),
  });
});

app.post("/api/lumi/decide", async (req, res) => {
  const { observation } = req.body ?? {};

  if (typeof observation !== "string" || observation.length === 0) {
    res.status(400).json({
      error: "A valid observation string is required",
    });
    return;
  }

  try {
    const action = await requestLumiAction(observation);
    res.json(action);
  } catch (error) {
    console.error("Lumi decision failed:", error);

    res.status(503).json({
      error: error instanceof Error ? error.message : "Lumi decision failed",
      state: getLumiControllerState(),
    });
  }
});

app.post("/api/lumi/complete", (req, res) => {
  const { actionId } = req.body ?? {};

  if (typeof actionId !== "string" || actionId.length === 0) {
    res.status(400).json({
      error: "A valid actionId is required",
    });
    return;
  }

  try {
    completeLumiAction(actionId);

    res.json({
      success: true,
      state: getLumiControllerState(),
    });
  } catch (error) {
    res.status(409).json({
      error:
        error instanceof Error ? error.message : "Action completion rejected",
      state: getLumiControllerState(),
    });
  }
});

// Lumi 死亡：記錄死亡事件並結束本次 Generation
app.post("/api/lumi/death", (req, res) => {
  try {
    appendLumiEvent("death", req.body ?? {});
    completeGeneration();

    res.json({
      success: true,
      generationCompleted: true,
    });
  } catch (error) {
    console.error("[Lumi Death] Failed to complete generation:", error);

    res.status(500).json({
      success: false,
      error:
        error instanceof Error
          ? error.message
          : "Failed to complete Lumi generation",
    });
  }
});

app.post("/api/lumi/recover", async (_req, res) => {
  try {
    await recoverLumiController();

    res.json({
      success: true,
      state: getLumiControllerState(),
    });
  } catch (error) {
    res.status(503).json({
      error: error instanceof Error ? error.message : "Lumi recovery failed",
      state: getLumiControllerState(),
    });
  }
});

// 讀取資源資料
app.get("/api/resources", async (_req, res) => {
  try {
    const content = await readFile(resourcesFile, "utf-8");

    res.json(JSON.parse(content));
  } catch (error) {
    const fileError = error as NodeJS.ErrnoException;

    if (fileError.code === "ENOENT") {
      res.json({ resources: [] });
      return;
    }

    console.error("[Resources] Read failed:", error);

    res.status(500).json({
      error: "Failed to read resources",
    });
  }
});

// 保存資源資料
app.put("/api/resources", async (req, res) => {
  const { resources } = req.body ?? {};

  if (!Array.isArray(resources)) {
    res.status(400).json({
      error: "Invalid resources data",
    });
    return;
  }

  try {
    await mkdir(path.dirname(resourcesFile), {
      recursive: true,
    });

    await writeFile(
      resourcesFile,
      JSON.stringify({ resources }, null, 2),
      "utf-8",
    );

    res.json({
      success: true,
      count: resources.length,
    });
  } catch (error) {
    console.error("[Resources] Save failed:", error);

    res.status(500).json({
      error: "Failed to save resources",
    });
  }
});

const server = app.listen(PORT, () => {
  console.log(`DigitalIsland server running at http://localhost:${PORT}`);
});

// 防止重複執行關閉流程
let isShuttingDown = false;

// 正常關閉伺服器時記錄事件並完成 Generation
function shutdown(): void {
  if (isShuttingDown) {
    return;
  }

  isShuttingDown = true;

  console.log("[Server] Shutting down...");

  try {
    appendLumiEvent("server_shutdown", {
      reason: "Server received shutdown signal",
    });

    completeGeneration();
  } catch (error) {
    console.error("[Server] Failed to complete generation:", error);
  }

  server.close(() => {
    process.exit(0);
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
