chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch((error) => {
    console.error("AI Navigator: 사이드 패널 동작을 설정하지 못했습니다.", error);
  });
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "navigator:check-provider") {
    checkProviderConnection(message.provider)
      .then((response) => sendResponse({ ok: true, response }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  if (message?.type === "navigator:ask-ai") {
    askAI(message.provider, message.question, message.stateRevision)
      .then((response) => sendResponse({ ok: true, response }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  if (message?.type === "navigator:inspect-page") {
    inspectPage(message.tabId)
      .then((response) => sendResponse({ ok: true, response }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  if (message?.type === "navigator:generate-plan") {
    generatePlan(
      message.provider,
      message.prompt,
      message.pageTabId,
      message.pageSnapshot,
      message.stateRevision,
      message.expectedGoal
    )
      .then((response) => sendResponse({ ok: true, response }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  if (message?.type !== "navigator:overlay") {
    return false;
  }

  showOverlay(
    message.command,
    message.step,
    message.stepNumber,
    message.stepCount,
    message.tabId,
    message.coordinateSpace
  )
    .then(sendResponse)
    .catch((error) => {
      sendResponse({ ok: false, error: error.message });
    });

  return true;
});

async function askAI(provider, question, stateRevision) {
  const providerInfo = getProviderInfo(provider);
  if (!providerInfo || typeof question !== "string" || !question.trim()) {
    throw new Error("AI 선택 또는 질문이 올바르지 않습니다.");
  }

  const permitted = await chrome.permissions.contains({ origins: [providerInfo.origin] });
  if (!permitted) throw new Error("선택한 AI 사이트 접근 권한이 없습니다.");

  const [activeTab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!Number.isInteger(activeTab?.windowId)) {
    throw new Error("AI 사이트 연결에 사용할 브라우저 창을 찾지 못했습니다.");
  }

  const aiTab = await getOrCreateProviderTab(providerInfo, activeTab);
  if (typeof aiTab.id !== "number") throw new Error("AI 사이트 탭을 열지 못했습니다.");

  try {
    await waitForTabComplete(aiTab.id);
    await chrome.scripting.executeScript({
      target: { tabId: aiTab.id },
      files: ["ai-bridge.js"]
    });

    const result = await chrome.tabs.sendMessage(aiTab.id, {
      type: "navigator:ai-request",
      provider,
      prompt: question.trim()
    });
    if (!result?.ok || typeof result.response !== "string") {
      throw new Error(result?.error || "AI 응답을 가져오지 못했습니다.");
    }

    const persistenceError = await persistResponseIfCurrent(stateRevision, {
      aiAnswer: result.response
    });
    return { response: result.response, persistenceError };
  } catch (error) {
    throw new Error(`AI 사이트 연동 실패: ${error.message}`);
  }
}

async function checkProviderConnection(provider) {
  const providerInfo = getProviderInfo(provider);
  if (!providerInfo) throw new Error("선택한 AI 제공자를 확인할 수 없습니다.");

  const permitted = await chrome.permissions.contains({ origins: [providerInfo.origin] });
  if (!permitted) throw new Error("AI 사이트 접근 권한이 없습니다.");

  const [activeTab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!Number.isInteger(activeTab?.windowId)) {
    throw new Error("AI 사이트 연결을 확인할 브라우저 창을 찾지 못했습니다.");
  }

  const providerTabs = await chrome.tabs.query({ url: providerInfo.urlPattern });
  const aiTab = providerTabs
    .filter((tab) => typeof tab.id === "number")
    .sort((left, right) => Number(right.active) - Number(left.active) || right.id - left.id)[0]
    ?? await chrome.tabs.create({
      url: providerInfo.url,
      active: false,
      windowId: activeTab.windowId
    });
  if (typeof aiTab.id !== "number") throw new Error("AI 사이트 탭을 열지 못했습니다.");

  await waitForTabComplete(aiTab.id);
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const [status] = await chrome.scripting.executeScript({
      target: { tabId: aiTab.id },
      func: () => {
        const selectors = [
          "#prompt-textarea",
          'rich-textarea [contenteditable="true"]',
          'div[contenteditable="true"][data-placeholder]',
          'div[contenteditable="true"][role="textbox"]',
          '[contenteditable="true"]',
          "textarea[placeholder]"
        ];
        const roots = [document];
        const nodes = [];
        while (roots.length) {
          const root = roots.pop();
          for (const selector of selectors) nodes.push(...root.querySelectorAll(selector));
          for (const element of root.querySelectorAll("*")) {
            if (element.shadowRoot) roots.push(element.shadowRoot);
          }
        }
        return nodes.some((node) => (
          node.getClientRects().length > 0 && getComputedStyle(node).visibility !== "hidden"
        ));
      }
    });
    if (status?.result) return { connected: true };
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  return { connected: false };
}

async function inspectPage(expectedPageTabId) {
  const [pageTab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (pageTab?.id !== expectedPageTabId) {
    throw new Error("활성 웹페이지가 바뀌었습니다. 검사할 페이지를 연 뒤 다시 시도해 주세요.");
  }
  if (typeof pageTab?.id !== "number" || !Number.isInteger(pageTab.windowId)
    || !pageTab.url || !/^https?:\/\//.test(pageTab.url)) {
    throw new Error("이 페이지에서는 UI를 읽을 수 없습니다. 일반 웹페이지에서 다시 시도해 주세요.");
  }

  await chrome.scripting.executeScript({
    target: { tabId: pageTab.id },
    files: ["workflow.js", "content.js"]
  });
  const [inspection] = await chrome.scripting.executeScript({
    target: { tabId: pageTab.id },
    func: collectPageSnapshot
  });
  if (!isValidPageSnapshot(inspection?.result)) {
    throw new Error("페이지에서 읽을 수 있는 UI 요소를 찾지 못했습니다.");
  }
  return { tabId: pageTab.id, pageSnapshot: inspection.result };
}

async function generatePlan(
  provider,
  prompt,
  expectedPageTabId,
  pageSnapshot,
  stateRevision,
  expectedGoal
) {
  const providerInfo = getProviderInfo(provider);
  if (!providerInfo || typeof prompt !== "string" || !prompt.trim()
    || !Number.isInteger(expectedPageTabId) || !isValidPageSnapshot(pageSnapshot)) {
    throw new Error("AI 선택 또는 작업 요청문이 올바르지 않습니다.");
  }

  const permitted = await chrome.permissions.contains({ origins: [providerInfo.origin] });
  if (!permitted) {
    throw new Error("선택한 AI 사이트 접근 권한이 없습니다. AI를 다시 선택해 권한을 허용해 주세요.");
  }

  const [pageTab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (pageTab?.id !== expectedPageTabId) {
    throw new Error("활성 웹페이지가 바뀌었습니다. UI를 읽을 페이지를 연 뒤 다시 시도해 주세요.");
  }
  if (typeof pageTab?.id !== "number" || !Number.isInteger(pageTab.windowId)
    || !pageTab.url || !/^https?:\/\//.test(pageTab.url)) {
    throw new Error("페이지 UI를 읽을 수 없습니다. 일반 웹페이지를 열고 다시 시작해 주세요.");
  }

  const aiTab = await getOrCreateProviderTab(providerInfo, pageTab);
  if (typeof aiTab.id !== "number") {
    throw new Error("AI 사이트 탭을 열지 못했습니다.");
  }

  try {
    await waitForTabComplete(aiTab.id);
    await chrome.scripting.executeScript({
      target: { tabId: aiTab.id },
      files: ["ai-bridge.js"]
    });

    const result = await chrome.tabs.sendMessage(aiTab.id, {
      type: "navigator:ai-request",
      provider,
      prompt
    });
    if (!result?.ok || typeof result.response !== "string") {
      throw new Error(result?.error || "AI 응답을 가져오지 못했습니다.");
    }

    const persistenceError = await persistResponseIfCurrent(
      stateRevision,
      {
        planResponse: result.response,
        responseTabId: pageTab.id,
        responseCoordinateSpace: "element"
      },
      expectedGoal
    );
    return { response: result.response, tabId: pageTab.id, persistenceError };
  } catch (error) {
    throw new Error(`AI 사이트 연동 실패: ${error.message}`);
  }
}

async function persistResponseIfCurrent(stateRevision, values, expectedGoal) {
  if (!Number.isInteger(stateRevision)) return null;

  try {
    const saved = await chrome.storage.local.get(
      expectedGoal === undefined ? "stateRevision" : ["stateRevision", "goal"]
    );
    if ((saved.stateRevision ?? 0) !== stateRevision) return null;
    if (expectedGoal !== undefined && saved.goal?.trim() !== expectedGoal) return null;
    const revisionKey = Object.hasOwn(values, "aiAnswer")
      ? "aiAnswerRevision"
      : "planResponseRevision";
    await chrome.storage.local.set({ ...values, [revisionKey]: stateRevision });
    const latest = await chrome.storage.local.get(["stateRevision", revisionKey]);
    if ((latest.stateRevision ?? 0) !== stateRevision
      && latest[revisionKey] === stateRevision) {
      await chrome.storage.local.remove([...Object.keys(values), revisionKey]);
    }
    return null;
  } catch (error) {
    return error.message;
  }
}

function collectPageSnapshot() {
  const targetAttribute = "data-ai-navigator-target-id";
  const maxElements = 250;
  const sensitiveInputPattern = new RegExp([
    "password|passcode|pin|credit.?card|cardholder|cc[-_]?(?:number|name|exp)|",
    "card.?number|card.?exp|expiration|expiry|cvc|cvv|security.?code|",
    "payment|billing|iban|bank.?account|account.?number|routing.?number|",
    "social.?security|ssn|resident.?registration|one.?time.?code|otp|",
    "api.?key|access.?token|secret|주민.?번호|카드.?번호|보안.?코드|비밀번호|결제|계좌"
  ].join(""), "i");
  const selectors = [
    "button",
    "a[href]",
    'input:not([type="hidden"]):not([type="password"]):not([type="file"])',
    "textarea",
    "select",
    '[role="button"], [role="link"], [role="menuitem"], [role="tab"], [role="checkbox"], [role="radio"], [role="switch"], [role="textbox"], [role="combobox"]',
    '[contenteditable="true"]',
    "h1, h2, h3, label",
    "[aria-label]",
    '[tabindex]:not([tabindex="-1"])'
  ];
  const elements = [];
  const usedIds = new Set();
  const prefix = Math.random().toString(36).slice(2, 10);
  let nextId = 0;

  for (const element of document.querySelectorAll(selectors.join(","))) {
    if (elements.length >= maxElements) break;
    const tag = element.tagName.toLowerCase();
    const type = (element.getAttribute("type") || "").toLowerCase();
    if (type === "password" || type === "hidden" || type === "file") continue;
    const roleAttribute = (element.getAttribute("role") || "").toLowerCase();
    const isFormControl = ["input", "textarea", "select"].includes(tag)
      || element.isContentEditable
      || ["textbox", "combobox", "searchbox"].includes(roleAttribute);
    const sensitiveMetadata = [
      type,
      roleAttribute,
      element.getAttribute("name"),
      element.getAttribute("id"),
      element.getAttribute("autocomplete"),
      element.getAttribute("aria-label"),
      element.getAttribute("placeholder")
    ].filter(Boolean).join(" ");
    if (isFormControl && sensitiveInputPattern.test(sensitiveMetadata)) continue;

    const rect = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    if (!rect.width || !rect.height || style.display === "none"
      || style.visibility === "hidden" || Number(style.opacity) === 0
      || rect.right <= 0 || rect.bottom <= 0
      || rect.left >= window.innerWidth || rect.top >= window.innerHeight) {
      continue;
    }

    let id = element.getAttribute(targetAttribute);
    if (!id || usedIds.has(id) || !/^nav-[a-z0-9-]+$/i.test(id)) {
      id = `nav-${prefix}-${++nextId}`;
      element.setAttribute(targetAttribute, id);
    }
    usedIds.add(id);

    const role = roleAttribute || ({
      a: "link",
      button: "button",
      h1: "heading",
      h2: "heading",
      h3: "heading",
      input: type === "checkbox" || type === "radio" ? type : "textbox",
      label: "label",
      select: "combobox",
      textarea: "textbox"
    }[tag] || tag);
    const label = [
      element.getAttribute("aria-label"),
      isFormControl ? element.getAttribute("placeholder") : ""
    ].find((value) => value?.trim())?.trim().slice(0, 160) || "";
    const text = isFormControl
      || element.isContentEditable
      ? ""
      : (element.innerText || "").replace(/\s+/g, " ").trim().slice(0, 160);

    elements.push({
      id,
      role,
      label,
      text,
      rect: {
        x: Math.round(rect.left * 10) / 10,
        y: Math.round(rect.top * 10) / 10,
        width: Math.round(rect.width * 10) / 10,
        height: Math.round(rect.height * 10) / 10
      }
    });
  }

  return {
    viewport: {
      width: window.innerWidth,
      height: window.innerHeight,
      scrollX: window.scrollX,
      scrollY: window.scrollY
    },
    elements
  };
}

function isValidPageSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== "object"
    || !Number.isFinite(snapshot.viewport?.width) || snapshot.viewport.width <= 0
    || !Number.isFinite(snapshot.viewport?.height) || snapshot.viewport.height <= 0
    || !Number.isFinite(snapshot.viewport?.scrollX)
    || !Number.isFinite(snapshot.viewport?.scrollY)
    || !Array.isArray(snapshot.elements) || snapshot.elements.length === 0
    || snapshot.elements.length > 250) {
    return false;
  }

  const ids = snapshot.elements.map((element) => element?.id);
  return Boolean(new Set(ids).size === ids.length
    && snapshot.elements.every((element) => (
      element && typeof element === "object"
      && typeof element.id === "string" && /^nav-[a-z0-9-]+$/i.test(element.id) && element.id.length <= 160
      && typeof element.role === "string" && element.role.length <= 50
      && typeof element.label === "string" && element.label.length <= 160
      && typeof element.text === "string" && element.text.length <= 160
      && [element.rect?.x, element.rect?.y, element.rect?.width, element.rect?.height]
        .every(Number.isFinite)
      && element.rect.width > 0 && element.rect.height > 0
    )));
}

async function getOrCreateProviderTab(providerInfo, pageTab) {
  const tabs = await chrome.tabs.query({ url: providerInfo.urlPattern });
  const existing = tabs
    .filter((tab) => tab.id !== pageTab.id && typeof tab.id === "number")
    .sort((left, right) => Number(right.active) - Number(left.active) || right.id - left.id)[0];

  if (existing) return existing;
  return chrome.tabs.create({
    url: providerInfo.url,
    active: false,
    windowId: pageTab.windowId
  });
}

function getProviderInfo(provider) {
  if (provider === "gemini") {
    return {
      origin: "https://gemini.google.com/*",
      urlPattern: "https://gemini.google.com/*",
      url: "https://gemini.google.com/app"
    };
  }
  if (provider === "chatgpt") {
    return {
      origin: "https://chatgpt.com/*",
      urlPattern: "https://chatgpt.com/*",
      url: "https://chatgpt.com/"
    };
  }
  return null;
}

function waitForTabComplete(tabId) {
  return new Promise((resolve, reject) => {
    let timer;
    const cleanup = () => {
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(onUpdated);
    };
    const onUpdated = (updatedTabId, changeInfo, tab) => {
      if (updatedTabId === tabId && changeInfo.status === "complete") {
        cleanup();
        resolve(tab);
      }
    };

    chrome.tabs.onUpdated.addListener(onUpdated);
    timer = setTimeout(() => {
      cleanup();
      reject(new Error("AI 사이트 로딩 시간이 초과되었습니다."));
    }, 30000);

    chrome.tabs.get(tabId).then((tab) => {
      if (tab.status === "complete") {
        cleanup();
        resolve(tab);
      }
    }).catch((error) => {
      cleanup();
      reject(error);
    });
  });
}

async function showOverlay(command, step, stepNumber, stepCount, requestedTabId, coordinateSpace) {
  const tab = typeof requestedTabId === "number"
    ? await chrome.tabs.get(requestedTabId)
    : (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];

  if (!tab?.id || !tab.url || !/^https?:\/\//.test(tab.url)) {
    return {
      ok: false,
      error: "이 페이지에서는 가이드를 표시할 수 없습니다. 일반 웹페이지에서 다시 시도해 주세요."
    };
  }

  await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    files: ["workflow.js", "content.js"]
  });

  const response = await chrome.tabs.sendMessage(tab.id, {
    type: "navigator:overlay:v2",
    command,
    step,
    stepNumber,
    stepCount,
    coordinateSpace
  });

  return response ?? { ok: false, error: "페이지에서 오버레이 응답을 받지 못했습니다." };
}
