if (window.__aiNavigatorBridgeVersion !== "0.5.0") {
  if (window.__aiNavigatorBridgeListener) {
    chrome.runtime.onMessage.removeListener(window.__aiNavigatorBridgeListener);
  }
  window.__aiNavigatorBridgeVersion = "0.5.0";

  const bridgeListener = (message, _sender, sendResponse) => {
    if (message?.type !== "navigator:ai-request") return false;

    handleAIRequest(message)
      .then((response) => sendResponse({ ok: true, response }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  };
  window.__aiNavigatorBridgeListener = bridgeListener;
  chrome.runtime.onMessage.addListener(bridgeListener);

  async function handleAIRequest({ provider, prompt }) {
    if (!isExpectedProvider(provider) || typeof prompt !== "string"
      || !prompt.trim()) {
      throw new Error("AI 요청 데이터가 올바르지 않습니다.");
    }

    let composer = await waitForComposer();
    if (getComposerText(composer).trim()) {
      throw new Error("AI 입력란에 미전송 문구가 있어 덮어쓰지 않았습니다. 입력란을 비운 뒤 다시 요청해 주세요.");
    }

    const previousResponses = findResponses();
    const responseCount = previousResponses.length;
    const previousResponse = previousResponses.at(-1)?.innerText.trim() ?? "";
    setComposerText(composer, prompt);
    const sendButton = await waitForSendButton(composer);
    const responsePromise = waitForResponse(responseCount, previousResponse);
    sendButton.click();

    return responsePromise;
  }

  function isExpectedProvider(provider) {
    return provider === "gemini"
      ? location.hostname === "gemini.google.com"
      : provider === "chatgpt" && location.hostname === "chatgpt.com";
  }

  function findComposer() {
    const selectors = [
      "#prompt-textarea",
      'rich-textarea [contenteditable="true"]',
      'div[contenteditable="true"][data-placeholder]',
      'div[contenteditable="true"][role="textbox"]',
      '[contenteditable="true"]',
      'textarea[placeholder]'
    ];
    return selectors.map((selector) => queryAllDeep(selector).find(isVisible)).find(Boolean);
  }

  function setComposerText(composer, text) {
    composer.focus();
    if (composer instanceof HTMLTextAreaElement || composer instanceof HTMLInputElement) {
      const prototype = composer instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(prototype, "value")?.set;
      if (!setter) throw new Error("AI 요청문을 입력할 수 없습니다.");
      setter.call(composer, text);
      composer.dispatchEvent(new Event("input", { bubbles: true }));
    } else {
      const inserted = typeof document.execCommand === "function"
        && document.execCommand("insertText", false, text);
      if (!inserted || getComposerText(composer).trim() !== text.trim()) {
        composer.replaceChildren(document.createTextNode(text));
        composer.dispatchEvent(new InputEvent("input", {
          bubbles: true,
          inputType: "insertText",
          data: text
        }));
      }
    }

    if (getComposerText(composer).trim() !== text.trim()) {
      throw new Error("AI 요청문이 입력창에 반영되지 않았습니다. 입력창 상태를 확인해 주세요.");
    }
  }

  async function waitForComposer() {
    const deadline = Date.now() + 60000;
    while (Date.now() < deadline) {
      const composer = findComposer();
      if (composer) return composer;
      await wait(500);
    }
    throw new Error("AI 입력란이 준비되지 않았습니다. 로그인 상태와 AI 사이트 탭을 확인해 주세요.");
  }

  function getComposerText(composer) {
    return composer instanceof HTMLTextAreaElement || composer instanceof HTMLInputElement
      ? composer.value
      : composer.innerText ?? composer.textContent ?? "";
  }

  function findSendButton(composer) {
    const selectors = [
      'button[data-testid="send-button"]',
      'button[aria-label*="Send" i]',
      'button[aria-label*="전송"]',
      'button[aria-label*="보내기"]',
      'button[type="submit"]'
    ];
    const form = composer.closest("form");
    const formButton = form
      ? selectors.map((selector) => queryAllDeep(selector, form).find(isVisible)).find(Boolean)
      : null;
    return formButton
      ?? selectors.map((selector) => queryAllDeep(selector).find(isVisible)).find(Boolean)
      ?? queryAllDeep("button").find((button) => (
        isVisible(button) && /^(send|전송|보내기)$/i.test(button.getAttribute("aria-label") || button.textContent.trim())
      ));
  }

  async function waitForSendButton(composer) {
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      const button = findSendButton(composer);
      if (button && !button.disabled && button.getAttribute("aria-disabled") !== "true") {
        return button;
      }
      await wait(250);
    }
    throw new Error("AI 사이트의 전송 버튼이 준비되지 않았습니다.");
  }

  function findResponses() {
    const selectors = [
      '[data-message-author-role="assistant"]',
      ".model-response-text",
      "model-response",
      "message-content",
      '[data-test-id="model-response"]'
    ];
    const nodes = selectors.flatMap((selector) => queryAllDeep(selector));
    return [...new Set(nodes)].filter((node) => isVisible(node) && node.innerText.trim());
  }

  function queryAllDeep(selector, root = document) {
    const nodes = [];
    const roots = [root];
    while (roots.length) {
      const currentRoot = roots.pop();
      if (currentRoot instanceof Element && currentRoot.matches(selector)) {
        nodes.push(currentRoot);
      }
      nodes.push(...currentRoot.querySelectorAll(selector));
      if (currentRoot instanceof Element && currentRoot.shadowRoot) {
        roots.push(currentRoot.shadowRoot);
      }
      for (const element of currentRoot.querySelectorAll("*")) {
        if (element.shadowRoot) roots.push(element.shadowRoot);
      }
    }
    return [...new Set(nodes)];
  }

  async function waitForResponse(previousCount, previousResponse) {
    const stableMs = 2500;
    const timeoutMs = 180000;
    let previousText = "";
    let stableSince = null;
    let finished = false;

    return new Promise((resolve, reject) => {
      const observer = new MutationObserver(check);
      observer.observe(document.body, {
        subtree: true,
        childList: true,
        characterData: true
      });

      const interval = setInterval(check, 300);
      const timeout = setTimeout(() => {
        finish(new Error("AI 응답 대기 시간이 초과되었습니다. AI 탭에서 응답 상태를 확인해 주세요."));
      }, timeoutMs);

      function finish(error, response) {
        if (finished) return;
        finished = true;
        observer.disconnect();
        clearInterval(interval);
        clearTimeout(timeout);

        if (error) reject(error);
        else resolve(response);
      }

      function check() {
        if (finished) return;

        const responses = findResponses();
        const latest = responses.at(-1)?.innerText.trim() ?? "";
        const newResponse = responses.length > previousCount
          || (latest && latest !== previousResponse);

        if (!newResponse || !latest) {
          previousText = latest;
          stableSince = null;
          return;
        }

        if (latest !== previousText) {
          previousText = latest;
          stableSince = null;
        }

        if (isGenerating()) {
          stableSince = null;
          return;
        }

        if (stableSince === null) {
          stableSince = Date.now();
          return;
        }

        if (Date.now() - stableSince >= stableMs) finish(null, latest);
      }

      check();
    });
  }

  function isGenerating() {
    const stopButton = queryAllDeep('button[data-testid="stop-button"]')
      .some(isVisible);
    if (stopButton) return true;

    return queryAllDeep("button[aria-label], button[title]").some((button) => {
      if (!isVisible(button)) return false;
      const label = `${button.getAttribute("aria-label") || ""} ${
        button.getAttribute("title") || ""
      }`.toLowerCase();
      return /stop generating|stop streaming|stop response|^stop$|응답 중지|생성 중지/.test(label);
    });
  }

  function isVisible(element) {
    return element instanceof HTMLElement
      && element.getClientRects().length > 0
      && getComputedStyle(element).visibility !== "hidden";
  }

  function wait(milliseconds) {
    return new Promise((resolve) => setTimeout(resolve, milliseconds));
  }
}
