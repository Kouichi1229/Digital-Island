import { randomUUID } from "node:crypto";
import { checkLumiAIReady, decideLumiAction } from "./lumi-ai";
import type { LumiAction } from "./lumi-action";
import { appendLumiEvent } from "./lumi-storage";

export type LumiControllerState = "idle" | "deciding" | "acting" | "error";

export type LumiActionExecution = LumiAction & {
  actionId: string;
};

const STATE_TIMEOUT_MS = 30_000;

let currentState: LumiControllerState = "idle";
let activeActionId: string | null = null;
let activeDecisionToken = 0;

let decisionTimeout: ReturnType<typeof setTimeout> | null = null;
let actionTimeout: ReturnType<typeof setTimeout> | null = null;

let isRecovering = false;

const RECOVERY_DELAYS_MS = [30_000, 60_000, 120_000, 240_000, 300_000];

let recoveryAttemptIndex = 0;
let recoveryTimer: ReturnType<typeof setTimeout> | null = null;

const ALLOWED_TRANSITIONS: Record<LumiControllerState, LumiControllerState[]> =
  {
    idle: ["deciding"],
    deciding: ["acting", "idle", "error"],
    acting: ["idle", "error"],
    error: ["idle"],
  };

export function getLumiControllerState(): LumiControllerState {
  return currentState;
}

function setLumiControllerState(nextState: LumiControllerState): void {
  const allowedStates = ALLOWED_TRANSITIONS[currentState];

  if (!allowedStates.includes(nextState)) {
    throw new Error(
      `Invalid Lumi controller state transition: ${currentState} -> ${nextState}`,
    );
  }

  currentState = nextState;
}

function clearDecisionTimeout(): void {
  if (decisionTimeout !== null) {
    clearTimeout(decisionTimeout);
    decisionTimeout = null;
  }
}

function clearActionTimeout(): void {
  if (actionTimeout !== null) {
    clearTimeout(actionTimeout);
    actionTimeout = null;
  }
}

function resetToIdle(reason: string): void {
  clearDecisionTimeout();
  clearActionTimeout();

  activeDecisionToken += 1;
  activeActionId = null;

  if (currentState === "deciding" || currentState === "acting") {
    setLumiControllerState("idle");
  }

  console.warn(`[Lumi Controller] ${reason} Controller reset to idle.`);
}

function scheduleAutomaticRecovery(): void {
  if (currentState !== "error" || isRecovering || recoveryTimer !== null) {
    return;
  }

  const delay =
    RECOVERY_DELAYS_MS[
      Math.min(recoveryAttemptIndex, RECOVERY_DELAYS_MS.length - 1)
    ];

  recoveryAttemptIndex = Math.min(
    recoveryAttemptIndex + 1,
    RECOVERY_DELAYS_MS.length - 1,
  );

  console.log(
    `[Lumi Recovery] Next recovery check in ${delay / 1000} seconds.`,
  );

  recoveryTimer = setTimeout(() => {
    recoveryTimer = null;

    void attemptRecovery().catch((error) => {
      console.warn("[Lumi Recovery] Recovery check failed:", error);
      scheduleAutomaticRecovery();
    });
  }, delay);
}

async function attemptRecovery(): Promise<void> {
  if (currentState !== "error") {
    throw new Error(
      `Cannot recover Lumi controller while controller is ${currentState}`,
    );
  }

  if (isRecovering) {
    throw new Error("Lumi controller recovery is already in progress");
  }

  isRecovering = true;

  try {
    await checkLumiAIReady();

    if (currentState !== "error") {
      throw new Error(
        `Lumi controller state changed during recovery: ${currentState}`,
      );
    }

    setLumiControllerState("idle");
    recoveryAttemptIndex = 0;

    console.log(
      "[Lumi Recovery] AI provider check succeeded. Controller is idle.",
    );
  } finally {
    isRecovering = false;
  }
}

export function requestLumiAction(
  observation: string,
): Promise<LumiActionExecution> {
  if (currentState !== "idle") {
    throw new Error(
      `Cannot request Lumi action while controller is ${currentState}`,
    );
  }

  clearDecisionTimeout();
  clearActionTimeout();

  const decisionToken = ++activeDecisionToken;

  setLumiControllerState("deciding");

  return decideAndCreateAction(observation, decisionToken);
}

async function decideAndCreateAction(
  observation: string,
  decisionToken: number,
): Promise<LumiActionExecution> {
  try {
    const decisionPromise = decideLumiAction(observation);

    const timeoutPromise = new Promise<never>((_, reject) => {
      decisionTimeout = setTimeout(() => {
        if (
          decisionToken === activeDecisionToken &&
          currentState === "deciding"
        ) {
          resetToIdle("Decision timed out after 30 seconds.");
        }

        reject(new Error("Lumi action decision timed out after 30 seconds"));
      }, STATE_TIMEOUT_MS);
    });

    const action = await Promise.race([decisionPromise, timeoutPromise]);

    if (decisionToken !== activeDecisionToken || currentState !== "deciding") {
      throw new Error("Lumi decision expired and was discarded");
    }

    clearDecisionTimeout();

    const actionId = randomUUID();

    // 記錄 Lumi 的行動決策
    appendLumiEvent("action_decision", {
      observation,
      action: action.action,
      durationSeconds: action.durationSeconds,
      actionId,
    });

    activeActionId = actionId;
    setLumiControllerState("acting");

    actionTimeout = setTimeout(() => {
      if (currentState === "acting" && activeActionId === actionId) {
        resetToIdle("Action completion was not received within 30 seconds.");
      }
    }, STATE_TIMEOUT_MS);

    return {
      ...action,
      actionId,
    };
  } catch (error) {
    clearDecisionTimeout();

    if (decisionToken === activeDecisionToken && currentState === "deciding") {
      activeActionId = null;
      setLumiControllerState("error");

      scheduleAutomaticRecovery();
    }

    throw error;
  }
}

export function completeLumiAction(actionId: string): void {
  if (currentState !== "acting") {
    throw new Error(
      `Cannot complete Lumi action while controller is ${currentState}`,
    );
  }

  if (actionId !== activeActionId) {
    throw new Error(
      `Lumi action ID mismatch: expected ${activeActionId}, received ${actionId}`,
    );
  }

  // 記錄行動完成
  appendLumiEvent("action_completed", {
    actionId,
  });

  clearActionTimeout();

  activeActionId = null;

  setLumiControllerState("idle");

  console.log("[Lumi Controller] Action completed. Controller is idle.");
}

export async function recoverLumiController(): Promise<void> {
  if (currentState !== "error") {
    throw new Error(
      `Cannot recover Lumi controller while controller is ${currentState}`,
    );
  }

  if (isRecovering) {
    throw new Error("Lumi controller recovery is already in progress");
  }

  if (recoveryTimer !== null) {
    clearTimeout(recoveryTimer);
    recoveryTimer = null;
  }

  try {
    await attemptRecovery();
  } catch (error) {
    scheduleAutomaticRecovery();
    throw error;
  }
}
