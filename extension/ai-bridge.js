if (!window.__aiNavigatorBridgeReady) {
  window.__aiNavigatorBridgeReady = true;

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type !== "navigator:ai-request") return false;

    handleAIRequest(message)
      .then((response) => sendResponse({ ok: true, response }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  });

  async function handleAIRequest({ provider, prompt, screenshot }) {
    if (!isExpectedProvider(provider) || typeof prompt !== "string"
      || typeof screenshot !== "string" || !screenshot.startsWith("data:image/png;base64,")) {
      throw new Error("AI 요청 데이터가 올바르지 않습니다.");
    }

    let composer = findComposer();
    if (!composer) {
      throw new Error("AI 사이트의 메시지 입력란을 찾지 못했습니다. 로그인 후 다시 시도해 주세요.");
    }

    const responseCount = findResponses().length;
    await attachScreenshot(screenshot);
    composer = findComposer();
    if (!composer) {
      throw new Error("화면을 첨부한 뒤 메시지 입력란을 찾지 못했습니다.");
    }
    setComposerText(composer, prompt);
    await wait(250);

    const sendButton = findSendButton(composer);
    if (!sendButton || sendButton.disabled || sendButton.getAttribute("aria-disabled") === "true") {
      throw new Error("AI 사이트의 전송 버튼을 찾지 못했습니다.");
    }
    sendButton.click();

    return waitForResponse(responseCount);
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
      return;
    }

    composer.replaceChildren(document.createTextNode(text));
    composer.dispatchEvent(new InputEvent("input", {
      bubbles: true,
      inputType: "insertText",
      data: text
    }));
  }

  async function attachScreenshot(dataUrl) {
    const inputs = queryAllDeep('input[type="file"]').filter((candidate) => !candidate.disabled);
    const input = inputs.find((candidate) => (
      !candidate.accept || /image|\*|\.png|\.jpe?g/i.test(candidate.accept)
    ));
    if (!input) {
      throw new Error("AI 사이트에서 이미지 첨부 입력란을 찾지 못했습니다.");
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
      '[aria-label*="Remove attachment" i]',
      '[aria-label*="Remove image" i]'
    ];
    let nodes = selectors.flatMap((selector) => [...document.querySelectorAll(selector)]);
    if (!nodes.length) nodes = selectors.flatMap((selector) => queryAllDeep(selector));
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

  function findResponses() {
    const selectors = [
      '[data-message-author-role="assistant"]',
      ".model-response-text",
      "model-response",
      "message-content",
      '[data-test-id="model-response"]'
    ];
    let nodes = selectors.flatMap((selector) => [...document.querySelectorAll(selector)]);
    if (!nodes.length) nodes = selectors.flatMap((selector) => queryAllDeep(selector));
    return [...new Set(nodes)].filter((node) => isVisible(node) && node.innerText.trim());
  }

  function queryAllDeep(selector, root = document) {
    const nodes = [];
    const roots = [root];
    while (roots.length) {
      const currentRoot = roots.pop();
      nodes.push(...currentRoot.querySelectorAll(selector));
      for (const element of currentRoot.querySelectorAll("*")) {
        if (element.shadowRoot) roots.push(element.shadowRoot);
      }
    }
    return [...new Set(nodes)];
  }

  async function waitForResponse(previousCount) {
    const deadline = Date.now() + 180000;
    let previousText = "";
    let stableSince = 0;

    while (Date.now() < deadline) {
      const responses = findResponses();
      const latest = responses.at(-1)?.innerText.trim() ?? "";
      const generating = [...document.querySelectorAll(
        '[data-testid="stop-button"], button[aria-label*="Stop generating" i], button[aria-label*="Stop response" i], button[aria-label*="응답 중지"]'
      )].some(isVisible);

      if (responses.length > previousCount && latest && !generating) {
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
