const elements = {
  goal: document.querySelector("#goal-input"),
  reset: document.querySelector("#reset-button"),
  openGuide: document.querySelector("#open-guide-button"),
  guideDialog: document.querySelector("#guide-dialog"),
  closeGuide: document.querySelector("#close-guide-button"),
  pageDataConsentDialog: document.querySelector("#page-data-consent-dialog"),
  pageDataConsentMessage: document.querySelector("#page-data-consent-description"),
  allowPageData: document.querySelector("#allow-page-data-button"),
  declinePageData: document.querySelector("#decline-page-data-button"),
  providerStatus: document.querySelector("#provider-status"),
  providerGemini: document.querySelector("#provider-gemini"),
  providerChatGPT: document.querySelector("#provider-chatgpt"),
  aiQuestion: document.querySelector("#ai-question"),
  aiAnswer: document.querySelector("#ai-answer"),
  askAI: document.querySelector("#ask-ai-button"),
  questionLoading: document.querySelector("#question-loading"),
  buildOverview: document.querySelector("#build-overview-button"),
  overviewLoading: document.querySelector("#overview-loading"),
  overviewFeedback: document.querySelector("#overview-feedback"),
  overviewPreview: document.querySelector("#overview-preview"),
  overviewTask: document.querySelector("#overview-task"),
  overviewStatus: document.querySelector("#overview-status"),
  overviewSteps: document.querySelector("#overview-steps"),
  openAI: document.querySelector("#open-ai-button"),
  checkConnection: document.querySelector("#check-connection-button"),
  disconnect: document.querySelector("#disconnect-button"),
  generatePlan: document.querySelector("#build-plan-prompt-button"),
  planPrompt: document.querySelector("#plan-prompt"),
  copyPlanPrompt: document.querySelector("#copy-plan-prompt-button"),
  planResponse: document.querySelector("#plan-response"),
  applyPlan: document.querySelector("#apply-plan-button"),
  planLoading: document.querySelector("#plan-loading"),
  planLoadingText: document.querySelector("#plan-loading-text"),
  planFeedback: document.querySelector("#plan-feedback"),
  planPreview: document.querySelector("#plan-preview"),
  planTitle: document.querySelector("#plan-title"),
  planStatus: document.querySelector("#plan-status"),
  planSteps: document.querySelector("#plan-steps"),
  progressQuestion: document.querySelector("#progress-question"),
  checkProgress: document.querySelector("#check-progress-button"),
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
let providerTabOpened = false;
let providerTabId = null;
let overviewPlan = null;
let activePlan = null;
let responseTabId = null;
let responseCoordinateSpace = "viewport";
let currentTargetIds = null;
let pendingProvider = null;
let providerConnection = "disconnected";
let generatingPlan = false;
let generatingOverview = false;
let sendingQuestion = false;
let pageDataConsentPending = false;
let pageDataConsentResolver = null;
let conversationHistory = [];
let saveTimer;

initialize().catch(showError);

async function initialize() {
  const saved = await chrome.storage.local.get([
    "goal", "provider", "plan", "planResponse", "overviewResponse",
    "responseTabId", "responseCoordinateSpace",
    "conversationHistory", "domSnapshotMigrationComplete"
  ]);
  elements.goal.value = saved.goal ?? "";
  elements.planResponse.value = saved.planResponse ?? "";
  responseCoordinateSpace = saved.responseCoordinateSpace === "element"
    || saved.responseCoordinateSpace === "page"
    ? saved.responseCoordinateSpace
    : "viewport";
  conversationHistory = AINavigatorHistory.normalize(saved.conversationHistory);
  responseTabId = Number.isInteger(saved.responseTabId) ? saved.responseTabId : null;
  selectedProvider = saved.provider ?? null;
  if (saved.overviewResponse) {
    try {
      overviewPlan = AINavigatorWorkflow.parseOverviewResponse(saved.overviewResponse);
    } catch (error) {
      await chrome.storage.local.remove("overviewResponse");
      announce(`저장된 전체 흐름 형식이 올바르지 않아 지웠습니다. 새 흐름을 요청해 주세요. (${error.message})`);
    }
  }
  if (saved.plan) {
    try {
      activePlan = AINavigatorWorkflow.parsePlanResponse(JSON.stringify(saved.plan));
      if (Number.isInteger(saved.plan.tabId)) activePlan.tabId = saved.plan.tabId;
      activePlan.coordinateSpace = saved.plan.coordinateSpace === "element"
        || saved.plan.coordinateSpace === "page"
        ? saved.plan.coordinateSpace
        : "viewport";
    } catch (error) {
      await chrome.storage.local.remove([
        "plan", "planResponse", "responseTabId", "responseCoordinateSpace"
      ]);
      announce(`저장된 계획 형식이 이전 버전이어서 지웠습니다. 새 계획을 만들어 주세요. (${error.message})`);
    }
  }
  completed = Boolean(activePlan?.completed);
  currentStep = completed ? Math.max(0, (activePlan?.steps.length ?? 0) - 1) : 0;
  renderApplyButton();
  renderProvider();
  renderOverview(overviewPlan);
  renderPlan(activePlan);
  renderConversationHistory();
  if (!saved.domSnapshotMigrationComplete) {
    try {
      await AINavigatorScreenshotStorage.clearLatest();
      await chrome.storage.local.set({ domSnapshotMigrationComplete: true });
    } catch (error) {
      announce(`이전 버전의 캡처를 삭제하지 못했습니다: ${error.message}`);
    }
  }
  render();
}

elements.providerGemini.addEventListener("click", () => selectProvider("gemini").catch(showError));
elements.providerChatGPT.addEventListener("click", () => selectProvider("chatgpt").catch(showError));
elements.buildOverview.addEventListener("click", () => generateOverview());
elements.openGuide.addEventListener("click", () => elements.guideDialog.showModal());
elements.closeGuide.addEventListener("click", () => elements.guideDialog.close());
elements.allowPageData.addEventListener("click", () => finishPageDataConsent(true));
elements.declinePageData.addEventListener("click", () => finishPageDataConsent(false));
elements.pageDataConsentDialog.addEventListener("cancel", (event) => {
  event.preventDefault();
  finishPageDataConsent(false);
});
chrome.tabs.onRemoved.addListener((tabId) => {
  if (tabId !== providerTabId) return;
  providerTabId = null;
  providerTabOpened = false;
  providerConnection = "disconnected";
  renderProvider();
  announce("AI 웹사이트 탭이 닫혔습니다. 다시 열고 연결을 확인해 주세요.");
});

elements.openAI.addEventListener("click", async () => {
  const provider = getProviderInfo(selectedProvider);
  if (!provider) return;

  try {
    const [activeTab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    const currentWindowId = activeTab?.windowId;
    const permitted = await chrome.permissions.contains({ origins: [provider.origin] });
    const tabs = permitted
      ? await chrome.tabs.query({ url: provider.urlPattern })
      : [];
    const existingTab = Number.isInteger(currentWindowId)
      ? tabs
        .filter((tab) => Number.isInteger(tab.id) && tab.windowId === currentWindowId)
        .sort((left, right) => Number(right.active) - Number(left.active) || right.id - left.id)[0]
      : null;
    const tab = existingTab
      ? existingTab
      : await chrome.tabs.create({
        url: provider.url,
        active: false,
        ...(Number.isInteger(currentWindowId) ? { windowId: currentWindowId } : {})
      });
    if (!Number.isInteger(tab?.id)) throw new Error("AI 웹사이트 탭을 열지 못했습니다.");

    providerTabOpened = true;
    providerTabId = tab.id;
    if (providerConnection !== "connected") providerConnection = "disconnected";
    renderProvider();
    announce(permitted
      ? `${provider.name} 웹사이트를 백그라운드 탭으로 열었습니다. 로그인이 필요하면 해당 탭에서 로그인한 뒤 이 페이지로 돌아와 '03 · 연결 확인'을 누르세요.`
      : `${provider.name} 웹사이트를 백그라운드 탭으로 열었습니다. 연결하려면 AI를 다시 선택해 사이트 접근 권한을 허용한 뒤 연결을 확인하세요.`);
  } catch (error) {
    announce(`AI 웹사이트를 열지 못했습니다: ${error.message}`);
  }
});

elements.disconnect.addEventListener("click", async () => {
  try {
    const provider = getProviderInfo(selectedProvider);
    if (provider) {
      await chrome.permissions.remove({ origins: [provider.origin] });
      if (await chrome.permissions.contains({ origins: [provider.origin] })) {
        throw new Error(`${provider.name} 사이트 권한을 해제하지 못했습니다.`);
      }
    }
    await chrome.storage.local.remove("provider");
    selectedProvider = null;
    providerTabOpened = false;
    providerTabId = null;
    providerConnection = "disconnected";
    renderProvider();
    announce(`${provider?.name ?? "AI"} 연결과 사이트 접근 권한을 해제했습니다. 이미 열린 AI 탭은 직접 닫아 주세요.`);
  } catch (error) {
    showError(error);
  }
});

elements.checkConnection.addEventListener("click", () => refreshProviderConnection(selectedProvider, true));
elements.copyPlanPrompt.addEventListener("click", copyPlanPrompt);
elements.askAI.addEventListener("click", () => sendQuestion());

async function sendQuestion() {
  const question = elements.aiQuestion.value.trim();
  if (!question) {
    announce("AI에게 보낼 질문을 입력하세요.");
    elements.aiQuestion.focus();
    return;
  }
  if (!getProviderInfo(selectedProvider)) {
    announce("먼저 Gemini 또는 ChatGPT를 선택하세요.");
    return;
  }
  if (providerConnection !== "connected") {
    announce("AI 답변을 받으려면 '02 · AI 웹사이트 열기'로 사이트를 열고 로그인한 뒤 '03 · 연결 확인'을 눌러 주세요.");
    return;
  }

  const requestedProvider = selectedProvider;
  sendingQuestion = true;
  elements.aiAnswer.value = "";
  setRequestLoading("question");
  renderProvider();
  announce("선택한 AI에 질문을 보내고 답변을 기다리는 중입니다.");
  try {
    const result = await chrome.runtime.sendMessage({
      type: "navigator:ask-ai",
      provider: requestedProvider,
      question
    });
    if (!result?.ok) throw new Error(result?.error || "AI에서 답변을 받지 못했습니다.");
    if (selectedProvider !== requestedProvider) {
      throw new Error("요청 중 선택한 AI가 바뀌어 받은 답변을 표시하지 않았습니다.");
    }

    elements.aiAnswer.value = result.response.response;
    try {
      await saveConversation({
        createdAt: Date.now(),
        provider: requestedProvider,
        goal: "일반 질문",
        prompt: question,
        response: result.response.response
      });
    } catch (error) {
      announce(`답변은 받았지만 이전 대화에 저장하지 못했습니다: ${error.message}`);
      return;
    }
    announce("AI 답변을 받았습니다.");
  } catch (error) {
    announce(`질문을 처리하지 못했습니다: ${error.message}${getAIRecoveryHint()}`);
  } finally {
    sendingQuestion = false;
    setRequestLoading(null);
    renderProvider();
  }
}

async function generateOverview() {
  const requestedGoal = elements.goal.value.trim();
  if (!requestedGoal) {
    announce("작업 목표를 먼저 입력하세요.");
    elements.goal.focus();
    return;
  }
  if (!getProviderInfo(selectedProvider) || providerConnection !== "connected") {
    announce("전체 흐름을 만들려면 먼저 Gemini 또는 ChatGPT 연결을 확인하세요.");
    return;
  }

  const requestedProvider = selectedProvider;
  generatingOverview = true;
  elements.overviewLoading.hidden = false;
  setOverviewFeedback("");
  overviewPlan = null;
  renderOverview(null);
  renderProvider();
  announce("작업 목표를 바탕으로 전체적인 흐름을 AI에 요청하고 있습니다.");

  try {
    await chrome.storage.local.remove("overviewResponse");
    const result = await chrome.runtime.sendMessage({
      type: "navigator:ask-ai",
      provider: requestedProvider,
      question: AINavigatorWorkflow.buildOverviewPrompt(requestedGoal)
    });
    if (!result?.ok || typeof result.response?.response !== "string") {
      throw new Error(result?.error || "AI에서 전체 흐름을 받지 못했습니다.");
    }
    if (elements.goal.value.trim() !== requestedGoal) {
      throw new Error("요청 중 작업 목표가 바뀌어 받은 전체 흐름을 표시하지 않았습니다. 다시 요청해 주세요.");
    }
    if (selectedProvider !== requestedProvider) {
      throw new Error("요청 중 AI 제공자가 바뀌어 받은 전체 흐름을 표시하지 않았습니다. 다시 요청해 주세요.");
    }

    const response = result.response.response;
    const plan = AINavigatorWorkflow.parseOverviewResponse(response);
    await chrome.storage.local.set({ overviewResponse: response });
    overviewPlan = plan;
    renderOverview(overviewPlan);

    let historyError = null;
    try {
      await saveConversation({
        createdAt: Date.now(),
        provider: requestedProvider,
        goal: requestedGoal,
        prompt: "전체적인 흐름 가이드 생성",
        response
      });
    } catch (error) {
      historyError = error;
    }
    setOverviewFeedback("전체적인 흐름 가이드가 생성되었습니다.");
    announce(historyError
      ? `전체 흐름은 생성했지만 이전 대화에 저장하지 못했습니다: ${historyError.message}`
      : "전체적인 흐름 가이드를 생성했습니다.");
  } catch (error) {
    const message = `${error.message}${getAIRecoveryHint()}`;
    setOverviewFeedback(`전체 흐름을 만들지 못했습니다: ${message}`, true);
    announce(`전체 흐름을 만들지 못했습니다: ${message}`);
  } finally {
    generatingOverview = false;
    elements.overviewLoading.hidden = true;
    renderProvider();
  }
}

elements.generatePlan.addEventListener("click", async () => {
  if (!getProviderInfo(selectedProvider)) {
    announce("먼저 Gemini 또는 ChatGPT를 선택하세요.");
    return;
  }
  if (providerConnection !== "connected") {
    announce("AI 입력창 연결을 확인한 뒤 다시 요청해 주세요.");
    return;
  }
  if (!elements.goal.value.trim()) {
    announce("작업 목표를 먼저 입력하세요.");
    elements.goal.focus();
    return;
  }
  if (!await confirmPageDataConsent("현재 화면을 읽어 화면 기반 계획을 만들려면")) {
    announce("동의하지 않아 화면을 수집하지 않았습니다. 동의가 필요해 요청을 진행할 수 없습니다. 다시 요청하면 동의 창이 다시 표시됩니다.");
    return;
  }

  generatingPlan = true;
  setRequestLoading("plan", "현재 화면을 읽어 AI에 요청을 보내는 중입니다.");
  setPlanFeedback("");
  const previousTabId = activePlan?.tabId;
  started = false;
  paused = false;
  render();
  renderProvider();
  announce("현재 페이지에서 보이는 UI 요소를 읽어 선택한 AI에 보내고 응답을 기다리는 중입니다.");
  const requestedGoal = elements.goal.value.trim();
  const requestedProvider = selectedProvider;
  elements.planResponse.value = "";
  elements.progressQuestion.value = "";
  responseTabId = null;
  renderApplyButton();
  try {
    await chrome.storage.local.remove("planResponse");
    if (previousTabId !== undefined) {
      const removed = await sendOverlayCommand("remove", previousTabId);
      if (!removed.ok) throw new Error(`기존 가이드를 정리하지 못했습니다: ${removed.error}`);
    }
    const [pageTab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (typeof pageTab?.id !== "number") {
      throw new Error("UI를 읽을 웹페이지를 찾지 못했습니다.");
    }
    const inspection = await chrome.runtime.sendMessage({
      type: "navigator:inspect-page",
      tabId: pageTab.id
    });
    if (!inspection?.ok) throw new Error(inspection?.error || "페이지 UI를 읽지 못했습니다.");
    const { pageSnapshot } = inspection.response;
    setRequestLoading("plan", "AI 응답을 가져오는 중입니다.");
    currentTargetIds = pageSnapshot.elements.map((element) => element.id);
    const prompt = AINavigatorWorkflow.buildPlanPrompt(requestedGoal, pageSnapshot);
    responseCoordinateSpace = "element";
    elements.planPrompt.value = prompt;
    elements.planPrompt.hidden = false;
    elements.copyPlanPrompt.hidden = false;
    setRequestLoading("plan", "AI 계획을 기다리는 중입니다.");
    const result = await chrome.runtime.sendMessage({
      type: "navigator:generate-plan",
      provider: requestedProvider,
      prompt,
      pageTabId: pageTab.id,
      pageSnapshot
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
    setPlanFeedback("AI 응답을 받았습니다. 계획을 검증하고 적용하는 중입니다.");
    await chrome.storage.local.set({
      planResponse: elements.planResponse.value,
      responseTabId,
      responseCoordinateSpace
    });
    let historyError = null;
    try {
      await saveConversation({
        createdAt: Date.now(),
        provider: requestedProvider,
        goal: requestedGoal,
        prompt: `현재 화면의 UI 요소 ${currentTargetIds.length}개 기반 계획 요청`,
        response: elements.planResponse.value
      });
    } catch (error) {
      historyError = error;
    }
    await applyPlanResponse(
      elements.planResponse.value,
      responseTabId,
      responseCoordinateSpace,
      false,
      3,
      currentTargetIds
    );
    setPlanFeedback("계획 검증 및 적용이 완료되었습니다.");
    if (historyError) {
      announce(`계획은 적용했지만 대화 기록을 저장하지 못했습니다: ${historyError.message}`);
    }
  } catch (error) {
    const message = `${error.message}${getAIRecoveryHint()}`;
    setPlanFeedback(`계획을 만들지 못했습니다: ${message}`, true);
    announce(`계획을 만들지 못했습니다: ${message}`);
  } finally {
    generatingPlan = false;
    setRequestLoading(null);
    renderApplyButton();
    render();
    renderProvider();
  }
});

elements.planResponse.addEventListener("input", () => {
  renderApplyButton();
  setPlanFeedback("");
});
elements.checkProgress.addEventListener("click", () => checkProgress());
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
elements.applyPlan.addEventListener("click", async () => {
  setPlanFeedback("계획을 검증하고 적용하는 중입니다.");
  try {
    await applyPlanResponse(
      elements.planResponse.value,
      responseTabId ?? activePlan?.tabId,
      responseCoordinateSpace
    );
    setPlanFeedback("계획 검증 및 적용이 완료되었습니다.");
  } catch (error) {
    setPlanFeedback(`계획을 적용하지 못했습니다: ${error.message}`, true);
    announce(`계획을 적용하지 못했습니다: ${error.message}`);
  }
});

elements.goal.addEventListener("input", () => {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    chrome.storage.local.set({ goal: elements.goal.value.trim() }).catch(showError);
  }, 250);
  if (overviewPlan) {
    overviewPlan = null;
    renderOverview(null);
    chrome.storage.local.remove("overviewResponse").catch(showError);
  }
  setOverviewFeedback("");
  if (activePlan || responseTabId !== null || elements.planPrompt.value || elements.planResponse.value) {
    const previousTabId = activePlan?.tabId ?? responseTabId;
    activePlan = null;
    started = false;
    paused = false;
    completed = false;
    responseTabId = null;
    currentTargetIds = null;
    responseCoordinateSpace = "viewport";
    elements.planPrompt.value = "";
    elements.planPrompt.hidden = true;
    elements.copyPlanPrompt.hidden = true;
    elements.planResponse.value = "";
    elements.progressQuestion.value = "";
    renderApplyButton();
    chrome.storage.local.remove([
      "plan", "planResponse", "responseTabId", "responseCoordinateSpace"
    ]).catch(showError);
    renderPlan(null);
    sendOverlayCommand("remove", previousTabId).then((result) => {
      if (!result.ok) announce(result.error);
    });
    render();
  }
  renderProvider();
});

elements.start.addEventListener("click", async () => {
  if (completed) return;
  if (!activePlan?.steps.length) {
    announce("현재 페이지의 UI 요소를 읽어 AI 계획을 먼저 만들어 주세요.");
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
    await checkProgress();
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
    await chrome.storage.local.remove([
      "goal", "plan", "planResponse", "overviewResponse",
      "responseTabId", "responseCoordinateSpace"
    ]);
  } catch (error) {
    showError(error);
    return;
  }
  elements.goal.value = "";
  overviewPlan = null;
  renderOverview(null);
  setOverviewFeedback("");
  activePlan = null;
  responseTabId = null;
  currentTargetIds = null;
  responseCoordinateSpace = "viewport";
  elements.planPrompt.value = "";
  elements.planPrompt.hidden = true;
  elements.copyPlanPrompt.hidden = true;
  elements.planResponse.value = "";
  elements.progressQuestion.value = "";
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
  elements.counter.textContent = completed ? "완료" : `${progressValue} / ${stepCount}`;
  elements.progress.setAttribute("aria-valuemax", String(stepCount));
  elements.number.textContent = completed ? "✓" : step ? String(currentStep + 1).padStart(2, "0") : "—";
  elements.title.textContent = completed ? "목표가 완료되었습니다." : step?.goal ?? "먼저 AI 계획을 만들어 주세요.";
  elements.description.textContent = completed
    ? activePlan?.status_message || "AI가 현재 화면에서 목표 달성을 확인했습니다."
    : step
    ? `찾을 요소: ${step.expected_element} 완료 조건: ${step.completion_condition}`
    : "목표를 입력하고 현재 페이지의 UI 요소를 AI에 보내면 맞춤 단계가 표시됩니다.";
  elements.progressFill.style.width = `${stepCount ? (progressValue / stepCount) * 100 : 0}%`;
  elements.progress.setAttribute("aria-valuenow", String(progressValue));
  elements.start.disabled = !stepCount || generatingPlan || completed;
  elements.previous.disabled = !started || paused || currentStep === 0;
  elements.next.disabled = !started || paused || generatingPlan;
  elements.next.innerHTML = step && currentStep === stepCount - 1
    ? "현재 화면 확인 <span aria-hidden=\"true\">↻</span>"
    : "다음 <span aria-hidden=\"true\">→</span>";
  elements.checkProgress.disabled = !activePlan?.steps.length
    || completed
    || generatingPlan
    || providerConnection !== "connected";
  elements.pause.disabled = !started || generatingPlan;
  elements.pause.textContent = paused ? "계속하기" : "일시정지";
  elements.restart.disabled = !stepCount || generatingPlan || completed;
  elements.stop.disabled = !started || generatingPlan;
  elements.start.textContent = completed ? "완료되었습니다" : started
    ? "현재 단계 다시 표시"
    : "AI 가이드 시작";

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
    coordinateSpace: activePlan?.coordinateSpace ?? "viewport",
    tabId
  }).catch((error) => ({ ok: false, error: error.message }));
}

function announce(message) {
  elements.notice.textContent = message;
}

function getAIRecoveryHint() {
  return " '02 · AI 웹사이트 열기'로 AI 사이트를 열어 로그인과 응답 상태를 확인하고, '03 · 연결 확인'을 다시 눌러 주세요.";
}

function setRequestLoading(kind, message) {
  elements.questionLoading.hidden = kind !== "question";
  elements.planLoading.hidden = kind !== "plan";
  if (kind === "plan" && message) elements.planLoadingText.textContent = message;
}

function setPlanFeedback(message, isError = false) {
  elements.planFeedback.textContent = message;
  elements.planFeedback.hidden = !message;
  elements.planFeedback.classList.toggle("is-error", isError);
}

function setOverviewFeedback(message, isError = false) {
  elements.overviewFeedback.textContent = message;
  elements.overviewFeedback.hidden = !message;
  elements.overviewFeedback.classList.toggle("is-error", isError);
}

function confirmPageDataConsent(action) {
  if (pageDataConsentResolver) return Promise.resolve(false);

  pageDataConsentPending = true;
  elements.pageDataConsentMessage.textContent = `${action} 동의가 필요합니다. 허용하기 전에는 페이지를 읽거나 정보를 전송하지 않습니다.`;
  renderProvider();
  elements.pageDataConsentDialog.showModal();
  return new Promise((resolve) => {
    pageDataConsentResolver = resolve;
  });
}

function finishPageDataConsent(allowed) {
  if (!pageDataConsentResolver) return;

  const resolve = pageDataConsentResolver;
  pageDataConsentResolver = null;
  pageDataConsentPending = false;
  elements.pageDataConsentDialog.close();
  renderProvider();
  resolve(allowed);
}

async function selectProvider(provider) {
  const info = getProviderInfo(provider);
  if (!info) return;
  if (selectedProvider === provider) {
    let permitted;
    try {
      permitted = await chrome.permissions.request({ origins: [info.origin] });
    } catch (error) {
      providerTabOpened = false;
      providerTabId = null;
      providerConnection = "disconnected";
      renderProvider();
      throw error;
    }
    if (!permitted) {
      providerTabOpened = false;
      providerTabId = null;
      providerConnection = "disconnected";
      renderProvider();
      announce(`${info.name} 사이트 접근 권한을 허용해야 사용할 수 있습니다. 다시 선택하면 권한 요청을 다시 표시합니다.`);
      return;
    }
    if (providerTabOpened && providerConnection === "connected") {
      announce(`${info.name} 입력창 연결이 이미 확인되었습니다.`);
      return;
    }
    providerConnection = "disconnected";
    renderProvider();
    announce(providerTabOpened
      ? `${info.name} 탭에서 로그인한 뒤 '03 · 연결 확인'을 누르세요.`
      : `${info.name} 사이트 권한이 준비되었습니다. '02 · AI 웹사이트 열기'를 누른 뒤 연결을 확인하세요.`);
    return;
  }

  const previousProvider = getProviderInfo(selectedProvider);
  const previousConnection = providerConnection;
  pendingProvider = provider;
  providerConnection = "switching";
  renderProvider();
  let permitted;
  try {
    permitted = await chrome.permissions.request({ origins: [info.origin] });
  } catch (error) {
    pendingProvider = null;
    providerConnection = previousConnection;
    renderProvider();
    throw error;
  }
  if (!permitted) {
    pendingProvider = null;
    providerConnection = previousConnection;
    renderProvider();
    announce(`${info.name} 사이트 접근 권한을 허용해야 사용할 수 있습니다. 다시 선택하면 권한 요청을 다시 표시합니다.`);
    return;
  }

  if (previousProvider) {
    providerConnection = "disconnecting";
    renderProvider();
    let oldPermissionRemoved = false;
    try {
      await chrome.permissions.remove({ origins: [previousProvider.origin] });
      oldPermissionRemoved = !(await chrome.permissions.contains({ origins: [previousProvider.origin] }));
      if (!oldPermissionRemoved) throw new Error(`${previousProvider.name} 사이트 권한을 해제하지 못했습니다.`);
      await chrome.storage.local.remove("provider");
      selectedProvider = null;
      providerTabOpened = false;
      providerTabId = null;
      providerConnection = "disconnected";
      renderProvider();
    } catch (error) {
      pendingProvider = null;
      if (oldPermissionRemoved) {
        selectedProvider = null;
        providerTabOpened = false;
        providerTabId = null;
        providerConnection = "disconnected";
      } else {
        providerConnection = previousConnection;
      }
      try {
        await chrome.permissions.remove({ origins: [info.origin] });
      } catch (cleanupError) {
        announce(`${error.message} 새 사이트 권한도 해제하지 못했습니다: ${cleanupError.message}`);
      }
      renderProvider();
      throw error;
    }
    announce(`${previousProvider.name} 연결을 끊었습니다. ${info.name}에 연결합니다.`);
  }

  try {
    await chrome.storage.local.set({ provider });
  } catch (error) {
    pendingProvider = null;
    selectedProvider = null;
    providerTabOpened = false;
    providerTabId = null;
    providerConnection = "disconnected";
    try {
      await chrome.permissions.remove({ origins: [info.origin] });
    } catch (cleanupError) {
      announce(`${error.message} 새 사이트 권한도 해제하지 못했습니다: ${cleanupError.message}`);
    }
    renderProvider();
    throw error;
  }
  selectedProvider = provider;
  providerTabOpened = false;
  providerTabId = null;
  pendingProvider = null;
  providerConnection = "disconnected";
  renderProvider();
  announce(`${info.name}을 선택했습니다. '02 · AI 웹사이트 열기'를 눌러 로그인한 뒤 연결을 확인하세요.`);
}

async function refreshProviderConnection(provider, notify = false) {
  if (!getProviderInfo(provider)) return;
  if (!providerTabOpened) {
    announce("먼저 '02 · AI 웹사이트 열기'를 눌러 AI 사이트 탭을 열어 주세요.");
    return;
  }
  providerConnection = "connecting";
  renderProvider();
  try {
    const result = await chrome.runtime.sendMessage({
      type: "navigator:check-provider",
      provider
    });
    if (selectedProvider !== provider) return;
    if (!result?.ok) throw new Error(result?.error || "AI 연결 상태를 확인하지 못했습니다.");

    providerConnection = result.response?.connected ? "connected" : "disconnected";
    renderProvider();
    if (notify) {
      announce(providerConnection === "connected"
        ? `${getProviderInfo(provider).name} AI 입력창 연결됨.`
        : `${getProviderInfo(provider).name} 입력창을 찾지 못했습니다. '02 · AI 웹사이트 열기'로 사이트를 열고 로그인한 뒤 다시 확인해 주세요.`);
    }
  } catch (error) {
    if (selectedProvider !== provider) return;
    providerConnection = "disconnected";
    renderProvider();
    if (notify) announce(`${getProviderInfo(provider).name} 연결 확인 실패: ${error.message} '02 · AI 웹사이트 열기'로 사이트를 열고 로그인한 뒤 다시 확인해 주세요.`);
  }
}

function renderProvider() {
  const provider = getProviderInfo(selectedProvider);
  const pending = getProviderInfo(pendingProvider);
  const busy = generatingPlan
    || generatingOverview
    || sendingQuestion
    || pageDataConsentPending
    || providerConnection === "connecting"
    || providerConnection === "disconnecting"
    || providerConnection === "switching";
  elements.providerGemini.setAttribute("aria-pressed", String(selectedProvider === "gemini"));
  elements.providerChatGPT.setAttribute("aria-pressed", String(selectedProvider === "chatgpt"));
  elements.providerStatus.textContent = !provider
    ? pending ? `${pending.name} 연결 준비 중…` : "연결 끊김"
    : providerConnection === "connected" ? `${provider.name} 입력창 연결됨`
      : providerConnection === "connecting" ? `${provider.name} 연결 확인 중…`
        : providerConnection === "disconnecting" ? `${provider.name} 연결 해제 중…`
          : providerConnection === "switching" ? `${provider.name} 변경 중…`
          : providerTabOpened ? `${provider.name} 사이트 열림 · 연결 확인 필요`
            : `${provider.name} 선택됨 · 사이트 열기 필요`;
  elements.providerGemini.disabled = busy;
  elements.providerChatGPT.disabled = busy;
  elements.openAI.disabled = busy || !provider;
  elements.checkConnection.disabled = busy || !provider || !providerTabOpened;
  elements.disconnect.disabled = busy || !provider;
  elements.buildOverview.disabled = busy
    || providerConnection !== "connected"
    || !elements.goal.value.trim();
  elements.generatePlan.disabled = busy;
  elements.checkProgress.disabled = busy || !activePlan?.steps.length || completed || providerConnection !== "connected";
  elements.askAI.disabled = busy || providerConnection !== "connected";
}

function renderOverview(plan) {
  elements.overviewSteps.replaceChildren();
  elements.overviewPreview.hidden = !plan;
  if (!plan) return;

  elements.overviewTask.textContent = plan.task;
  elements.overviewStatus.textContent = plan.status_message
    || `${plan.steps.length}개의 전체 작업 단계입니다.`;
  for (const step of plan.steps) {
    const item = document.createElement("li");
    const goal = document.createElement("strong");
    goal.textContent = step.goal;
    const detail = document.createElement("span");
    detail.textContent = `필요한 화면 또는 결과: ${step.expected_element}\n완료 조건: ${step.completion_condition}`;
    item.append(goal, detail);
    if (step.url) {
      const link = document.createElement("a");
      link.href = step.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = step.url;
      item.append(link);
    }
    elements.overviewSteps.append(item);
  }
}

function renderPlan(plan) {
  elements.planSteps.replaceChildren();
  elements.planPreview.hidden = !plan;
  if (!plan) return;

  elements.planTitle.textContent = plan.task;
  elements.planStatus.textContent = plan.status_message
    || (plan.completed ? "AI가 목표가 완료된 것을 확인했습니다." : `${plan.steps.length}개의 다음 단계가 준비되었습니다.`);
  for (const step of plan.steps) {
    const item = document.createElement("li");
    const goal = document.createElement("strong");
    goal.textContent = step.goal;
    const detail = document.createElement("span");
    detail.textContent = `찾을 요소: ${step.expected_element}\n완료 조건: ${step.completion_condition}`;
    item.append(goal, detail);
    if (step.url) {
      const link = document.createElement("a");
      link.href = step.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = step.url;
      item.append(link);
    }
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

async function checkProgress() {
  if (!activePlan?.steps.length || activePlan.completed) return;
  if (!getProviderInfo(selectedProvider)) {
    announce("진행 상황을 확인하려면 먼저 Gemini 또는 ChatGPT를 연결하세요.");
    return;
  }
  if (providerConnection !== "connected") {
    announce("AI 입력창 연결을 확인한 뒤 다시 진행 상황을 요청해 주세요.");
    return;
  }

  const previousPlan = activePlan;
  const previousStarted = started;
  const previousPaused = paused;
  const requestedGoal = elements.goal.value.trim();
  const requestedProvider = selectedProvider;
  const requestedQuestion = elements.progressQuestion.value.trim();
  if (!await confirmPageDataConsent("현재 화면을 다시 읽어 진행 상황을 확인하려면")) {
    announce("동의하지 않아 화면을 수집하지 않았습니다. 동의가 필요해 진행 상황을 확인할 수 없습니다. 다시 요청하면 동의 창이 다시 표시됩니다.");
    return;
  }
  generatingPlan = true;
  setRequestLoading("plan", "현재 화면을 다시 읽고 있습니다.");
  setPlanFeedback("");
  elements.planResponse.value = "";
  elements.progressQuestion.value = "";
  renderApplyButton();
  started = false;
  paused = false;
  renderApplyButton();
  render();
  renderProvider();
  announce("현재 페이지의 UI 요소를 다시 읽어 진행 상황과 완료 여부를 AI에 확인하고 있습니다.");

  try {
    await chrome.storage.local.remove("planResponse");
    const removed = await sendOverlayCommand("remove", previousPlan.tabId);
    if (!removed.ok) throw new Error(`기존 가이드를 정리하지 못했습니다: ${removed.error}`);

    const [pageTab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (typeof pageTab?.id !== "number" || pageTab.id !== previousPlan.tabId) {
      throw new Error("처음 계획을 만든 웹페이지로 돌아간 뒤 다시 확인해 주세요.");
    }

    const inspection = await chrome.runtime.sendMessage({
      type: "navigator:inspect-page",
      tabId: pageTab.id
    });
    if (!inspection?.ok) throw new Error(inspection?.error || "페이지 UI를 읽지 못했습니다.");
    const { pageSnapshot } = inspection.response;
    setRequestLoading("plan", "진행 상황 답변을 AI에서 가져오는 중입니다.");
    currentTargetIds = pageSnapshot.elements.map((element) => element.id);
    const prompt = AINavigatorWorkflow.buildProgressPrompt(
      requestedGoal,
      previousPlan.steps,
      currentStep,
      requestedQuestion,
      pageSnapshot
    );
    responseCoordinateSpace = "element";

    const result = await chrome.runtime.sendMessage({
      type: "navigator:generate-plan",
      provider: requestedProvider,
      prompt,
      pageTabId: pageTab.id,
      pageSnapshot
    });
    if (!result?.ok) throw new Error(result?.error || "AI에서 진행 상황을 확인하지 못했습니다.");
    if (elements.goal.value.trim() !== requestedGoal || activePlan !== previousPlan) {
      throw new Error("요청 중 작업 목표가 바뀌어 받은 진행 안내를 적용하지 않았습니다.");
    }
    if (selectedProvider !== requestedProvider) {
      throw new Error("요청 중 AI 제공자가 바뀌어 받은 진행 안내를 적용하지 않았습니다.");
    }

    elements.planResponse.value = result.response.response;
    responseTabId = result.response.tabId;
    renderApplyButton();
    setPlanFeedback("AI 응답을 받았습니다. 진행 계획을 검증하고 적용하는 중입니다.");
    await chrome.storage.local.set({
      planResponse: elements.planResponse.value,
      responseTabId,
      responseCoordinateSpace
    });
    let historyError = null;
    try {
      await saveConversation({
        createdAt: Date.now(),
        provider: requestedProvider,
        goal: requestedGoal,
        prompt: `현재 화면의 UI 요소 ${currentTargetIds.length}개 기반 진행 확인: ${
          requestedQuestion || "추가 질문 없음"
        }`,
        response: elements.planResponse.value
      });
    } catch (error) {
      historyError = error;
    }
    await applyPlanResponse(
      elements.planResponse.value,
      responseTabId,
      responseCoordinateSpace,
      true,
      3,
      currentTargetIds
    );
    elements.progressQuestion.value = "";
    setPlanFeedback("진행 계획 검증 및 적용이 완료되었습니다.");
    if (historyError) {
      announce(`진행 안내는 적용했지만 대화 기록을 저장하지 못했습니다: ${historyError.message}`);
    }
  } catch (error) {
    setPlanFeedback(`진행 상황을 확인하지 못했습니다: ${error.message}${getAIRecoveryHint(error)}`, true);
    let message = `${error.message}${getAIRecoveryHint(error)}`;
    if (activePlan === previousPlan) {
      started = previousStarted;
      paused = previousPaused;
      if (previousStarted && !previousPaused) {
        const restored = await sendOverlayCommand("show", previousPlan.tabId);
        if (!restored.ok) {
          message += ` 기존 가이드도 복원하지 못했습니다: ${restored.error}`;
        }
      }
    }
    announce(`진행 상황을 확인하지 못했습니다: ${message}`);
  } finally {
    generatingPlan = false;
    setRequestLoading(null);
    renderApplyButton();
    render();
    renderProvider();
  }
}

async function applyPlanResponse(
  response,
  tabId,
  coordinateSpace = responseCoordinateSpace,
  continuingPlan = false,
  maxBatchSteps = 3,
  availableTargetIds = currentTargetIds
) {
  const plan = AINavigatorWorkflow.parsePlanResponse(response, maxBatchSteps, availableTargetIds);
  let retainedStepCount = 0;
  if (continuingPlan && activePlan) {
    const merged = AINavigatorWorkflow.mergeProgressSteps(activePlan.steps, currentStep, plan);
    plan.steps = merged.steps;
    retainedStepCount = merged.retainedStepCount;
  }
  if (Number.isInteger(tabId)) plan.tabId = tabId;
  const retainsLegacyPageTargets = continuingPlan
    && activePlan?.coordinateSpace === "page"
    && activePlan.steps.slice(0, retainedStepCount).some((step) => !step.targetId);
  const targetCoordinateSpace = coordinateSpace === "element" || coordinateSpace === "page"
    ? coordinateSpace
    : "viewport";
  plan.coordinateSpace = retainsLegacyPageTargets ? "page" : targetCoordinateSpace;
  await chrome.storage.local.set({
    plan,
    planResponse: response,
    responseTabId: Number.isInteger(tabId) ? tabId : null,
    responseCoordinateSpace: plan.coordinateSpace
  });
  activePlan = plan;
  responseTabId = Number.isInteger(tabId) ? tabId : null;
  currentStep = plan.completed
    ? Math.max(0, plan.steps.length - 1)
    : continuingPlan ? retainedStepCount : 0;
  started = continuingPlan && !plan.completed;
  paused = false;
  completed = plan.completed;
  renderPlan(plan);
  await render();
  if (plan.completed) {
    playChime(true);
    announce(`"${plan.task}" 목표가 완료되었습니다. AI가 현재 화면으로 완료를 확인했습니다.`);
  } else if (continuingPlan) {
    playChime(false);
    announce(`AI가 현재 화면을 확인했습니다. ${plan.steps.length - retainedStepCount}개의 다음 단계를 준비했습니다.`);
  } else {
    announce(plan.status_message || `"${plan.task}" 다음 ${plan.steps.length}개 단계가 준비되었습니다.`);
  }
}

function renderApplyButton() {
  const hasResponse = Boolean(elements.planResponse.value.trim());
  elements.applyPlan.hidden = !hasResponse;
  elements.applyPlan.disabled = generatingPlan || !hasResponse;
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
      urlPattern: "https://gemini.google.com/*",
      origin: "https://gemini.google.com/*"
    };
  }
  if (provider === "chatgpt") {
    return {
      name: "ChatGPT",
      url: "https://chatgpt.com/",
      urlPattern: "https://chatgpt.com/*",
      origin: "https://chatgpt.com/*"
    };
  }
  return null;
}

function showError(error) {
  announce(`오류: ${error.message}`);
}
