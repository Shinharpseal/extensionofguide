const assert = require("node:assert/strict");
const fs = require("node:fs");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(
  new URL("../extension/content.js", `file://${__filename}`),
  "utf8"
);

test("highlights an element ID using its live viewport rectangle", () => {
  const listeners = [];
  const windowListeners = {};
  const target = {
    isConnected: true,
    rect: { left: 320, top: 130, right: 420, bottom: 170, width: 100, height: 40 },
    getAttribute: () => "nav-session-1",
    getBoundingClientRect() {
      return this.rect;
    },
    scrollIntoView() {
      throw new Error("visible target should not be scrolled");
    }
  };
  let targetElements = [target];
  const spotlight = createElement({ width: 0, height: 0 });
  const card = createElement({ width: 280, height: 190 });
  const title = createElement();
  const description = createElement();
  const step = createElement();
  const closeButton = createElement();
  const guideTop = createElement();
  const shadow = {
    innerHTML: "",
    querySelector(selector) {
      return ({
        ".spotlight": spotlight,
        ".guide-card": card,
        ".guide-title": title,
        ".guide-description": description,
        ".step": step,
        ".close": closeButton,
        ".guide-top": guideTop
      })[selector];
    }
  };
  const host = {
    setAttribute() {},
    attachShadow: () => shadow
  };
  const document = {
    querySelectorAll(selector) {
      if (selector === "[data-ai-navigator-overlay]") return [];
      if (selector === "[data-ai-navigator-target-id]") return targetElements;
      return [];
    },
    createElement: () => host,
    documentElement: { append() {} }
  };
  const chrome = {
    runtime: {
      onMessage: {
        addListener(listener) {
          listeners.push(listener);
        },
        removeListener() {}
      }
    }
  };
  const window = {
    innerWidth: 1000,
    innerHeight: 700,
    addEventListener(name, listener) {
      windowListeners[name] = listener;
    }
  };
  vm.runInNewContext(source, { chrome, document, window, Math, Number });

  const response = {};
  const handled = listeners[0]({
    type: "navigator:overlay:v2",
    command: "show",
    step: {
      targetId: "nav-session-1",
      target: { left: 0.1, top: 0.2, width: 0.3, height: 0.1 },
      goal: "저장 버튼 누르기",
      expected_element: "저장 버튼",
      completion_condition: "완료 표시"
    },
    stepNumber: 1,
    stepCount: 1,
    coordinateSpace: "element"
  }, {}, (value) => Object.assign(response, value));

  assert.equal(handled, false);
  assert.equal(response.ok, true);
  assert.equal(spotlight.style.left, "320px");
  assert.equal(spotlight.style.top, "130px");
  assert.equal(spotlight.style.width, "100px");
  assert.equal(spotlight.style.height, "40px");

  target.rect = { left: 500, top: 220, right: 620, bottom: 270, width: 120, height: 50 };
  windowListeners.scroll();

  assert.equal(spotlight.style.left, "500px");
  assert.equal(spotlight.style.top, "220px");
  assert.equal(spotlight.style.width, "120px");
  assert.equal(spotlight.style.height, "50px");

  target.isConnected = false;
  windowListeners.scroll();
  assert.equal(spotlight.hidden, true);
  assert.equal(card.hidden, true);

  targetElements = [];
  const missingResponse = {};
  listeners[0]({
    type: "navigator:overlay:v2",
    command: "show",
    step: { targetId: "nav-missing", goal: "사라진 요소" },
    stepNumber: 1,
    stepCount: 1,
    coordinateSpace: "element"
  }, {}, (value) => Object.assign(missingResponse, value));
  assert.equal(missingResponse.ok, false);
  assert.equal(spotlight.hidden, true);
  assert.equal(card.hidden, true);
});

function createElement(rect = { width: 0, height: 0 }) {
  return {
    hidden: true,
    style: {},
    textContent: "",
    addEventListener() {},
    getBoundingClientRect: () => rect
  };
}
