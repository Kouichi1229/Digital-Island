import { GoogleGenAI, Type } from "@google/genai";
import { LUMI_PERSONA } from "./lumi-persona";
import { parseLumiAction, type LumiAction } from "./lumi-action";

const OLLAMA_API_URL = "http://localhost:11434/api/chat";
const OLLAMA_TAGS_URL = "http://localhost:11434/api/tags";

const MEAT_FARM_POSITION = {
  x: 528,
  y: 480,
};

const RESOURCE_DETECTION_DISTANCE = 240;

export type LumiAIResponse = {
  content: string;
};

type LumiAIProvider = "gemini" | "ollama";

type ObservationRecord = Record<string, unknown>;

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
 * 不將時間數字直接提供給 Lumi。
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
 * 將英文圖層名稱轉換成生活化的環境描述。
 * 未知圖層不會直接交給模型。
 */
function describeTerrain(layerName: string): string | null {
  const terrainDescriptions: Record<string, string> = {
    Ocean: "附近可以看到海水",
    Shore: "附近是沙灘",
    Island_Ground: "你正走在島上的草地",
    Cliff_Details: "附近有岩石地形",
    Rocks: "附近有一些岩石",
    Nature: "附近有樹木和自然植被",
  };

  return terrainDescriptions[layerName] ?? null;
}

/**
 * 根據 Lumi 的面向，將資源位置轉換成相對方位。
 * 座標只在程式內部使用，不會傳給模型。
 */
function describeRelativeDirection(
  originX: number,
  originY: number,
  targetX: number,
  targetY: number,
  facing: string,
): string {
  const dx = targetX - originX;
  const dy = targetY - originY;

  let forwardX = 0;
  let forwardY = 1;

  switch (facing) {
    case "up":
      forwardY = -1;
      break;

    case "down":
      forwardY = 1;
      break;

    case "left":
      forwardX = -1;
      forwardY = 0;
      break;

    case "right":
      forwardX = 1;
      forwardY = 0;
      break;
  }

  const rightX = -forwardY;
  const rightY = forwardX;

  const forwardDistance = dx * forwardX + dy * forwardY;
  const rightDistance = dx * rightX + dy * rightY;

  const vertical =
    forwardDistance > 12 ? "前方" : forwardDistance < -12 ? "後方" : "";

  const horizontal =
    rightDistance > 12 ? "右側" : rightDistance < -12 ? "左側" : "";

  if (vertical && horizontal) {
    return `${horizontal}${vertical}`;
  }

  if (vertical) {
    return vertical;
  }

  if (horizontal) {
    return horizontal;
  }

  return "身邊";
}

/**
 * 將距離轉成生活化文字。
 * 不輸出座標、像素或任何距離數字。
 */
function describeDistance(distance: number): string {
  if (distance <= 60) {
    return "就在旁邊";
  }

  if (distance <= 140) {
    return "就在附近";
  }

  return "在不遠處";
}

/**
 * 只描述非食物資源。
 * 食物方向由 describeFoodGuidance 統一處理，
 * 避免飢餓值足夠時仍然提示紅莓方向。
 */
function describeResources(
  resources: unknown,
  lumiX: number,
  lumiY: number,
  facing: string,
): string[] {
  if (!Array.isArray(resources)) {
    return [];
  }

  const descriptions: string[] = [];

  for (const item of resources) {
    if (!isRecord(item)) {
      continue;
    }

    const type = getString(item, "type");
    const x = getNumber(item, "x");
    const y = getNumber(item, "y");

    if (type !== "branch" || x === null || y === null) {
      continue;
    }

    const dx = x - lumiX;
    const dy = y - lumiY;
    const distance = Math.sqrt(dx * dx + dy * dy);

    if (distance > RESOURCE_DETECTION_DISTANCE) {
      continue;
    }

    const direction = describeRelativeDirection(lumiX, lumiY, x, y, facing);

    descriptions.push(`${direction}${describeDistance(distance)}有一些樹枝`);
  }

  return descriptions;
}

/**
 * 根據飢餓程度，尋找最近的食物來源。
 *
 * 食物來源：
 * - 紅莓：由 resources 提供座標。
 * - 肉田：使用 IslandScene 中肉田的固定位置。
 *
 * 只有飢餓值低於 60 時才會提供方向。
 */
function describeFoodGuidance(
  resources: unknown,
  hunger: number | null,
  lumiX: number,
  lumiY: number,
  facing: string,
): string[] {
  if (hunger === null || hunger >= 60) {
    return [];
  }

  const foodSources: Array<{
    name: string;
    x: number;
    y: number;
    distance: number;
  }> = [];

  const meatFarmDx = MEAT_FARM_POSITION.x - lumiX;
  const meatFarmDy = MEAT_FARM_POSITION.y - lumiY;
  const meatFarmDistance = Math.sqrt(
    meatFarmDx * meatFarmDx + meatFarmDy * meatFarmDy,
  );

  if (meatFarmDistance <= RESOURCE_DETECTION_DISTANCE) {
    foodSources.push({
      name: "肉田",
      x: MEAT_FARM_POSITION.x,
      y: MEAT_FARM_POSITION.y,
      distance: meatFarmDistance,
    });
  }

  if (Array.isArray(resources)) {
    for (const item of resources) {
      if (!isRecord(item)) {
        continue;
      }

      if (getString(item, "type") !== "fruit") {
        continue;
      }

      const x = getNumber(item, "x");
      const y = getNumber(item, "y");

      if (x === null || y === null) {
        continue;
      }

      const dx = x - lumiX;
      const dy = y - lumiY;
      const distance = Math.sqrt(dx * dx + dy * dy);

      if (distance > RESOURCE_DETECTION_DISTANCE) {
        continue;
      }

      foodSources.push({
        name: "紅莓",
        x,
        y,
        distance,
      });
    }
  }

  if (foodSources.length === 0) {
    return ["肚子有點餓，可以留意附近是否有紅莓或肉田"];
  }

  foodSources.sort((a, b) => a.distance - b.distance);

  const nearest = foodSources[0];

  const direction = describeRelativeDirection(
    lumiX,
    lumiY,
    nearest.x,
    nearest.y,
    facing,
  );

  return [
    `肚子有點餓，${direction}${describeDistance(nearest.distance)}有${nearest.name}可以吃`,
  ];
}

/**
 * 根據口渴程度，尋找最近的淡水池。
 *
 * 只接受 EnvironmentPerception 標記為 freshwater 的觀察。
 * Ocean 與 Shore 的 seawater 不會被當成飲用水。
 */
function describeWaterGuidance(
  environment: ObservationRecord | null,
  thirst: number | null,
  lumiX: number,
  lumiY: number,
  facing: string,
): string[] {
  if (thirst === null || thirst >= 60) {
    return [];
  }

  if (!environment || !Array.isArray(environment.nearbyTiles)) {
    return ["開始有點口渴了，想找可以喝的淡水"];
  }

  const freshwaterTiles: Array<{
    x: number;
    y: number;
    distance: number;
  }> = [];

  for (const tile of environment.nearbyTiles) {
    if (!isRecord(tile)) {
      continue;
    }

    if (getString(tile, "waterSource") !== "freshwater") {
      continue;
    }

    const x = getNumber(tile, "x");
    const y = getNumber(tile, "y");

    if (x === null || y === null) {
      continue;
    }

    const dx = x - lumiX;
    const dy = y - lumiY;
    const distance = Math.sqrt(dx * dx + dy * dy);

    freshwaterTiles.push({
      x,
      y,
      distance,
    });
  }

  if (freshwaterTiles.length === 0) {
    return ["開始有點口渴了，想找可以喝的淡水"];
  }

  freshwaterTiles.sort((a, b) => a.distance - b.distance);

  const nearest = freshwaterTiles[0];

  const direction = describeRelativeDirection(
    lumiX,
    lumiY,
    nearest.x,
    nearest.y,
    facing,
  );

  return [
    `開始有點口渴，${direction}${describeDistance(nearest.distance)}有可以飲用的淡水池`,
  ];
}

/**
 * 將飢餓與口渴數值轉換成生活化描述。
 * 不讓模型看到原始數值。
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
      descriptions.push("肚子非常餓，現在很需要找食物");
    } else if (hunger < 60) {
      descriptions.push("肚子開始餓了");
    } else if (hunger <= 75) {
      descriptions.push("稍微有一點餓");
    } else {
      descriptions.push("目前吃得很飽，暫時不太需要食物");
    }
  }

  if (thirst !== null) {
    if (thirst <= 20) {
      descriptions.push("非常口渴，現在很需要補充水分");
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
 * 將近期經驗轉換成 Lumi 能理解的生活記憶。
 */
function describeExperiences(environment: ObservationRecord | null): string[] {
  if (!environment || !Array.isArray(environment.experiences)) {
    return [];
  }

  return environment.experiences.filter(
    (experience): experience is string =>
      typeof experience === "string" && experience.trim().length > 0,
  );
}

/**
 * 將原始 JSON 快照轉換成 Lumi 的生活化觀察。
 *
 * 重要：
 * - 不輸出座標。
 * - 不輸出像素距離。
 * - 不輸出 ID。
 * - 不輸出 Tile Index。
 * - 不輸出英文圖層名稱。
 * - 不輸出原始 JSON。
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

  const lumiX = x ?? (environment ? getNumber(environment, "centerX") : null);

  const lumiY = y ?? (environment ? getNumber(environment, "centerY") : null);

  const needs = isRecord(parsed.needs) ? parsed.needs : null;

  const hunger = needs ? getNumber(needs, "hunger") : null;
  const thirst = needs ? getNumber(needs, "thirst") : null;

  const timeDescription = describeGameTime(parsed.gameTime);

  if (timeDescription) {
    descriptions.push(timeDescription);
  }

  if (isMoving) {
    descriptions.push("我現在正在移動");
  } else {
    descriptions.push("我現在停在原地");
  }

  const directionDescriptions: Record<string, string> = {
    up: "面向前方",
    down: "面向後方",
    left: "面向左側",
    right: "面向右側",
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
  }

  if (lumiX !== null && lumiY !== null) {
    descriptions.push(
      ...describeResources(parsed.resources, lumiX, lumiY, direction),
    );

    descriptions.push(
      ...describeFoodGuidance(
        parsed.resources,
        hunger,
        lumiX,
        lumiY,
        direction,
      ),
    );

    descriptions.push(
      ...describeWaterGuidance(environment, thirst, lumiX, lumiY, direction),
    );
  }

  descriptions.push(...describeNeeds(parsed.needs));

  descriptions.push(...describeExperiences(environment));

  if (hunger !== null && thirst !== null && hunger >= 60 && thirst >= 60) {
    descriptions.push(
      "目前不需要急著尋找食物或水，可以往島嶼北方或地勢較高的地方探索，看看有沒有新的發現",
    );
  }

  if (descriptions.length === 0) {
    return "我正在看看周圍的環境，暫時還沒有注意到什麼特別的事情。";
  }

  return descriptions.join("。\n");
}

const OBSERVATION_INSTRUCTIONS = `
你是一隻生活在島嶼上的小生物 Lumi。

以下資料已經轉換成你能自然理解的生活經驗，而不是遊戲系統資料。

# Observation Rules

1. 只根據提供的生活化描述理解目前環境。
2. 不要猜測沒有出現在描述中的物品、動物、天氣或事件。
3. 不要把自己當成遊戲角色或 AI。
4. 不要提到座標、距離數字、圖層、ID、像素、JSON 或任何技術資訊。
5. 不需要逐條複述環境描述。
6. 不需要每次都找到有趣的事情。
7. 不要憑空創造飢餓、口渴、疲倦等身體感受。
8. 可以自然地表達好奇、期待、疑問、心情或當下的感受。
9. 如果附近沒有值得注意的事情，可以單純說說現在的心情。
10. 使用自然、簡短的繁體中文。
11. 近期經驗是你剛才實際經歷的事情，可以自然地回想或提及，不要把它當成尚未發生的事情。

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
- durationSeconds 必須是 180 到 300 之間的整數。
- 時間單位是現實世界的秒數，不是遊戲世界的秒數。
- 每次行動會持續 3 到 5 分鐘。
- stop 也必須選擇等待時間。
- 行動結束後，你會重新觀察環境，再決定下一次行動。

# Autonomy

- 你可以自由選擇移動或停止。
- 不需要為了探索而強迫自己移動。
- 不需要每次都改變行動。
- 可以根據目前觀察決定繼續探索、改變方向或保持靜止。
- 不得假設自己已經完成尚未執行的行動。

# Output Format

只輸出 JSON，不要加入 Markdown 或其他文字。

格式：

{
  "action": "move_right",
  "durationSeconds": 180
}

action 必須是五種合法行動之一。
durationSeconds 必須是 180 到 300 之間的整數。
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
    typeof data !== "object" ||
    data === null ||
    !("message" in data) ||
    typeof data.message !== "object" ||
    data.message === null ||
    !("content" in data.message) ||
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
                      minimum: 180,
                      maximum: 300,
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
 * 只將生活化描述交給 AI，不傳送原始遊戲 JSON。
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
 * 保留完整觀察資料，讓 AI 可以使用精確資訊判斷行動。
 */
export async function decideLumiAction(
  observation: string,
): Promise<LumiAction> {
  const content = await generateLumiResponse(
    `${LUMI_PERSONA}\n\n${ACTION_INSTRUCTIONS}`,
    `
以下是遊戲系統提供的真實觀察資料：

${observation}

請根據目前的情況，自行決定下一個行動及持續時間。

重要：
1. 觀察資料只用來幫助你決定行動，不是輸出內容。
2. 不得輸出座標、tileIndex、layer 或其他環境欄位。
3. 只能輸出以下兩個 JSON 欄位：action、durationSeconds。
4. action 必須是 move_up、move_down、move_left、move_right、stop 其中之一。
5. durationSeconds 必須是 180 到 300 的整數。
6. 不要輸出任何其他欄位。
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

  if (
    typeof data !== "object" ||
    data === null ||
    !("models" in data) ||
    !Array.isArray(data.models)
  ) {
    throw new Error("Invalid Ollama model list response");
  }

  const modelAvailable = data.models.some(
    (model: unknown) =>
      typeof model === "object" &&
      model !== null &&
      "name" in model &&
      model.name === getOllamaModel(),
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
