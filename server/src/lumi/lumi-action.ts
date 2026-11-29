export type LumiActionType =
  | "move_up"
  | "move_down"
  | "move_left"
  | "move_right"
  | "stop";

export type LumiAction = {
  action: LumiActionType;
  durationSeconds: number;
};

export const MIN_ACTION_DURATION_SECONDS = 2;
export const MAX_ACTION_DURATION_SECONDS = 5;

const VALID_ACTIONS: LumiActionType[] = [
  "move_up",
  "move_down",
  "move_left",
  "move_right",
  "stop",
];

export function parseLumiAction(content: string): LumiAction {
  let parsed: unknown;

  try {
    parsed = JSON.parse(content);
  } catch {
    throw new Error("Lumi AI returned invalid JSON");
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("Lumi AI action must be an object");
  }

  const candidate = parsed as Record<string, unknown>;

  if (
    typeof candidate.action !== "string" ||
    !VALID_ACTIONS.includes(candidate.action as LumiActionType)
  ) {
    throw new Error("Lumi AI returned an invalid action");
  }

  const rawDuration = candidate.durationSeconds;

  if (typeof rawDuration !== "number" || !Number.isFinite(rawDuration)) {
    throw new Error("Lumi AI action duration must be a valid number");
  }

  const durationSeconds = Math.min(
    MAX_ACTION_DURATION_SECONDS,
    Math.max(MIN_ACTION_DURATION_SECONDS, Math.round(rawDuration)),
  );

  return {
    action: candidate.action as LumiActionType,
    durationSeconds,
  };
}
