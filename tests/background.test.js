const assert = require("node:assert/strict");
const fs = require("node:fs");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(new URL("../extension/background.js", `file://${__filename}`), "utf8");

test("extracts visible UI metadata, omits password controls, and keeps target IDs stable", async () => {
  const runtimeListeners = [];
  const button = createInspectableElement("BUTTON", {}, "저장", {
    left: 120, top: 80, right: 220, bottom: 120, width: 100, height: 40
  });
  const password = createInspectableElement("INPUT", { type: "password" }, "", {
    left: 10, top: 10, right: 110, bottom: 50, width: 100, height: 40
  });
  const textInput = createInspectableElement("INPUT", {
    type: "text", placeholder: "검색"
  }, "", {
    left: 230, top: 80, right: 330, bottom: 120, width: 100, height: 40
  });
  const bookLink = createInspectableElement("A", {
    href: "https://example.com/books?session=private#contents"
  }, "교재", {
    left: 340, top: 80, right: 440, bottom: 120, width: 100, height: 40
  });
  textInput.value = "사용자 입력 비밀";
  const pageTab = { id: 11, windowId: 1, url: "https://example.com/settings" };
  let collector;
  const chrome = {
    runtime: {
      onInstalled: { addListener() {} },
      onMessage: { addListener(listener) { runtimeListeners.push(listener); } }
    },
    sidePanel: { setPanelBehavior: async () => {} },
    tabs: { query: async () => [pageTab] },
    scripting: {
      executeScript: async (details) => {
        if (details.func) {
          collector = details.func;
          return [{ result: collector() }];
        }
        return [];
      }
    }
  };
  const document = { querySelectorAll: () => [button, password, textInput, bookLink] };
  const context = {
    chrome,
    document,
    getComputedStyle: () => ({ display: "block", visibility: "visible", opacity: "1" }),
    window: {
      innerWidth: 1000,
      innerHeight: 700,
      scrollX: 0,
      scrollY: 0,
      location: { origin: "https://example.com" }
    },
    console,
    setTimeout,
    clearTimeout,
    Promise,
    Error,
    Number,
    Math,
    URL
  };
  vm.runInNewContext(source, context);

  const response = await new Promise((resolve) => {
    assert.equal(runtimeListeners[0]({
      type: "navigator:inspect-page",
      tabId: pageTab.id
    }, {}, resolve), true);
  });

  assert.equal(response.ok, true);
  assert.equal(response.response.pageSnapshot.elements.length, 3);
  assert.equal(response.response.pageSnapshot.pageUrl, "https://example.com");
  const [buttonInfo, inputInfo, linkInfo] = response.response.pageSnapshot.elements;
  assert.equal(buttonInfo.role, "button");
  assert.equal(buttonInfo.text, "저장");
  assert.equal(buttonInfo.rect.x, 120);
  assert.match(buttonInfo.id, /^nav-/);
  assert.equal(inputInfo.label, "검색");
  assert.equal(inputInfo.text, "");
  assert.equal(linkInfo.href, "https://example.com/books");
  assert.doesNotMatch(JSON.stringify(response.response.pageSnapshot), /사용자 입력 비밀|session=private|#contents/);
  assert.equal(password.getAttribute("data-ai-navigator-target-id"), null);
  assert.equal(collector().elements[0].id, buttonInfo.id);
});

test("extracts visible UI controls from open shadow roots", async () => {
  const runtimeListeners = [];
  const shadowButton = createInspectableElement("BUTTON", {}, "프로필 저장", {
    left: 140, top: 90, right: 250, bottom: 130, width: 110, height: 40
  });
  const shadowRoot = {
    querySelectorAll(selector) {
      return selector === "*" || selector.includes("button") ? [shadowButton] : [];
    }
  };
  const host = createInspectableElement("CUSTOM-PANEL", {}, "", {
    left: 0, top: 0, right: 500, bottom: 400, width: 500, height: 400
  });
  host.shadowRoot = shadowRoot;
  host.querySelectorAll = (selector) => selector === "*" ? [] : [];
  const pageTab = { id: 11, windowId: 1, url: "https://example.com/settings" };
  const chrome = {
    runtime: {
      onInstalled: { addListener() {} },
      onMessage: { addListener(listener) { runtimeListeners.push(listener); } }
    },
    sidePanel: { setPanelBehavior: async () => {} },
    tabs: { query: async () => [pageTab] },
    scripting: {
      executeScript: async ({ func }) => func ? [{ result: func() }] : []
    }
  };
  const document = {
    querySelectorAll(selector) {
      return selector === "*" ? [host] : [];
    }
  };
  const context = {
    chrome,
    document,
    getComputedStyle: () => ({ display: "block", visibility: "visible", opacity: "1" }),
    window: {
      innerWidth: 1000,
      innerHeight: 700,
      scrollX: 0,
      scrollY: 0,
      location: { origin: "https://example.com" }
    },
    console,
    setTimeout,
    clearTimeout,
    Promise,
    Error,
    Number,
    Math,
    URL
  };
  vm.runInNewContext(source, context);

  const response = await new Promise((resolve) => {
    runtimeListeners[0]({
      type: "navigator:inspect-page",
      tabId: pageTab.id
    }, {}, resolve);
  });

  assert.equal(response.ok, true);
  assert.equal(response.response.pageSnapshot.elements.length, 1);
  assert.equal(response.response.pageSnapshot.elements[0].text, "프로필 저장");
  assert.match(response.response.pageSnapshot.elements[0].id, /^nav-/);
  assert.match(shadowButton.getAttribute("data-ai-navigator-target-id"), /^nav-/);
});

test("sends a plain AI question through a background provider tab", async () => {
  const runtimeListeners = [];
  const sentMessages = [];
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
      query: async (query) => query.active ? [pageTab] : [aiTab],
      create: async () => {
        throw new Error("an existing provider tab should be reused");
      },
      get: async () => aiTab,
      sendMessage: async (tabId, message) => {
        sentMessages.push({ tabId, message });
        return { ok: true, response: "답변입니다." };
      },
      onUpdated: { addListener() {}, removeListener() {} }
    },
    scripting: { executeScript: async () => {} }
  };
  vm.runInNewContext(source, { chrome, console, setTimeout, clearTimeout, Promise, Error, Number });

  const response = await new Promise((resolve) => {
    assert.equal(runtimeListeners[0]({
      type: "navigator:ask-ai",
      provider: "chatgpt",
      question: "백그라운드 탭으로 질문"
    }, {}, resolve), true);
  });

  assert.equal(response.ok, true);
  assert.equal(response.response.response, "답변입니다.");
  assert.equal(sentMessages[0].tabId, aiTab.id);
  assert.equal(sentMessages[0].message.prompt, "백그라운드 탭으로 질문");
  assert.equal("screenshot" in sentMessages[0].message, false);
});

test("asks the user to open the AI site instead of silently creating a hidden tab", async () => {
  const runtimeListeners = [];
  let createdTab = false;
  const pageTab = { id: 11, windowId: 1, url: "https://example.com/settings" };
  const chrome = {
    runtime: {
      onInstalled: { addListener() {} },
      onMessage: { addListener(listener) { runtimeListeners.push(listener); } }
    },
    sidePanel: { setPanelBehavior: async () => {} },
    permissions: { contains: async () => true },
    tabs: {
      query: async (query) => query.active ? [pageTab] : [],
      create: async () => {
        createdTab = true;
        throw new Error("AI tabs must be opened explicitly");
      },
      sendMessage: async () => {
        throw new Error("no provider tab should receive a message");
      }
    }
  };
  vm.runInNewContext(source, { chrome, console, Promise, Error, Number });

  const response = await new Promise((resolve) => {
    assert.equal(runtimeListeners[0]({
      type: "navigator:ask-ai",
      provider: "chatgpt",
      question: "테스트 질문"
    }, {}, resolve), true);
  });

  assert.equal(response.ok, false);
  assert.match(response.error, /AI 웹사이트 탭이 열려 있지 않습니다/);
  assert.equal(createdTab, false);
});

test("sends a plan request through the already-open selected AI tab", async () => {
  const runtimeListeners = [];
  const queries = [];
  const injectedFiles = [];
  const sentMessages = [];
  let createdTab = false;
  const pageSnapshot = {
    viewport: { width: 1000, height: 700, scrollX: 0, scrollY: 0 },
    elements: [{
      id: "nav-example-1",
      role: "button",
      label: "",
      text: "저장",
      rect: { x: 120, y: 80, width: 100, height: 40 }
    }]
  };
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
      pageSnapshot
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
  assert.equal("screenshot" in sentMessages[0].message, false);
});

function createInspectableElement(tagName, attributes, text, rect) {
  const storedAttributes = { ...attributes };
  return {
    tagName,
    href: attributes.href,
    innerText: text,
    textContent: text,
    isContentEditable: false,
    getAttribute(name) {
      return storedAttributes[name] ?? null;
    },
    setAttribute(name, value) {
      storedAttributes[name] = value;
    },
    getBoundingClientRect() {
      return rect;
    }
  };
}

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

test("does not create an AI site tab when checking an unopened provider", async () => {
  const runtimeListeners = [];
  let createdTab = false;
  let injectedScript = false;
  const chrome = {
    runtime: {
      onInstalled: { addListener() {} },
      onMessage: { addListener(listener) { runtimeListeners.push(listener); } }
    },
    sidePanel: { setPanelBehavior: async () => {} },
    permissions: { contains: async () => true },
    tabs: {
      query: async () => [],
      create: async () => {
        createdTab = true;
        throw new Error("connection checks must not open AI tabs");
      },
      onUpdated: { addListener() {}, removeListener() {} }
    },
    scripting: {
      executeScript: async () => {
        injectedScript = true;
        return [];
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
  assert.equal(response.response.connected, false);
  assert.equal(createdTab, false);
  assert.equal(injectedScript, false);
});
