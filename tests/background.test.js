const assert = require("node:assert/strict");
const fs = require("node:fs");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(new URL("../extension/background.js", `file://${__filename}`), "utf8");

test("sends a plan request through the already-open selected AI tab", async () => {
  const runtimeListeners = [];
  const queries = [];
  const injectedFiles = [];
  const sentMessages = [];
  let createdTab = false;
  const screenshot = "data:image/png;base64,c2NyZWVuc2hvdA==";
  const pageTab = { id: 11, windowId: 1, url: "https://example.com/settings" };
  const aiTab = { id: 22, status: "complete", url: "https://chatgpt.com/" };
  const chrome = {
    runtime: {
      onInstalled: { addListener() {} },
      onMessage: { addListener(listener) { runtimeListeners.push(listener); } }
    },
    sidePanel: { setPanelBehavior: async () => {} },
    permissions: { contains: async () => true },
    tabs: {
      query: async (query) => {
        queries.push(query);
        return query.active ? [pageTab] : [aiTab];
      },
      create: async () => {
        createdTab = true;
        return aiTab;
      },
      get: async () => aiTab,
      sendMessage: async (tabId, message) => {
        sentMessages.push({ tabId, message });
        return {
          ok: true,
          response: '{"task":"설정","steps":[{"step":1,"goal":"설정 열기","expected_element":"메뉴","completion_condition":"설정 화면 표시","target":{"left":0.1,"top":0.2,"width":0.3,"height":0.1}}]}'
        };
      },
      onUpdated: { addListener() {}, removeListener() {} }
    },
    scripting: {
      executeScript: async ({ files }) => injectedFiles.push(...files)
    }
  };
  vm.runInNewContext(source, { chrome, console, setTimeout, clearTimeout, Promise, Error, Number });

  const response = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("background response timed out")), 1000);
    const listener = runtimeListeners[0];
    assert.equal(listener({
      type: "navigator:generate-plan",
      provider: "chatgpt",
      prompt: "화면을 보고 계획하세요.",
      pageTabId: pageTab.id,
      screenshot
    }, {}, (value) => {
      clearTimeout(timer);
      resolve(value);
    }), true);
  });

  assert.equal(response.ok, true);
  assert.equal(response.response.tabId, pageTab.id);
  assert.equal(queries.length, 2);
  assert.equal(queries[1].url, "https://chatgpt.com/*");
  assert.equal(createdTab, false);
  assert.deepEqual(injectedFiles, ["ai-bridge.js"]);
  assert.equal(sentMessages[0].tabId, aiTab.id);
  assert.equal(sentMessages[0].message.prompt, "화면을 보고 계획하세요.");
  assert.equal(sentMessages[0].message.screenshot, screenshot);
});
