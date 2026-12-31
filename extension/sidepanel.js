const elements = {
  goal: document.querySelector("#goal-input"),
  reset: document.querySelector("#reset-button"),
  providerStatus: document.querySelector("#provider-status"),
  providerGemini: document.querySelector("#provider-gemini"),
  providerChatGPT: document.querySelector("#provider-chatgpt"),
  openAI: document.querySelector("#open-ai-button"),
  disconnect: document.querySelector("#disconnect-button"),
  generatePlan: document.querySelector("#build-plan-prompt-button"),
  planPrompt: document.querySelector("#plan-prompt"),
  copyPlanPrompt: document.querySelector("#copy-plan-prompt-button"),
  planResponse: document.querySelector("#plan-response"),
  applyPlan: document.querySelector("#apply-plan-button"),
  capturePreview: document.querySelector("#capture-preview"),
  captureImage: document.querySelector("#capture-image"),
  planPreview: document.querySelector("#plan-preview"),
  planTitle: document.querySelector("#plan-title"),
  planSteps: document.querySelector("#plan-steps"),
  clearHistory: document.querySelector("#clear-history-button"),
  conversationHistory: document.querySelector("#conversation-history"),
  start: document.querySelector("#start-button"),
  previous: document.querySelector("#previous-button"),
  next: document.querySelector("#next-button"),
  pause: document.querySelector("#pause-button"),
  restart: document.querySelector("#restart-button"),
  stop: document.querySelector("#stop-button"),
  counter: document.querySelector("#step-counter"),
  progress: document.querySelector("#progress-track"),
  progressFill: document.querySelector("#progress-fill"),
  number: document.querySelector("#step-number"),
  title: document.querySelector("#step-title"),
  description: document.querySelector("#step-description"),
  notice: document.querySelector("#notice")
};

let currentStep = 0;
let started = false;
let paused = false;
let completed = false;
let selectedProvider = null;
let activePlan = null;
let responseTabId = null;
let generatingPlan = false;
let conversationHistory = [];
let saveTimer;

initialize().catch(showError);

async function initialize() {
  const saved = await chrome.storage.local.get([
    "goal", "provider", "plan", "planResponse", "responseTabId", "conversationHistory"
  ]);
  elements.goal.value = saved.goal ?? "";
  elements.planResponse.value = saved.planResponse ?? "";
  conversationHistory = AINavigatorHistory.normalize(saved.conversationHistory);
  responseTabId = Number.isInteger(saved.responseTabId) ? saved.responseTabId : null;
  selectedProvider = saved.provider ?? null;
  if (saved.plan) {
    try {
      activePlan = AINavigatorWorkflow.parsePlanResponse(JSON.stringify(saved.plan));
      if (Number.isInteger(saved.plan.tabId)) activePlan.tabId = saved.plan.tabId;
    } catch (error) {
      await chrome.storage.local.remove(["plan", "planResponse", "responseTabId"]);
      announce(`저장된 계획 형식이 이전 버전이어서 지웠습니다. 새 계획을 만들어 주세요. (${error.message})`);
    }
  }
  renderApplyButton();
  renderProvider();
  renderPlan(activePlan);
  renderConversationHistory();
  render();
}

elements.providerGemini.addEventListener("click", () => selectProvider("gemini").catch(showError));
elements.providerChatGPT.addEventListener("click", () => selectProvider("chatgpt").catch(showError));

elements.openAI.addEventListener("click", async () => {
  const provider = getProviderInfo(selectedProvider);
  if (!provider) return;

  try {
    await chrome.tabs.create({ url: provider.url, active: true });
    announce(`${provider.name} 웹사이트를 열었습니다. 로그인과 대화는 해당 탭에서 직접 진행하세요.`);
  } catch (error) {
    announce(`AI 웹사이트를 열지 못했습니다: ${error.message}`);
  }
});

elements.disconnect.addEventListener("click", async () => {
  try {
    const provider = getProviderInfo(selectedProvider);
    if (provider) await chrome.permissions.remove({ origins: [provider.origin] });
    await chrome.storage.local.remove("provider");
    selectedProvider = null;
    renderProvider();
    announce("AI 선택과 해당 사이트 접근 권한을 해제했습니다. 이미 열린 AI 탭은 직접 닫아 주세요.");
  } catch (error) {
    showError(error);
  }
});

elements.copyPlanPrompt.addEventListener("click", copyPlanPrompt);

elements.generatePlan.addEventListener("click", async () => {
  if (!getProviderInfo(selectedProvider)) {
    announce("먼저 Gemini 또는 ChatGPT를 선택하세요.");
    return;
  }
  if (!elements.goal.value.trim()) {
    announce("작업 목표를 먼저 입력하세요.");
    elements.goal.focus();
    return;
  }

  generatingPlan = true;
  const previousTabId = activePlan?.tabId;
  started = false;
  paused = false;
  render();
  renderProvider();
  announce("현재 화면을 캡처해 선택한 AI에 전송하고 응답을 기다리는 중입니다.");
  const requestedGoal = elements.goal.value.trim();
  const requestedProvider = selectedProvider;
  const prompt = AINavigatorWorkflow.buildPlanPrompt(requestedGoal);
  elements.planPrompt.value = prompt;
  elements.planPrompt.hidden = false;
  elements.copyPlanPrompt.hidden = false;
  elements.planResponse.value = "";
  responseTabId = null;
  elements.capturePreview.hidden = true;
  elements.captureImage.removeAttribute("src");
  renderApplyButton();
  try {
    if (previousTabId !== undefined) {
      const removed = await sendOverlayCommand("remove", previousTabId);
      if (!removed.ok) throw new Error(`기존 가이드를 정리하지 못했습니다: ${removed.error}`);
    }
    const [pageTab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (typeof pageTab?.id !== "number" || !Number.isInteger(pageTab.windowId)) {
      throw new Error("화면을 캡처할 웹페이지를 찾지 못했습니다.");
    }
    const screenshot = await chrome.tabs.captureVisibleTab(pageTab.windowId, { format: "png" });
    if (!screenshot?.startsWith("data:image/png;base64,")) {
      throw new Error("현재 화면을 캡처하지 못했습니다.");
    }
    elements.captureImage.src = screenshot;
    elements.capturePreview.hidden = false;
    const result = await chrome.runtime.sendMessage({
      type: "navigator:generate-plan",
      provider: requestedProvider,
      prompt,
      pageTabId: pageTab.id,
      screenshot
    });
    if (!result?.ok) throw new Error(result?.error || "AI에서 계획을 받지 못했습니다.");
    if (elements.goal.value.trim() !== requestedGoal) {
      throw new Error("요청 중 작업 목표가 바뀌어 받은 계획을 적용하지 않았습니다. 다시 요청해 주세요.");
    }
    if (selectedProvider !== requestedProvider) {
      throw new Error("요청 중 선택한 AI가 바뀌어 받은 계획을 적용하지 않았습니다. 다시 요청해 주세요.");
    }

    elements.planResponse.value = result.response.response;
    responseTabId = result.response.tabId;
    renderApplyButton();
    await chrome.storage.local.set({
      planResponse: elements.planResponse.value,
      responseTabId
    });
    let historyError = null;
    try {
      await saveConversation({
        createdAt: Date.now(),
        provider: requestedProvider,
        goal: requestedGoal,
        prompt,
        response: elements.planResponse.value
      });
    } catch (error) {
      historyError = error;
    }
    await applyPlanResponse(elements.planResponse.value, responseTabId);
    if (historyError) {
      announce(`계획은 적용했지만 대화 기록을 저장하지 못했습니다: ${historyError.message}`);
    }
  } catch (error) {
    announce(`계획을 만들지 못했습니다: ${error.message}`);
  } finally {
    generatingPlan = false;
    render();
    renderProvider();
  }
});

elements.planResponse.addEventListener("input", renderApplyButton);
elements.clearHistory.addEventListener("click", async () => {
  try {
    await chrome.storage.local.remove("conversationHistory");
    conversationHistory = [];
    renderConversationHistory();
    announce("이전 대화 기록을 모두 삭제했습니다.");
  } catch (error) {
    announce(`대화 기록을 삭제하지 못했습니다: ${error.message}`);
  }
});
elements.applyPlan.addEventListener("click", () => {
  applyPlanResponse(elements.planResponse.value, responseTabId ?? activePlan?.tabId)
    .catch((error) => announce(`계획을 적용하지 못했습니다: ${error.message}`));
});

elements.goal.addEventListener("input", () => {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    chrome.storage.local.set({ goal: elements.goal.value.trim() }).catch(showError);
  }, 250);
  elements.capturePreview.hidden = true;
  elements.captureImage.removeAttribute("src");
  if (activePlan || responseTabId !== null || elements.planPrompt.value || elements.planResponse.value) {
    const previousTabId = activePlan?.tabId ?? responseTabId;
    activePlan = null;
    started = false;
    paused = false;
    completed = false;
    responseTabId = null;
    elements.planPrompt.value = "";
    elements.planPrompt.hidden = true;
    elements.copyPlanPrompt.hidden = true;
    elements.planResponse.value = "";
    elements.capturePreview.hidden = true;
    elements.captureImage.removeAttribute("src");
    renderApplyButton();
    chrome.storage.local.remove(["plan", "planResponse", "responseTabId"]).catch(showError);
    renderPlan(null);
    sendOverlayCommand("remove", previousTabId).then((result) => {
      if (!result.ok) announce(result.error);
    });
    render();
  }
  renderProvider();
});

elements.start.addEventListener("click", async () => {
  if (!activePlan?.steps.length) {
    announce("먼저 현재 화면을 캡처해 AI 계획을 만들어 주세요.");
    return;
  }
  const resumeCurrentStep = started;
  started = true;
  paused = false;
  completed = false;
  if (!resumeCurrentStep) currentStep = 0;
  await render();
  announce(resumeCurrentStep
    ? "현재 단계를 다시 표시했습니다."
    : "AI 가이드를 시작했습니다. 각 단계를 직접 확인하고 수행하세요.");
});

elements.previous.addEventListener("click", async () => {
  if (!started || paused || currentStep === 0) return;
  currentStep -= 1;
  await render();
});

elements.next.addEventListener("click", async () => {
  if (!started || !activePlan) return;
  if (currentStep >= activePlan.steps.length - 1) {
    playChime(true);
    const result = await sendOverlayCommand("remove");
    started = false;
    paused = false;
    completed = true;
    await render();
    if (!result.ok) announce(result.error);
    announce(`"${activePlan.task}" 가이드를 완료했습니다. 잘하셨어요!`);
    return;
  }
  currentStep += 1;
  playChime(false);
  await render();
});

elements.pause.addEventListener("click", async () => {
  if (!started) return;
  paused = !paused;
  if (paused) {
    const result = await sendOverlayCommand("remove");
    if (!result.ok) return announce(result.error);
  } else {
    const result = await sendOverlayCommand("show");
    if (!result.ok) return announce(result.error);
  }
  render();
  announce(paused ? "가이드를 일시정지했습니다." : "가이드를 이어갑니다.");
});

elements.restart.addEventListener("click", async () => {
  if (!activePlan?.steps.length) return;
  currentStep = 0;
  started = true;
  paused = false;
  completed = false;
  await render();
  announce("가이드를 처음부터 다시 시작했습니다.");
});

elements.stop.addEventListener("click", async () => {
  const result = await sendOverlayCommand("remove");
  started = false;
  paused = false;
  completed = false;
  currentStep = 0;
  render();
  announce(result.ok ? "튜토리얼을 종료했습니다." : result.error);
});

elements.reset.addEventListener("click", async () => {
  clearTimeout(saveTimer);
  const previousTabId = activePlan?.tabId;
  try {
    await chrome.storage.local.remove(["goal", "plan", "planResponse", "responseTabId"]);
  } catch (error) {
    showError(error);
    return;
  }
  elements.goal.value = "";
  activePlan = null;
  responseTabId = null;
  elements.planPrompt.value = "";
  elements.planPrompt.hidden = true;
  elements.copyPlanPrompt.hidden = true;
  elements.planResponse.value = "";
  renderApplyButton();
  completed = false;
  renderPlan(null);
  const result = await sendOverlayCommand("remove", previousTabId);
  started = false;
  paused = false;
  currentStep = 0;
  render();
  announce(result.ok
    ? "목표와 현재 계획을 초기화했습니다. 이전 대화 기록은 보존됩니다."
    : result.error);
});

async function render() {
  const steps = activePlan?.steps ?? [];
  const step = steps[currentStep];
  const stepCount = steps.length;
  const progressValue = completed ? stepCount : started ? currentStep + 1 : 0;
  elements.counter.textContent = `${progressValue} / ${stepCount}`;
  elements.progress.setAttribute("aria-valuemax", String(stepCount));
  elements.number.textContent = step ? String(currentStep + 1).padStart(2, "0") : "—";
  elements.title.textContent = step?.goal ?? "먼저 AI 계획을 만들어 주세요.";
  elements.description.textContent = step
    ? `찾을 요소: ${step.expected_element} 완료 조건: ${step.completion_condition}`
    : "목표를 입력하고 현재 화면을 AI에 보내면 맞춤 단계가 표시됩니다.";
  elements.progressFill.style.width = `${stepCount ? (progressValue / stepCount) * 100 : 0}%`;
  elements.progress.setAttribute("aria-valuenow", String(progressValue));
  elements.start.disabled = !stepCount || generatingPlan;
  elements.previous.disabled = !started || paused || currentStep === 0;
  elements.next.disabled = !started || paused || generatingPlan;
  elements.next.innerHTML = step && currentStep === stepCount - 1
    ? "완료 <span aria-hidden=\"true\">✓</span>"
    : "다음 <span aria-hidden=\"true\">→</span>";
  elements.pause.disabled = !started || generatingPlan;
  elements.pause.textContent = paused ? "계속하기" : "일시정지";
  elements.restart.disabled = !stepCount || generatingPlan;
  elements.stop.disabled = !started || generatingPlan;
  elements.start.textContent = started
    ? "현재 단계 다시 표시"
    : completed ? "가이드 다시 시작" : "AI 가이드 시작";

  if (!started || paused) return;
  const result = await sendOverlayCommand("show");
  if (!result.ok) announce(result.error);
}

function sendOverlayCommand(command, tabId = activePlan?.tabId) {
  return chrome.runtime.sendMessage({
    type: "navigator:overlay",
    command,
    step: activePlan?.steps[currentStep],
    stepNumber: currentStep + 1,
    stepCount: activePlan?.steps.length ?? 0,
    tabId
  }).catch((error) => ({ ok: false, error: error.message }));
}

function announce(message) {
  elements.notice.textContent = message;
}

async function selectProvider(provider) {
  const info = getProviderInfo(provider);
  const permitted = await chrome.permissions.request({ origins: [info.origin] });
  if (!permitted) {
    announce(`${info.name} 사이트 접근 권한이 없어 선택하지 않았습니다.`);
    return;
  }
  await chrome.storage.local.set({ provider });
  selectedProvider = provider;
  renderProvider();
  announce(`${info.name}을 선택했습니다. 계획 요청 시 현재 화면과 목표가 해당 사이트로 전송됩니다.`);
}

function renderProvider() {
  const provider = getProviderInfo(selectedProvider);
  elements.providerGemini.setAttribute("aria-pressed", String(selectedProvider === "gemini"));
  elements.providerChatGPT.setAttribute("aria-pressed", String(selectedProvider === "chatgpt"));
  elements.providerStatus.textContent = provider ? `${provider.name} 선택됨 · 사이트 연결 미확인` : "선택 안 됨";
  elements.providerGemini.disabled = generatingPlan;
  elements.providerChatGPT.disabled = generatingPlan;
  elements.openAI.disabled = generatingPlan || !provider;
  elements.disconnect.disabled = generatingPlan || !provider;
  elements.generatePlan.disabled = generatingPlan || !provider || !elements.goal.value.trim();
}

function renderPlan(plan) {
  elements.planSteps.replaceChildren();
  elements.planPreview.hidden = !plan;
  if (!plan) return;

  elements.planTitle.textContent = plan.task;
  for (const step of plan.steps) {
    const item = document.createElement("li");
    const goal = document.createElement("strong");
    goal.textContent = step.goal;
    const detail = document.createElement("span");
    detail.textContent = `찾을 요소: ${step.expected_element}\n완료 조건: ${step.completion_condition}`;
    item.append(goal, detail);
    elements.planSteps.append(item);
  }
}

function renderConversationHistory() {
  elements.conversationHistory.replaceChildren();
  elements.clearHistory.disabled = conversationHistory.length === 0;
  if (!conversationHistory.length) {
    const empty = document.createElement("p");
    empty.className = "history-empty";
    empty.textContent = "저장된 대화가 없습니다.";
    elements.conversationHistory.append(empty);
    return;
  }

  for (const entry of conversationHistory) {
    const details = document.createElement("details");
    details.className = "history-entry";
    const summary = document.createElement("summary");
    const provider = getProviderInfo(entry.provider)?.name ?? entry.provider;
    summary.textContent = `${new Date(entry.createdAt).toLocaleString()} · ${provider} · ${entry.goal}`;

    const body = document.createElement("div");
    body.className = "history-entry-body";
    appendHistoryContent(body, "요청문", entry.prompt);
    appendHistoryContent(body, "AI 응답", entry.response);
    details.append(summary, body);
    elements.conversationHistory.append(details);
  }
}

function appendHistoryContent(container, label, content) {
  const heading = document.createElement("p");
  heading.textContent = label;
  const text = document.createElement("pre");
  text.textContent = content;
  container.append(heading, text);
}

async function saveConversation(record) {
  const saved = await chrome.storage.local.get("conversationHistory");
  conversationHistory = AINavigatorHistory.prepend(saved.conversationHistory, record);
  await chrome.storage.local.set({ conversationHistory });
  renderConversationHistory();
}

async function applyPlanResponse(response, tabId) {
  const plan = AINavigatorWorkflow.parsePlanResponse(response);
  if (Number.isInteger(tabId)) plan.tabId = tabId;
  await chrome.storage.local.set({
    plan,
    planResponse: response,
    responseTabId: Number.isInteger(tabId) ? tabId : null
  });
  activePlan = plan;
  responseTabId = Number.isInteger(tabId) ? tabId : null;
  currentStep = 0;
  started = false;
  paused = false;
  completed = false;
  renderPlan(plan);
  await render();
  announce(`"${plan.task}" 계획을 적용했습니다. ${plan.steps.length}개 단계가 준비되었습니다.`);
}

function renderApplyButton() {
  elements.applyPlan.disabled = !elements.planResponse.value.trim();
}

async function copyPlanPrompt() {
  try {
    await navigator.clipboard.writeText(elements.planPrompt.value);
    announce("요청문을 복사했습니다.");
  } catch (error) {
    announce(`요청문을 복사하지 못했습니다: ${error.message}`);
  }
}

function playChime(completed) {
  try {
    const context = new AudioContext();
    const notes = completed ? [660, 880, 1175] : [740, 988];
    const now = context.currentTime;
    notes.forEach((frequency, index) => {
      const start = now + index * 0.12;
      const oscillator = context.createOscillator();
      const volume = context.createGain();
      oscillator.type = "sine";
      oscillator.frequency.value = frequency;
      volume.gain.setValueAtTime(0.0001, start);
      volume.gain.exponentialRampToValueAtTime(0.16, start + 0.025);
      volume.gain.exponentialRampToValueAtTime(0.0001, start + 0.19);
      oscillator.connect(volume);
      volume.connect(context.destination);
      oscillator.start(start);
      oscillator.stop(start + 0.2);
    });
    setTimeout(() => context.close(), 700);
  } catch (error) {
    console.warn("AI Navigator: 효과음을 재생하지 못했습니다.", error);
  }
}

function getProviderInfo(provider) {
  if (provider === "gemini") {
    return {
      name: "Gemini",
      url: "https://gemini.google.com/app",
      origin: "https://gemini.google.com/*"
    };
  }
  if (provider === "chatgpt") {
    return {
      name: "ChatGPT",
      url: "https://chatgpt.com/",
      origin: "https://chatgpt.com/*"
    };
  }
  return null;
}

function showError(error) {
  announce(`오류: ${error.message}`);
}
