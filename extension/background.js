chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch((error) => {
    console.error("AI Navigator: 사이드 패널 동작을 설정하지 못했습니다.", error);
  });
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== "navigator:overlay") {
    return false;
  }

  showOverlay(message.command, message.step, message.stepNumber, message.stepCount)
    .then(sendResponse)
    .catch((error) => {
      sendResponse({ ok: false, error: error.message });
    });

  return true;
});

async function showOverlay(command, step, stepNumber, stepCount) {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });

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
