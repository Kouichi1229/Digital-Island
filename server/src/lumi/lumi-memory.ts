import { appendLumiEvent } from "./lumi-storage";

export type LumiObservationMemory = {
  id: number;
  timestamp: string;
  description: string;
};

export type LumiExperienceMemory = {
  id: number;
  timestamp: string;
  event: string;
};

export type LumiThoughtMemory = {
  id: number;
  timestamp: string;
  content: string;
  category: "interest" | "question" | "plan" | "reflection";
};

export type LumiJournalEntry = {
  id: number;
  timestamp: string;
  content: string;
};

export type LumiMemory = {
  sessionStartedAt: string;
  observations: LumiObservationMemory[];
  experiences: LumiExperienceMemory[];
  thoughts: LumiThoughtMemory[];
  journal: LumiJournalEntry[];
};

const memory: LumiMemory = {
  sessionStartedAt: new Date().toISOString(),
  observations: [],
  experiences: [],
  thoughts: [],
  journal: [],
};

let memorySequence = 0;

function nextMemoryId(): number {
  memorySequence += 1;
  return memorySequence;
}

export function getLumiMemory(): LumiMemory {
  return {
    sessionStartedAt: memory.sessionStartedAt,
    observations: [...memory.observations],
    experiences: [...memory.experiences],
    thoughts: [...memory.thoughts],
    journal: [...memory.journal],
  };
}

export function recordObservation(description: string): void {
  const observation: LumiObservationMemory = {
    id: nextMemoryId(),
    timestamp: new Date().toISOString(),
    description,
  };

  memory.observations.push(observation);

  appendLumiEvent("observation", observation);
}

export function recordExperience(event: string): void {
  const experience: LumiExperienceMemory = {
    id: nextMemoryId(),
    timestamp: new Date().toISOString(),
    event,
  };

  memory.experiences.push(experience);

  appendLumiEvent("experience", experience);
}

export function recordThought(
  content: string,
  category: LumiThoughtMemory["category"],
): void {
  const thought: LumiThoughtMemory = {
    id: nextMemoryId(),
    timestamp: new Date().toISOString(),
    content,
    category,
  };

  memory.thoughts.push(thought);

  appendLumiEvent("thought", thought);
}

export function recordJournalEntry(content: string): void {
  const journalEntry: LumiJournalEntry = {
    id: nextMemoryId(),
    timestamp: new Date().toISOString(),
    content,
  };

  memory.journal.push(journalEntry);

  appendLumiEvent("journal", journalEntry);
}
