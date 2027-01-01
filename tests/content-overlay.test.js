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
  const shadowTarget = {
    isConnected: true,
    rect: { left: 510, top: 230, right: 620, bottom: 270, width: 110, height: 40 },
    getAttribute: () => "nav-session-shadow",
    getBoundingClientRect() {
      return this.rect;
    },
    scrollIntoView() {
      throw new Error("visible target should not be scrolled");
    }
  };
  const pageShadowRoot = {
    querySelectorAll(selector) {
      return selector === "[data-ai-navigator-target-id]" ? [shadowTarget] : [];
    }
  };
  const pageHost = {
    shadowRoot: pageShadowRoot,
    querySelectorAll: () => []
  };
  const spotlight = createElement({ width: 0, height: 0 });
  const card = createElement({ width: 280, height: 190 });
  const title = createElement();
  const description = createElement();
  const stepUrl = createElement();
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
        ".step-url": stepUrl,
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
      if (selector === "[data-ai-navigator-target-id]") return [target];
      if (selector === "*") return [pageHost];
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
      goal: "저장 버튼 누르기",
      expected_element: "저장 버튼",
      completion_condition: "완료 표시",
      url: "https://example.com/settings"
    },
    stepNumber: 1,
    stepCount: 1,
    coordinateSpace: "element"
  }, {}, (value) => Object.assign(response, value));

  assert.equal(handled, false);
  assert.equal(response.ok, true);
  assert.equal(stepUrl.href, "https://example.com/settings");
  assert.equal(stepUrl.textContent, "https://example.com/settings");
  assert.equal(stepUrl.hidden, false);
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

  const shadowResponse = {};
  listeners[0]({
    type: "navigator:overlay:v2",
    command: "show",
    step: {
      targetId: "nav-session-shadow",
      goal: "그림자 DOM 버튼 누르기"
    },
    stepNumber: 1,
    stepCount: 1,
    coordinateSpace: "element"
  }, {}, (value) => Object.assign(shadowResponse, value));

  assert.equal(shadowResponse.ok, true);
  assert.equal(spotlight.style.left, "510px");
  assert.equal(spotlight.style.top, "230px");
  assert.equal(spotlight.style.width, "110px");
  assert.equal(spotlight.style.height, "40px");
});

test("shows a navigation guide and URL without highlighting a missing target", () => {
  const listeners = [];
  const spotlight = createElement();
  const card = createElement({ width: 280, height: 190 });
  const stepUrl = createElement();
  const shadow = {
    innerHTML: "",
    querySelector(selector) {
      return ({
        ".spotlight": spotlight,
        ".guide-card": card,
        ".guide-title": createElement(),
        ".guide-description": createElement(),
        ".step-url": stepUrl,
        ".step": createElement(),
        ".close": createElement(),
        ".guide-top": createElement()
      })[selector];
    }
  };
  const host = { setAttribute() {}, attachShadow: () => shadow };
  const document = {
    querySelectorAll: () => [],
    createElement: () => host,
    documentElement: { append() {} }
  };
  const chrome = {
    runtime: {
      onMessage: {
        addListener(listener) { listeners.push(listener); },
        removeListener() {}
      }
    }
  };
  const window = { innerWidth: 1000, innerHeight: 700, addEventListener() {} };
  vm.runInNewContext(source, { chrome, document, window, Math, Number });

  const response = {};
  listeners[0]({
    type: "navigator:overlay:v2",
    command: "show",
    step: {
      goal: "EBSi 사이트를 엽니다",
      expected_element: "EBSi 시작 주소",
      completion_condition: "EBSi가 열림",
      url: "https://www.ebsi.co.kr/"
    },
    stepNumber: 1,
    stepCount: 1,
    coordinateSpace: "element"
  }, {}, (value) => Object.assign(response, value));

  assert.equal(response.ok, true);
  assert.equal(card.hidden, false);
  assert.equal(spotlight.hidden, true);
  assert.equal(stepUrl.href, "https://www.ebsi.co.kr/");
  assert.equal(stepUrl.hidden, false);
});

function createElement(rect = { width: 0, height: 0 }) {
  return {
    hidden: true,
    style: {},
    textContent: "",
    href: "",
    addEventListener() {},
    getBoundingClientRect: () => rect
  };
}
