const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createArchiveName,
  getSessionTitle,
  isCopilotSession,
} = require("../out/sessionStore.js");

test("recognizes GitHub Copilot JSONL session metadata", () => {
  const record = JSON.stringify({
    kind: 0,
    v: {
      responderUsername: "GitHub Copilot",
      sessionId: "session-1",
    },
  });

  assert.equal(isCopilotSession(record), true);
});

test("does not mistake another agent or message text for Copilot metadata", () => {
  const records = [
    JSON.stringify({ v: { responderUsername: "Claude" } }),
    JSON.stringify({ message: "I used GitHub Copilot previously" }),
  ].join("\n");

  assert.equal(isCopilotSession(records), false);
});

test("ignores a partial final JSONL record", () => {
  const records = [
    JSON.stringify({ v: { responderUsername: "GitHub Copilot" } }),
    '{"kind":',
  ].join("\n");

  assert.equal(isCopilotSession(records), true);
});

test("uses a Copilot CLI initial prompt as a readable archive name", () => {
  const events = [
    JSON.stringify({
      type: "hook.start",
      data: { hookType: "sessionStart", input: { initialPrompt: "Chat2 funciona" } },
    }),
  ].join("\n");

  assert.equal(getSessionTitle(events), "Chat2 funciona");
  assert.equal(
    createArchiveName(getSessionTitle(events), "a1b2c3d4-1234"),
    "Chat2 funciona--a1b2c3d4.jsonl",
  );
});

test("sanitizes titles and falls back when a title is empty", () => {
  assert.equal(createArchiveName("../A/B:*?", "abcd1234"), "A B--abcd1234.jsonl");
  assert.equal(createArchiveName("   ", "abcd1234"), "Copilot chat--abcd1234.jsonl");
});
