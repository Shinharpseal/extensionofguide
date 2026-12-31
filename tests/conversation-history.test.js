const assert = require("node:assert/strict");
const fs = require("node:fs");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(new URL("../extension/conversation-history.js", `file://${__filename}`), "utf8");
const context = { globalThis: {} };
vm.runInNewContext(source, context);
const history = context.globalThis.AINavigatorHistory;

function conversation(number) {
  return {
    createdAt: number,
    provider: "gemini",
    goal: `목표 ${number}`,
    prompt: `요청 ${number}`,
    response: `응답 ${number}`,
    screenshot: "data:image/png;base64,should-not-be-saved"
  };
}

test("keeps the newest 20 records and omits screenshot data", () => {
  const records = Array.from({ length: 20 }, (_, index) => conversation(19 - index));
  const next = history.prepend(records, conversation(20));

  assert.equal(next.length, 20);
  assert.equal(next[0].goal, "목표 20");
  assert.equal(next.at(-1).goal, "목표 1");
  assert.equal(Object.hasOwn(next[0], "screenshot"), false);
});

test("ignores invalid records loaded from storage", () => {
  const records = history.normalize([
    conversation(1),
    { ...conversation(2), response: "응답".repeat(50001) },
    null
  ]);

  assert.deepEqual(JSON.parse(JSON.stringify(records)), [{
    createdAt: 1,
    provider: "gemini",
    goal: "목표 1",
    prompt: "요청 1",
    response: "응답 1"
  }]);
});
