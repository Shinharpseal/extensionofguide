const assert = require("node:assert/strict");
const fs = require("node:fs");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(
  new URL("../extension/ai-bridge.js", `file://${__filename}`),
  "utf8"
);

function createBridgeContext(provider, composerType = "contenteditable", options = {}) {
  const listeners = [];
  let now = 1;
  let submittedPrompt = "";
  let attachmentAdded = false;
  let responseText = "";
  let generating = false;
  let observerStarted = false;
  let observerStartedBeforeSend = false;
  let observerDisconnected = false;
  let nextTimerId = 0;
  const intervals = new Map();
  const timeouts = new Map();
  const fullResponse = '{"task":"테스트","completed":false,"steps":[{"step":1}]}';

  class FakeHTMLElement {
    constructor() {
      this.disabled = false;
      this.accept = "";
      this.files = [];
      this.parentElement = null;
      this.shadowRoot = null;
      this.innerText = "";
      this.textContent = "";
      this.attributes = {};
    }

    getClientRects() {
      return [{}];
    }

    getAttribute(name) {
      return this.attributes[name] ?? null;
    }

    matches() {
      return false;
    }

    getRootNode() {
      return document;
    }

    querySelectorAll() {
      return [];
    }

    focus() {}

    dispatchEvent() {
      return true;
    }
  }

  class FakeTextArea extends FakeHTMLElement {
    get value() {
      return this._value ?? "";
    }

    set value(value) {
      this._value = value;
      this.innerText = value;
      this.textContent = value;
    }
  }

  class FakeEvent {
    constructor(type) {
      this.type = type;
    }
  }

  class FakeMutationObserver {
    observe() {
      observerStarted = true;
    }

    disconnect() {
      observerDisconnected = true;
    }
  }

  class FakeDataTransfer {
    constructor() {
      const files = [];
      this.items = { add: (file) => files.push(file) };
      Object.defineProperty(this, "files", { get: () => files });
    }
  }

  const composer = composerType === "textarea" ? new FakeTextArea() : new FakeHTMLElement();
  composer.accept = undefined;
  const attachment = new FakeHTMLElement();
  attachment.attributes["data-testid"] = "attachment-preview";
  const assistant = new FakeHTMLElement();
  const fileInput = new FakeHTMLElement();
  fileInput.accept = "image/png";
  const form = new FakeHTMLElement();
  const sendButton = new FakeHTMLElement();
  sendButton.attributes["data-testid"] = "send-button";
  const stopButton = new FakeHTMLElement();
  stopButton.attributes["data-testid"] = "stop-button";
  composer.parentElement = form;
  fileInput.parentElement = form;
  sendButton.parentElement = form;
  form.querySelectorAll = (selector) => {
    if (selector === "*") return [composer, fileInput, sendButton];
    if (selector === 'input[type="file"]') return [fileInput];
    if (selector === 'button[data-testid="send-button"]') return [sendButton];
    return [];
  };
  composer.closest = (selector) => selector === "form" ? form : null;
  fileInput.dispatchEvent = () => {
    attachmentAdded = true;
    return true;
  };
  sendButton.click = () => {
    observerStartedBeforeSend = observerStarted;
    submittedPrompt = composer instanceof FakeTextArea ? composer.value : composer.innerText;
    if (composer instanceof FakeTextArea) composer.value = "";
    else composer.innerText = "";
    responseText = options.streamed ? "답변 생성 중" : fullResponse;
    generating = Boolean(options.streamed);
  };

  const shadowRoot = {
    host: null,
    querySelectorAll(selector) {
      if (selector === "*") return [composer, form, fileInput, sendButton, assistant, attachment];
      if (selector === '[contenteditable="true"]' && provider === "gemini") return [composer];
      if (selector === "model-response" && provider === "gemini" && responseText) {
        assistant.innerText = responseText;
        return [assistant];
      }
      if (selector === '[data-testid*="attachment"]' && attachmentAdded) return [attachment];
      if (selector === 'input[type="file"]') return [fileInput];
      if (selector === 'button[data-testid="stop-button"]' && generating) return [stopButton];
      return [];
    }
  };
  const host = new FakeHTMLElement();
  host.shadowRoot = provider === "gemini" ? shadowRoot : null;
  shadowRoot.host = host;

  const document = {
    querySelectorAll(selector) {
      if (selector === "*") return provider === "gemini"
        ? [host]
        : [composer, form, fileInput, sendButton, assistant, attachment];
      if (selector === "#prompt-textarea" && provider === "chatgpt") return [composer];
      if (selector === '[data-message-author-role="assistant"]'
        && provider === "chatgpt" && responseText) {
        assistant.innerText = responseText;
        return [assistant];
      }
      if (selector === 'input[type="file"]' && provider === "chatgpt") return [fileInput];
      if (selector === '[data-testid*="attachment"]' && provider === "chatgpt" && attachmentAdded) {
        return [attachment];
      }
      if (selector === 'button[data-testid="stop-button"]' && generating) return [stopButton];
      if (selector === "button[aria-label], button[title]") {
        return generating ? [stopButton] : [];
      }
      return [];
    },
    body: new FakeHTMLElement(),
    createTextNode(text) {
      return { textContent: text };
    },
    execCommand(_command, _showUI, text) {
      composer.innerText = text;
      composer.textContent = text;
      return true;
    }
  };
  const runtime = {
    onMessage: {
      addListener(listener) {
        listeners.push(listener);
      }
    }
  };
  class FakeDate extends Date {
    static now() {
      return now;
    }
  }
  function runTimeouts() {
    for (const [id, timeout] of timeouts) {
      if (timeout.due <= now) {
        timeouts.delete(id);
        queueMicrotask(timeout.callback);
      }
    }
  }
  const context = {
    atob,
    chrome: { runtime },
    clearInterval(id) {
      intervals.delete(id);
    },
    clearTimeout(id) {
      timeouts.delete(id);
    },
    DataTransfer: FakeDataTransfer,
    Date: FakeDate,
    document,
    Event: FakeEvent,
    File: class {
      constructor(_data, name, options) {
        this.name = name;
        this.type = options.type;
      }
    },
    getComputedStyle: () => ({ visibility: "visible" }),
    Element: FakeHTMLElement,
    HTMLInputElement: class extends FakeHTMLElement {},
    HTMLTextAreaElement: FakeTextArea,
    HTMLElement: FakeHTMLElement,
    InputEvent: FakeEvent,
    location: { hostname: provider === "gemini" ? "gemini.google.com" : "chatgpt.com" },
    setTimeout(callback, milliseconds) {
      const id = ++nextTimerId;
      timeouts.set(id, { callback, due: now + milliseconds });
      return id;
    },
    setInterval(callback, milliseconds) {
      const id = ++nextTimerId;
      intervals.set(id, true);
      const tick = () => {
        if (!intervals.has(id)) return;
        now += milliseconds;
        options.onTick?.(now, {
          setGenerating(value) {
            generating = value;
          },
          setResponseText(value) {
            responseText = value;
          }
        });
        runTimeouts();
        callback();
        if (intervals.has(id)) queueMicrotask(tick);
      };
      queueMicrotask(tick);
      return id;
    },
    MutationObserver: FakeMutationObserver,
    Uint8Array,
    window: {}
  };
  vm.runInNewContext(source, context);

  return {
    listeners,
    getSubmittedPrompt: () => submittedPrompt,
    getAttachmentAdded: () => attachmentAdded,
    getElapsed: () => now - 1,
    getObserverStartedBeforeSend: () => observerStartedBeforeSend,
    getObserverDisconnected: () => observerDisconnected
  };
}

for (const [provider, composerType] of [
  ["gemini", "contenteditable"],
  ["chatgpt", "contenteditable"],
  ["chatgpt", "textarea"]
]) {
  test(`sends a plain prompt through ${provider} (${composerType}) and returns its response`, async () => {
    const bridge = createBridgeContext(provider, composerType);
    const prompt = "화면을 확인하고 다음 단계를 안내해 주세요.";
    const result = await new Promise((resolve) => {
      assert.equal(bridge.listeners[0]({
        type: "navigator:ai-request",
        provider,
        prompt
      }, {}, resolve), true);
    });

    assert.equal(result.ok, true);
    assert.equal(result.response, '{"task":"테스트","completed":false,"steps":[{"step":1}]}');
    assert.equal(bridge.getSubmittedPrompt(), prompt);
    assert.equal(bridge.getAttachmentAdded(), false);
  });
}

test("sends a plain question without attaching a screenshot", async () => {
  const bridge = createBridgeContext("chatgpt");
  const question = "ChatGPT 탭을 백그라운드에 두고 답변해 주세요.";
  const result = await new Promise((resolve) => {
    assert.equal(bridge.listeners[0]({
      type: "navigator:ai-request",
      provider: "chatgpt",
      prompt: question
    }, {}, resolve), true);
  });

  assert.equal(result.ok, true);
  assert.equal(result.response, '{"task":"테스트","completed":false,"steps":[{"step":1}]}');
  assert.equal(bridge.getSubmittedPrompt(), question);
  assert.equal(bridge.getAttachmentAdded(), false);
});

test("waits for generation to stop and the complete response to remain stable", async () => {
  const bridge = createBridgeContext("chatgpt", "contenteditable", {
    streamed: true,
    onTick(now, controls) {
      if (now >= 1201) {
        controls.setResponseText('{"task":"완료된 답변"}');
        controls.setGenerating(false);
      }
    }
  });
  const result = await new Promise((resolve) => {
    bridge.listeners[0]({
      type: "navigator:ai-request",
      provider: "chatgpt",
      prompt: "답변을 끝까지 기다려 주세요."
    }, {}, resolve);
  });

  assert.equal(result.ok, true);
  assert.equal(result.response, '{"task":"완료된 답변"}');
  assert.ok(bridge.getElapsed() >= 1200 + 2500);
  assert.equal(bridge.getObserverStartedBeforeSend(), true);
  assert.equal(bridge.getObserverDisconnected(), true);
});
