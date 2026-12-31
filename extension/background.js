chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch((error) => {
    console.error("AI Navigator: 사이드 패널 동작을 설정하지 못했습니다.", error);
  });
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "navigator:generate-plan") {
    generatePlan(message.provider, message.prompt, message.pageTabId)
      .then((response) => sendResponse({ ok: true, response }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  if (message?.type !== "navigator:overlay") {
    return false;
  }

  showOverlay(message.command, message.step, message.stepNumber, message.stepCount, message.tabId)
    .then(sendResponse)
    .catch((error) => {
      sendResponse({ ok: false, error: error.message });
    });

  return true;
});

async function generatePlan(provider, prompt, expectedPageTabId) {
  const providerInfo = getProviderInfo(provider);
  if (!providerInfo || typeof prompt !== "string" || !prompt.trim()
    || !Number.isInteger(expectedPageTabId)) {
    throw new Error("AI 선택 또는 작업 요청문이 올바르지 않습니다.");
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

  const screenshot = await chrome.tabs.captureVisibleTab(pageTab.windowId, { format: "png" });
  if (!screenshot?.startsWith("data:image/png;base64,")) {
    throw new Error("현재 화면을 캡처하지 못했습니다.");
  }

  const aiTab = await chrome.tabs.create({
    url: providerInfo.url,
    active: false,
    windowId: pageTab.windowId
  });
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

function getProviderInfo(provider) {
  if (provider === "gemini") {
    return {
      origin: "https://gemini.google.com/*",
      url: "https://gemini.google.com/app"
    };
  }
  if (provider === "chatgpt") {
    return {
      origin: "https://chatgpt.com/*",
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

async function showOverlay(command, step, stepNumber, stepCount, requestedTabId) {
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
    files: ["content.js"]
  });

  const response = await chrome.tabs.sendMessage(tab.id, {
    type: "navigator:overlay",
    command,
    step,
    stepNumber,
    stepCount
  });

  return response ?? { ok: false, error: "페이지에서 오버레이 응답을 받지 못했습니다." };
}
