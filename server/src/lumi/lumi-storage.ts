import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

export type LumiGenerationStatus = "active" | "completed";

export type LumiGeneration = {
  generation_id: string;
  created_at: string;
  status: LumiGenerationStatus;
};

export type LumiEvent = {
  sequence_number: number;
  timestamp: string;
  type: string;
  content: unknown;
};

const generationsDirectory = path.resolve(
  __dirname,
  "../../data/lumi/generations",
);

let currentGeneration: LumiGeneration | null = null;
let currentGenerationDirectory: string | null = null;
let sequenceNumber = 0;

function createGenerationId(date: Date): string {
  return `generation_${date.toISOString().replace(/[-:.]/g, "")}`;
}

function saveGenerationMetadata(): void {
  if (currentGeneration === null || currentGenerationDirectory === null) {
    throw new Error("Lumi generation has not been initialized");
  }

  const metadataFile = path.join(currentGenerationDirectory, "generation.json");

  writeFileSync(
    metadataFile,
    JSON.stringify(currentGeneration, null, 2),
    "utf-8",
  );
}

/**
 * 建立本次伺服器啟動所屬的 Generation。
 * 每次呼叫都會建立一個新的 Generation 目錄。
 */
export function initializeLumiGeneration(): LumiGeneration {
  const createdAt = new Date();
  const generationId = createGenerationId(createdAt);

  mkdirSync(generationsDirectory, {
    recursive: true,
  });

  let directoryName = generationId;
  let generationDirectory = path.join(generationsDirectory, directoryName);

  let suffix = 1;

  while (true) {
    try {
      mkdirSync(generationDirectory);
      break;
    } catch (error) {
      const fileError = error as NodeJS.ErrnoException;

      if (fileError.code !== "EEXIST") {
        throw error;
      }

      directoryName = `${generationId}_${suffix}`;
      generationDirectory = path.join(generationsDirectory, directoryName);

      suffix += 1;
    }
  }

  currentGeneration = {
    generation_id: directoryName,
    created_at: createdAt.toISOString(),
    status: "active",
  };

  currentGenerationDirectory = generationDirectory;
  sequenceNumber = 0;

  saveGenerationMetadata();

  writeFileSync(path.join(generationDirectory, "events.jsonl"), "", "utf-8");

  console.log(`[Lumi Storage] Generation initialized: ${directoryName}`);

  return { ...currentGeneration };
}

/**
 * 將 Lumi 事件追加至目前 Generation 的 events.jsonl。
 * 每次呼叫都會產生新的 sequence_number。
 */
export function appendLumiEvent(type: string, content: unknown): LumiEvent {
  if (currentGeneration === null || currentGenerationDirectory === null) {
    throw new Error("Cannot append event before generation initialization");
  }

  if (currentGeneration.status !== "active") {
    throw new Error("Cannot append event to a completed generation");
  }

  if (typeof type !== "string" || type.length === 0) {
    throw new Error("Lumi event type must be a non-empty string");
  }

  sequenceNumber += 1;

  const event: LumiEvent = {
    sequence_number: sequenceNumber,
    timestamp: new Date().toISOString(),
    type,
    content,
  };

  const eventsFile = path.join(currentGenerationDirectory, "events.jsonl");

  appendFileSync(eventsFile, `${JSON.stringify(event)}\n`, "utf-8");

  return event;
}

/**
 * 將目前 Generation 標記為 completed。
 * 重複呼叫不會造成錯誤。
 */
export function completeGeneration(): void {
  if (currentGeneration === null) {
    return;
  }

  if (currentGeneration.status === "completed") {
    return;
  }

  currentGeneration.status = "completed";

  saveGenerationMetadata();

  console.log(
    `[Lumi Storage] Generation completed: ${currentGeneration.generation_id}`,
  );
}

/**
 * 取得目前 Generation 的基本資訊。
 */
export function getCurrentGeneration(): LumiGeneration | null {
  if (currentGeneration === null) {
    return null;
  }

  return { ...currentGeneration };
}
