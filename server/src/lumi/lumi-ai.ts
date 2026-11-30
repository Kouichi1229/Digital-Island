import { GoogleGenAI, Type } from "@google/genai";
import { LUMI_PERSONA } from "./lumi-persona";
import { parseLumiAction, type LumiAction } from "./lumi-action";

const OLLAMA_API_URL = "http://localhost:11434/api/chat";
const OLLAMA_TAGS_URL = "http://localhost:11434/api/tags";

const VISION_RADIUS = 96;

export type LumiAIResponse = {
  content: string;
};

type LumiAIProvider = "gemini" | "ollama";
type ObservationRecord = Record<string, unknown>;

type CardinalDirection = "up" | "down" | "left" | "right";

function getLumiAIProvider(): LumiAIProvider {
  const provider = process.env.LUMI_AI_PROVIDER?.trim().toLowerCase();

  if (!provider || provider === "gemini") {
    return "gemini";
  }

  if (provider === "ollama") {
    return "ollama";
  }

  throw new Error(
    `Unsupported LUMI_AI_PROVIDER: ${provider}. Use "gemini" or "ollama".`,
  );
}

function getGeminiModel(): string {
  return process.env.GEMINI_MODEL?.trim() || "gemini-3.8-flash";
}

function getOllamaModel(): string {
  return process.env.OLLAMA_MODEL?.trim() || "qwen2.5:3b";
}

function createGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();

  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is missing. Configure it in server/.env.");
  }

  return new GoogleGenAI({ apiKey });
}

function isRecord(value: unknown): value is ObservationRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getNumber(record: ObservationRecord, key: string): number | null {
  const value = record[key];

  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function getString(record: ObservationRecord, key: string): string | null {
  const value = record[key];

  return typeof value === "string" ? value : null;
}

/**
 * 將遊戲時間轉換成自然語言。
 */
function describeGameTime(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }

  const match = value.match(/^(\d{1,2}):(\d{2})$/);

  if (!match) {
    return null;
  }

  const hour = Number(match[1]);

  if (hour >= 5 && hour < 8) {
    return "現在是清晨";
  }

  if (hour >= 8 && hour < 11) {
    return "現在是上午";
  }

  if (hour >= 11 && hour < 14) {
    return "現在接近中午";
  }

  if (hour >= 14 && hour < 17) {
    return "現在是午後";
  }

  if (hour >= 17 && hour < 19) {
    return "現在是傍晚";
  }

  if (hour >= 19 && hour < 22) {
    return "現在是夜晚";
  }

  return "現在是深夜";
}

/**
 * 將附近地形轉換成生活化描述。
 */
function describeTerrain(layerName: string): string | null {
  const terrainDescriptions: Record<string, string> = {
    Ocean: "附近可以看到海水",
    Shore: "附近是沙灘",
    Island_Ground: "附近是島上的草地",
    Cliff_Details: "附近有岩石或懸崖地形",
    Rocks: "附近有岩石",
    Nature: "附近有樹木和自然植被",
  };

  return terrainDescriptions[layerName] ?? null;
}

/**
 * 只描述視野內的資源。
 *
 * 不提供方向、距離、座標或遠方資源資訊。
 */
function describeNearbyResources(
  resources: unknown,
  centerX: number,
  centerY: number,
): string[] {
  if (!Array.isArray(resources)) {
    return [];
  }

  const visibleTypes = new Set<string>();

  for (const item of resources) {
    if (!isRecord(item)) {
      continue;
    }

    const type = getString(item, "type");
    const x = getNumber(item, "x");
    const y = getNumber(item, "y");

    if (!type || x === null || y === null) {
      continue;
    }

    const distance = Math.hypot(x - centerX, y - centerY);

    if (distance > VISION_RADIUS) {
      continue;
    }

    if (type === "fruit") {
      visibleTypes.add("附近看得到紅莓");
    } else if (type === "branch") {
      visibleTypes.add("附近看得到樹枝");
    }
  }

  return [...visibleTypes];
}

/**
 * 只描述視野內的水域。
 *
 * 不會告訴 Lumi 淡水池在哪個方向。
 */
function describeNearbyWater(environment: ObservationRecord): string[] {
  const nearbyTiles = environment.nearbyTiles;

  if (!Array.isArray(nearbyTiles)) {
    return [];
  }

  let hasFreshwater = false;
  let hasSeawater = false;

  for (const tile of nearbyTiles) {
    if (!isRecord(tile)) {
      continue;
    }

    const distance = getNumber(tile, "distance");

    if (distance !== null && distance > VISION_RADIUS) {
      continue;
    }

    const waterSource = getString(tile, "waterSource");

    if (waterSource === "freshwater") {
      hasFreshwater = true;
    }

    if (waterSource === "seawater") {
      hasSeawater = true;
    }
  }

  const descriptions: string[] = [];

  if (hasFreshwater) {
    descriptions.push("附近可以看到淡水");
  }

  if (hasSeawater) {
    descriptions.push("附近可以看到海水，海水不能直接飲用");
  }

  return descriptions;
}

/**
 * 將附近地形轉換成 Lumi 可以理解的描述。
 *
 * 只有真正發生碰撞的方向才會被標記為無法通行。
 */
function describeBlockedDirections(environment: ObservationRecord): string[] {
  const blockedDirections = environment.blockedDirections;

  if (!Array.isArray(blockedDirections)) {
    return [];
  }

  const directionNames: Record<CardinalDirection, string> = {
    up: "上方",
    down: "下方",
    left: "左方",
    right: "右方",
  };

  const obstacleNames: Record<string, string> = {
    water: "水域",
    cliff: "懸崖或岩壁",
    obstacle: "障礙物",
  };

  const descriptions = new Set<string>();

  for (const item of blockedDirections) {
    if (!isRecord(item)) {
      continue;
    }

    const direction = getString(item, "direction");
    const obstacleType = getString(item, "obstacleType");

    if (!direction || !(direction in directionNames) || !obstacleType) {
      continue;
    }

    const directionName = directionNames[direction as CardinalDirection];

    const obstacleName = obstacleNames[obstacleType] ?? "障礙物";

    descriptions.add(`你的【${directionName}】是無法通行的${obstacleName}`);
  }

  return [...descriptions];
}

/**
 * 描述 Lumi 最近停留的區域。
 *
 * 只有當最近五次停留有明顯重複區域時，
 * 才提供自然的探索動機。
 */
function describeExplorationMemory(environment: ObservationRecord): string[] {
  const recentRegions = environment.recentRegions;

  if (!Array.isArray(recentRegions)) {
    return [];
  }

  const regions = recentRegions.filter(
    (region): region is string =>
      typeof region === "string" && region.trim().length > 0,
  );

  if (regions.length < 3) {
    return [];
  }

  const counts = new Map<string, number>();

  for (const region of regions.slice(-5)) {
    counts.set(region, (counts.get(region) ?? 0) + 1);
  }

  let mostVisitedRegion = "";
  let highestCount = 0;

  for (const [region, count] of counts) {
    if (count > highestCount) {
      mostVisitedRegion = region;
      highestCount = count;
    }
  }

  if (highestCount < 3) {
    return [];
  }

  return [
    `你最近幾次都在${mostVisitedRegion}活動，也許可以去看看其他還沒探索過的方向`,
  ];
}

/**
 * 將飢餓與口渴轉換成自然語言。
 *
 * 不提供食物或水的所在地。
 */
function describeNeeds(needs: unknown): string[] {
  if (!isRecord(needs)) {
    return [];
  }

  const descriptions: string[] = [];

  const hunger = getNumber(needs, "hunger");
  const thirst = getNumber(needs, "thirst");

  if (hunger !== null) {
    if (hunger <= 20) {
      descriptions.push("肚子非常餓，開始感到難受");
    } else if (hunger < 60) {
      descriptions.push("肚子開始餓了");
    } else if (hunger <= 75) {
      descriptions.push("稍微有一點餓");
    } else {
      descriptions.push("目前吃得很飽");
    }
  }

  if (thirst !== null) {
    if (thirst <= 20) {
      descriptions.push("非常口渴，身體很需要水分");
    } else if (thirst < 60) {
      descriptions.push("開始感到口渴");
    } else if (thirst <= 75) {
      descriptions.push("稍微有一點口渴");
    } else {
      descriptions.push("目前不太口渴");
    }
  }

  return descriptions;
}

/**
 * 描述最近實際發生的互動經驗。
 */
function describeExperiences(environment: ObservationRecord): string[] {
  const experiences = environment.experiences;

  if (!Array.isArray(experiences)) {
    return [];
  }

  return experiences.filter(
    (experience): experience is string =>
      typeof experience === "string" && experience.trim().length > 0,
  );
}

/**
 * 將原始遊戲快照轉換成受限的自然語言觀察。
 *
 * AI 不會收到：
 * - 完整資源清單
 * - 遠處資源座標
 * - Lumi 的座標
 * - Tile Index
 * - 原始圖層名稱
 * - 像素距離
 * - 原始 JSON
 */
function createNaturalObservation(observation: string): string {
  let parsed: unknown;

  try {
    parsed = JSON.parse(observation);
  } catch {
    return "我正在看看周圍的環境，暫時還沒有注意到什麼特別的事情。";
  }

  if (!isRecord(parsed)) {
    return "我正在看看周圍的環境，暫時還沒有注意到什麼特別的事情。";
  }

  const descriptions: string[] = [];

  const x = getNumber(parsed, "x");
  const y = getNumber(parsed, "y");

  const direction = getString(parsed, "direction") ?? "down";

  const isMoving = parsed.isMoving === true;

  const environment = isRecord(parsed.environment) ? parsed.environment : null;

  const centerX = x ?? (environment ? getNumber(environment, "centerX") : null);

  const centerY = y ?? (environment ? getNumber(environment, "centerY") : null);

  const timeDescription = describeGameTime(parsed.gameTime);

  if (timeDescription) {
    descriptions.push(timeDescription);
  }

  descriptions.push(isMoving ? "我現在正在移動" : "我現在停在原地");

  const directionDescriptions: Record<string, string> = {
    up: "目前面朝上方",
    down: "目前面朝下方",
    left: "目前面朝左方",
    right: "目前面朝右方",
  };

  const facingDescription = directionDescriptions[direction];

  if (facingDescription) {
    descriptions.push(facingDescription);
  }

  if (environment) {
    const nearbyTiles = environment.nearbyTiles;

    if (Array.isArray(nearbyTiles)) {
      const terrainSet = new Set<string>();

      for (const tile of nearbyTiles) {
        if (!isRecord(tile)) {
          continue;
        }

        const distance = getNumber(tile, "distance");

        if (distance !== null && distance > VISION_RADIUS) {
          continue;
        }

        const layer = getString(tile, "layer");

        if (!layer) {
          continue;
        }

        const terrain = describeTerrain(layer);

        if (terrain) {
          terrainSet.add(terrain);
        }
      }

      descriptions.push(...terrainSet);
    }

    descriptions.push(...describeNearbyWater(environment));
    descriptions.push(...describeBlockedDirections(environment));
    descriptions.push(...describeExplorationMemory(environment));
    descriptions.push(...describeExperiences(environment));
  }

  if (centerX !== null && centerY !== null) {
    descriptions.push(
      ...describeNearbyResources(parsed.resources, centerX, centerY),
    );
  }

  descriptions.push(...describeNeeds(parsed.needs));

  if (descriptions.length === 0) {
    return "我正在看看周圍的環境，暫時還沒有注意到什麼特別的事情。";
  }

  return descriptions.join("。\n");
}

const OBSERVATION_INSTRUCTIONS = `
你是一隻生活在島嶼上的小生物 Lumi。

你只能依照目前視野內實際看見的事物，以及自己最近的生活經驗理解環境。

# Observation Rules

1. 只能根據提供的觀察內容理解目前環境。
2. 看不到的資源、地形和事物，就代表你目前不知道它們在哪裡。
3. 不要猜測遠方有什麼。
4. 不要把自己當成遊戲角色或 AI。
5. 不要提到座標、距離數字、圖層、ID、像素、JSON 或技術資訊。
6. 不需要逐條複述環境描述。
7. 不需要每次都找到有趣的事情。
8. 不要憑空創造飢餓、口渴或其他身體感受。
9. 可以自然地表達好奇、期待、疑問、心情或當下的感受。
10. 如果附近沒有值得注意的事情，可以單純說說現在的心情。
11. 近期經驗是你剛才實際經歷的事情，可以自然地回想或提及。

# Natural Expression

你正在過自己的生活。

請像一隻真正生活在島上的小生物一樣自言自語。

不要寫成環境觀察報告。
不要分析資料。
不要解釋自己如何得到資訊。

每次回應以一至三句為主。
`;

const ACTION_INSTRUCTIONS = `
你是生活在島嶼上的 Lumi。

你可以自由決定自己的行動，不需要完成任何指定任務。

# Available Actions

你可以選擇：

- move_up：向上移動
- move_down：向下移動
- move_left：向左移動
- move_right：向右移動
- stop：保持靜止

# Action Duration

- 每次行動持續時間由你自行決定。
- durationSeconds 必須是 2 到 5 之間的整數。
- stop 也必須選擇等待時間。
- 行動結束後，你會重新觀察環境，再決定下一次行動。

# Autonomy

- 你可以自由選擇移動或停止。
- 不需要完成任何指定任務。
- 不需要為了探索而強迫自己移動。
- 不需要每次都改變行動。
- 如果某個方向已經碰到無法通行的障礙，可以考慮其他方向。
- 不要反覆朝已知無法通行的方向移動。
- 你可以根據自己的好奇心決定是否探索其他地方。
- 不得假設自己已經完成尚未執行的行動。
- 不知道遠方有什麼，就必須親自移動過去才能發現。

# Output Format

只輸出 JSON，不要加入 Markdown 或其他文字。

格式：

{
  "action": "move_right",
  "durationSeconds": 3
}

action 必須是五種合法行動之一。
durationSeconds 必須是 2 到 5 之間的整數。
`;

async function askLumiWithOllama(
  systemInstruction: string,
  userPrompt: string,
  structuredOutput = false,
): Promise<string> {
  const startedAt = Date.now();

  const response = await fetch(OLLAMA_API_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: getOllamaModel(),
      messages: [
        {
          role: "system",
          content: systemInstruction,
        },
        {
          role: "user",
          content: userPrompt,
        },
      ],
      stream: false,
      think: false,
      ...(structuredOutput ? { format: "json" } : {}),
    }),
  });

  if (!response.ok) {
    throw new Error(
      `Ollama API request failed: ${response.status} ${response.statusText}`,
    );
  }

  const data: unknown = await response.json();

  if (
    !isRecord(data) ||
    !isRecord(data.message) ||
    typeof data.message.content !== "string"
  ) {
    throw new Error("Invalid Ollama API response format");
  }

  console.log(
    `[Lumi Ollama] Response generated in ${Date.now() - startedAt}ms`,
  );

  console.log("[Lumi Ollama] Output:", data.message.content);

  return data.message.content;
}

async function askLumiWithGemini(
  systemInstruction: string,
  userPrompt: string,
  structuredOutput = false,
): Promise<string> {
  const ai = createGeminiClient();
  const maxAttempts = 3;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const response = await ai.models.generateContent({
        model: getGeminiModel(),
        contents: userPrompt,
        config: {
          systemInstruction,
          ...(structuredOutput
            ? {
                responseMimeType: "application/json",
                responseSchema: {
                  type: Type.OBJECT,
                  properties: {
                    action: {
                      type: Type.STRING,
                      enum: [
                        "move_up",
                        "move_down",
                        "move_left",
                        "move_right",
                        "stop",
                      ],
                    },
                    durationSeconds: {
                      type: Type.INTEGER,
                      minimum: 2,
                      maximum: 5,
                    },
                  },
                  required: ["action", "durationSeconds"],
                  propertyOrdering: ["action", "durationSeconds"],
                },
              }
            : {}),
        },
      });

      if (typeof response.text !== "string" || response.text.length === 0) {
        throw new Error("Gemini returned an empty response");
      }

      return response.text;
    } catch (error: unknown) {
      const status =
        typeof error === "object" && error !== null && "status" in error
          ? error.status
          : undefined;

      if (status !== 503 || attempt === maxAttempts) {
        throw error;
      }

      const delayMs = 2000 * 2 ** (attempt - 1);

      console.warn(
        `Gemini returned HTTP 503. Retry ${attempt}/${maxAttempts - 1} in ${delayMs}ms.`,
      );

      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }

  throw new Error("Gemini request failed after all retry attempts");
}

async function generateLumiResponse(
  systemInstruction: string,
  userPrompt: string,
  structuredOutput = false,
): Promise<string> {
  const provider = getLumiAIProvider();

  if (provider === "gemini") {
    return askLumiWithGemini(systemInstruction, userPrompt, structuredOutput);
  }

  return askLumiWithOllama(systemInstruction, userPrompt, structuredOutput);
}

/**
 * Lumi 的內心想法。
 *
 * 只傳送受限的自然語言觀察。
 */
export async function askLumiAI(observation: string): Promise<LumiAIResponse> {
  const naturalObservation = createNaturalObservation(observation);

  const content = await generateLumiResponse(
    `${LUMI_PERSONA}\n\n${OBSERVATION_INSTRUCTIONS}`,
    `
以下是我目前生活中實際注意到的事情：

${naturalObservation}

請自然地回應你目前的處境、觀察或想法。
不需要刻意尋找有趣的事情，也不需要每次都表達情緒。
`,
  );

  return { content };
}

/**
 * 自主行動決策。
 *
 * 與內心想法使用相同的視野限制。
 * 不再把原始遊戲 JSON 交給 AI。
 */
export async function decideLumiAction(
  observation: string,
): Promise<LumiAction> {
  const naturalObservation = createNaturalObservation(observation);

  const content = await generateLumiResponse(
    `${LUMI_PERSONA}\n\n${ACTION_INSTRUCTIONS}`,
    `
以下是我目前實際看見和經歷的事情：

${naturalObservation}

請根據目前的處境，自行決定下一個行動及持續時間。

只能輸出以下兩個 JSON 欄位：
- action
- durationSeconds

不要輸出任何其他欄位。
`,
    true,
  );

  return parseLumiAction(content);
}

export async function checkOllamaReady(): Promise<void> {
  const response = await fetch(OLLAMA_TAGS_URL);

  if (!response.ok) {
    throw new Error(`Ollama health check failed: ${response.status}`);
  }

  const data: unknown = await response.json();

  if (!isRecord(data) || !Array.isArray(data.models)) {
    throw new Error("Invalid Ollama model list response");
  }

  const modelAvailable = data.models.some(
    (model: unknown) => isRecord(model) && model.name === getOllamaModel(),
  );

  if (!modelAvailable) {
    throw new Error(
      `Required Ollama model is unavailable: ${getOllamaModel()}`,
    );
  }
}

export async function checkGeminiReady(): Promise<void> {
  const ai = createGeminiClient();
  const model = getGeminiModel();

  await ai.models.get({ model });
}

export async function checkLumiAIReady(): Promise<void> {
  const provider = getLumiAIProvider();

  if (provider === "gemini") {
    await checkGeminiReady();
    return;
  }

  await checkOllamaReady();
}
