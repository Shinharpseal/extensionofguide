if (window.__aiNavigatorBridgeVersion !== "0.3.2") {
  if (window.__aiNavigatorBridgeListener) {
    chrome.runtime.onMessage.removeListener(window.__aiNavigatorBridgeListener);
  }
  window.__aiNavigatorBridgeVersion = "0.3.2";

  const bridgeListener = (message, _sender, sendResponse) => {
    if (message?.type !== "navigator:ai-request") return false;

    handleAIRequest(message)
      .then((response) => sendResponse({ ok: true, response }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  };
  window.__aiNavigatorBridgeListener = bridgeListener;
  chrome.runtime.onMessage.addListener(bridgeListener);

  async function handleAIRequest({ provider, prompt, screenshot }) {
    if (!isExpectedProvider(provider) || typeof prompt !== "string"
      || typeof screenshot !== "string" || !screenshot.startsWith("data:image/png;base64,")) {
      throw new Error("AI 요청 데이터가 올바르지 않습니다.");
    }

    let composer = await waitForComposer();
    if (getComposerText(composer).trim()) {
      throw new Error("AI 입력란에 미전송 문구가 있어 덮어쓰지 않았습니다. 입력란을 비운 뒤 다시 요청해 주세요.");
    }

    const previousResponses = findResponses();
    const responseCount = previousResponses.length;
    const previousResponse = previousResponses.at(-1)?.innerText.trim() ?? "";
    await attachScreenshot(screenshot, composer);
    composer = await waitForComposer();
    setComposerText(composer, prompt);
    const sendButton = await waitForSendButton(composer);
    sendButton.click();

    return waitForResponse(responseCount, previousResponse);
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

  async function attachScreenshot(dataUrl, composer) {
    const deadline = Date.now() + 20000;
    let input;
    while (Date.now() < deadline) {
      input = findAttachmentInput(composer);
      if (input) break;
      await wait(500);
    }
    if (!input) {
      throw new Error("AI 사이트의 이미지 첨부 기능이 준비되지 않았습니다.");
    }

    const previousPreviewCount = findAttachmentPreviews().length;
    const encoded = dataUrl.slice(dataUrl.indexOf(",") + 1);
    const bytes = Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0));
    const image = new File([bytes], "ai-navigator-page.png", { type: "image/png" });
    const transfer = new DataTransfer();
    transfer.items.add(image);
    input.files = transfer.files;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));

    if (!input.files?.length) {
      throw new Error("화면 캡처를 AI 사이트에 첨부하지 못했습니다.");
    }
    await waitForAttachment(previousPreviewCount);
  }

  function findAttachmentInput(composer) {
    let container = composer;
    for (let depth = 0; container && depth < 8; depth += 1) {
      const input = queryAllDeep('input[type="file"]', container).find(isImageFileInput);
      if (input) return input;
      container = container.parentElement ?? container.getRootNode?.().host ?? null;
    }
    return queryAllDeep('input[type="file"]').find(isImageFileInput);
  }

  function isImageFileInput(input) {
    return !input.disabled
      && (!input.accept || /image|\*|\.png|\.jpe?g/i.test(input.accept));
  }

  async function waitForAttachment(previousPreviewCount) {
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline) {
      if (findAttachmentPreviews().length > previousPreviewCount) return;
      await wait(500);
    }
    throw new Error("이미지 첨부가 확인되지 않았습니다. AI 탭에서 직접 확인해 주세요.");
  }

  function findAttachmentPreviews() {
    const selectors = [
      'img[src^="blob:"]',
      'img[src^="data:image/"]',
      '[data-testid*="attachment"]',
      '[data-test-id*="attachment"]',
      '[aria-label*="Remove attachment" i]',
      '[aria-label*="Remove image" i]',
      '[data-testid*="file"]',
      '[data-test-id*="file"]'
    ];
    const nodes = selectors.flatMap((selector) => queryAllDeep(selector));
    return [...new Set(nodes)].filter(isVisible);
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
    const deadline = Date.now() + 180000;
    let previousText = "";
    let stableSince = 0;

    while (Date.now() < deadline) {
      const responses = findResponses();
      const latest = responses.at(-1)?.innerText.trim() ?? "";
      const generating = queryAllDeep(
        '[data-testid="stop-button"], button[aria-label*="Stop generating" i], button[aria-label*="Stop response" i], button[aria-label="Stop" i], button[aria-label*="응답 중지"]'
      ).some(isVisible);
      const newResponse = responses.length > previousCount || (latest && latest !== previousResponse);

      if (newResponse && latest && !generating) {
        if (latest === previousText) {
          if (!stableSince) stableSince = Date.now();
          if (Date.now() - stableSince >= 2000) return latest;
        } else {
          previousText = latest;
          stableSince = 0;
        }
      } else {
        previousText = "";
        stableSince = 0;
      }

      await wait(1000);
    }

    throw new Error("AI 응답 대기 시간이 초과되었습니다. AI 탭에서 응답 상태를 확인해 주세요.");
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
