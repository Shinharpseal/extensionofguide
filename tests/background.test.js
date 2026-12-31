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

test("injects coordinate helpers and forwards page-relative overlay mode", async () => {
  const runtimeListeners = [];
  const injectedFiles = [];
  const sentMessages = [];
  const tab = { id: 11, url: "https://example.com/settings" };
  const chrome = {
    runtime: {
      onInstalled: { addListener() {} },
      onMessage: { addListener(listener) { runtimeListeners.push(listener); } }
    },
    sidePanel: { setPanelBehavior: async () => {} },
    tabs: {
      get: async () => tab,
      sendMessage: async (tabId, message) => {
        sentMessages.push({ tabId, message });
        return { ok: true };
      }
    },
    scripting: {
      executeScript: async ({ files }) => injectedFiles.push(...files)
    }
  };
  vm.runInNewContext(source, { chrome, console, Promise, Error, Number });

  const response = await new Promise((resolve) => {
    const listener = runtimeListeners[0];
    assert.equal(listener({
      type: "navigator:overlay",
      command: "show",
      step: { target: { left: 0.1, top: 0.5, width: 0.2, height: 0.01 } },
      stepNumber: 1,
      stepCount: 2,
      coordinateSpace: "page",
      tabId: tab.id
    }, {}, resolve), true);
  });

  assert.deepEqual(response, { ok: true });
  assert.deepEqual(injectedFiles, ["workflow.js", "content.js"]);
  assert.equal(sentMessages[0].tabId, tab.id);
  assert.equal(sentMessages[0].message.coordinateSpace, "page");
});

test("reports a provider as connected when its composer is ready", async () => {
  const runtimeListeners = [];
  const executeCalls = [];
  const pageTab = { id: 11, windowId: 1, url: "https://example.com" };
  const aiTab = { id: 22, status: "complete", url: "https://gemini.google.com/app" };
  const chrome = {
    runtime: {
      onInstalled: { addListener() {} },
      onMessage: { addListener(listener) { runtimeListeners.push(listener); } }
    },
    sidePanel: { setPanelBehavior: async () => {} },
    permissions: { contains: async () => true },
    tabs: {
      query: async (query) => query.url ? [aiTab] : [pageTab],
      get: async () => aiTab,
      onUpdated: { addListener() {}, removeListener() {} }
    },
    scripting: {
      executeScript: async (details) => {
        executeCalls.push(details);
        return [{ result: true }];
      }
    }
  };
  vm.runInNewContext(source, { chrome, console, setTimeout, clearTimeout, Promise, Error, Number });

  const response = await new Promise((resolve) => {
    assert.equal(runtimeListeners[0]({
      type: "navigator:check-provider",
      provider: "gemini"
    }, {}, resolve), true);
  });

  assert.equal(response.ok, true);
  assert.equal(response.response.connected, true);
  assert.equal(executeCalls.length, 1);
  assert.equal(executeCalls[0].target.tabId, aiTab.id);
  assert.equal(typeof executeCalls[0].func, "function");
});
