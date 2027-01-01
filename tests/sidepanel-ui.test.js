const assert = require("node:assert/strict");
const fs = require("node:fs");
const test = require("node:test");

const html = fs.readFileSync(
  new URL("../extension/sidepanel.html", `file://${__filename}`),
  "utf8"
);
const script = fs.readFileSync(
  new URL("../extension/sidepanel.js", `file://${__filename}`),
  "utf8"
);

test("shows the setup, question, tutorial, and progress sections in order", () => {
  const sectionIds = [
    "providers-label",
    "goal-label",
    "overview-title",
    "ask-title",
    "ai-answer",
    "workflow-title",
    "tutorial-title",
    "progress-question-title",
    "plan-response-label"
  ];
  const positions = sectionIds.map((id) => html.indexOf(`id="${id}"`));

  assert.ok(positions.every((position) => position >= 0));
  assert.deepEqual(positions, [...positions].sort((left, right) => left - right));
});

test("places a usable quick-start guide beside reset", () => {
  const guideButton = html.indexOf('id="open-guide-button"');
  const resetButton = html.indexOf('id="reset-button"');

  assert.ok(guideButton >= 0 && resetButton > guideButton);
  assert.match(html, /<dialog[^>]*id="guide-dialog"/);
  assert.match(script, /guideDialog\.showModal\(\)/);
  assert.match(script, /guideDialog\.close\(\)/);
  assert.match(html, /01 · AI 선택/);
  assert.match(html, /11 · AI 응답/);
});

test("requires opening the AI website before the connection check is enabled", () => {
  const openButton = html.indexOf('id="open-ai-button"');
  const connectButton = html.indexOf('id="check-connection-button"');

  assert.ok(openButton >= 0 && connectButton > openButton);
  assert.match(html, /id="open-ai-button"[^>]*disabled>02 · AI 웹사이트 열기/);
  assert.match(html, /id="check-connection-button"[^>]*disabled>03 · 연결 확인/);
  assert.match(script, /providerTabOpened = true;\s*providerTabId = tab\.id/);
  assert.match(script, /elements\.checkConnection\.disabled = busy \|\| !provider \|\| !providerTabOpened/);
});

test("opens the provider in a background tab in the current window without requiring host access first", () => {
  assert.match(script, /urlPattern: "https:\/\/gemini\.google\.com\/\*"/);
  assert.match(script, /urlPattern: "https:\/\/chatgpt\.com\/\*"/);
  assert.match(script, /const tabs = permitted\s*\?\s*await chrome\.tabs\.query\(\{ url: provider\.urlPattern \}\)\s*:\s*\[\]/);
  assert.match(script, /\.filter\(\(tab\) => Number\.isInteger\(tab\.id\) && tab\.windowId === currentWindowId\)/);
  assert.match(script, /chrome\.tabs\.create\(\{\s*url: provider\.url,\s*active: false,\s*\.\.\.\(Number\.isInteger\(currentWindowId\) \? \{ windowId: currentWindowId \} : \{\}\)/);
  assert.match(script, /const tab = existingTab\s*\?\s*existingTab\s*:\s*await chrome\.tabs\.create/);
  assert.match(script, /announce\(permitted\s*\?/);
  assert.match(script, /웹사이트를 백그라운드 탭으로 열었습니다/);
});

test("shows AI-site recovery steps whenever an AI request fails", () => {
  assert.match(script, /function getAIRecoveryHint\(\) \{\s*return " '02 · AI 웹사이트 열기'.*'03 · 연결 확인'/);
  assert.ok(script.includes("질문을 처리하지 못했습니다: ${error.message}${getAIRecoveryHint()}"));
  assert.ok(script.includes("const message = `${error.message}${getAIRecoveryHint()}`;"));
  assert.ok(script.includes("진행 상황을 확인하지 못했습니다: ${message}"));
});

test("keeps the page-plan button actionable and uses an explicit consent dialog", () => {
  assert.match(html, /id="build-plan-prompt-button" type="button">/);
  assert.match(html, /<dialog[^>]*id="page-data-consent-dialog"/);
  assert.match(html, /id="allow-page-data-button"/);
  assert.match(html, /id="decline-page-data-button"/);
  assert.match(script, /elements\.generatePlan\.disabled = busy/);
  assert.match(script, /if \(!await confirmPageDataConsent\(/);
  assert.match(script, /elements\.pageDataConsentDialog\.showModal\(\)/);
  assert.doesNotMatch(script, /window\.confirm/);
});
