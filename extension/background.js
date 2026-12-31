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

  if (message?.type === "navigator:generate-plan") {
    generatePlan(message.provider, message.prompt, message.pageTabId, message.screenshot)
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

async function generatePlan(provider, prompt, expectedPageTabId, screenshot) {
  const providerInfo = getProviderInfo(provider);
  if (!providerInfo || typeof prompt !== "string" || !prompt.trim()
    || !Number.isInteger(expectedPageTabId)) {
    throw new Error("AI 선택 또는 작업 요청문이 올바르지 않습니다.");
  }
  if (typeof screenshot !== "string" || !screenshot.startsWith("data:image/png;base64,")
    || screenshot.length <= "data:image/png;base64,".length) {
    throw new Error("캡처 이미지가 AI 연동에 전달되지 않았습니다. 다시 캡처해 주세요.");
  }

  const permitted = await chrome.permissions.contains({ origins: [providerInfo.origin] });
  if (!permitted) {
    throw new Error("선택한 AI 사이트 접근 권한이 없습니다. AI를 다시 선택해 권한을 허용해 주세요.");
  }

  const [pageTab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (pageTab?.id !== expectedPageTabId) {
    throw new Error("활성 웹페이지가 바뀌었습니다. 캡처할 페이지를 연 뒤 다시 시도해 주세요.");
  }
  if (typeof pageTab?.id !== "number" || !Number.isInteger(pageTab.windowId)
    || !pageTab.url || !/^https?:\/\//.test(pageTab.url)) {
    throw new Error("화면을 캡처할 수 없습니다. 일반 웹페이지를 열고 다시 시작해 주세요.");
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
      prompt,
      screenshot
    });
    if (!result?.ok || typeof result.response !== "string") {
      throw new Error(result?.error || "AI 응답을 가져오지 못했습니다.");
    }

    return { response: result.response, tabId: pageTab.id };
  } catch (error) {
    throw new Error(`AI 사이트 연동 실패: ${error.message}`);
  }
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
    type: "navigator:overlay",
    command,
    step,
    stepNumber,
    stepCount,
    coordinateSpace
  });

  return response ?? { ok: false, error: "페이지에서 오버레이 응답을 받지 못했습니다." };
}
