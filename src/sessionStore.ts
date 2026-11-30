const COPILOT_DISPLAY_NAME = "github copilot";

export function getSessionTitle(jsonl: string): string | undefined {
  for (const line of jsonl.split(/\r?\n/)) {
    if (!line.trim()) {
      continue;
    }

    try {
      const event: unknown = JSON.parse(line);
      const title = getInitialPrompt(event);
      if (title) {
        return title;
      }
    } catch {
      // The final JSONL record can be incomplete while VS Code is writing it.
    }
  }

  return undefined;
}

export function createArchiveName(
  title: string | undefined,
  sessionId: string,
): string {
  const safeTitle = title
    ?.normalize("NFKC")
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[. ]+|[. ]+$/g, "")
    .slice(0, 80);
  const fileTitle = safeTitle || "Copilot chat";
  const safeId = sessionId.replace(/[^a-zA-Z0-9-]/g, "").slice(0, 8) || "session";
  return `${fileTitle}--${safeId}.jsonl`;
}

export function isCopilotSession(jsonl: string): boolean {
  for (const line of jsonl.split(/\r?\n/)) {
    if (!line.trim()) {
      continue;
    }

    try {
      if (containsCopilotIdentity(JSON.parse(line))) {
        return true;
      }
    } catch {
      // The final JSONL record can be incomplete while VS Code is writing it.
    }
  }

  return false;
}

function getInitialPrompt(value: unknown): string | undefined {
  if (Array.isArray(value)) {
    for (const entry of value) {
      const prompt = getInitialPrompt(entry);
      if (prompt) {
        return prompt;
      }
    }
    return undefined;
  }

  if (value === null || typeof value !== "object") {
    return undefined;
  }

  const record = value as Record<string, unknown>;
  if (
    record.type === "hook.start" &&
    isRecord(record.data) &&
    isRecord(record.data.input) &&
    typeof record.data.input.initialPrompt === "string"
  ) {
    return record.data.input.initialPrompt;
  }
  if (
    record.type === "user.message" &&
    isRecord(record.data) &&
    typeof record.data.content === "string"
  ) {
    return record.data.content;
  }
  if (record.kind === 0 && isRecord(record.v)) {
    if (typeof record.v.customTitle === "string") {
      return record.v.customTitle;
    }
    if (typeof record.v.responderUsername === "string") {
      return undefined;
    }
  }

  return undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function containsCopilotIdentity(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.some(containsCopilotIdentity);
  }

  if (value === null || typeof value !== "object") {
    return false;
  }

  for (const [key, nestedValue] of Object.entries(value)) {
    const normalizedKey = key.toLowerCase();
    if (
      typeof nestedValue === "string" &&
      ((normalizedKey === "responderusername" &&
        nestedValue.toLowerCase().startsWith(COPILOT_DISPLAY_NAME)) ||
        ((normalizedKey === "responderid" ||
          normalizedKey === "participantid") &&
          nestedValue.toLowerCase().includes("github.copilot")))
    ) {
      return true;
    }

    if (containsCopilotIdentity(nestedValue)) {
      return true;
    }
  }

  return false;
}
