const steps = [
  {
    title: "설정 메뉴를 찾아보세요.",
    description: "페이지 왼쪽 위 영역이 강조됩니다.",
    target: { left: 0.07, top: 0.12, width: 0.27, height: 0.15 }
  },
  {
    title: "원하는 항목을 살펴보세요.",
    description: "가운데 콘텐츠 영역을 확인해 보세요.",
    target: { left: 0.39, top: 0.38, width: 0.34, height: 0.17 }
  },
  {
    title: "변경 내용을 확인해 보세요.",
    description: "마지막 강조 영역에서 작업을 마무리합니다.",
    target: { left: 0.56, top: 0.68, width: 0.31, height: 0.15 }
  }
];

const elements = {
  goal: document.querySelector("#goal-input"),
  reset: document.querySelector("#reset-button"),
  providerStatus: document.querySelector("#provider-status"),
  providerGemini: document.querySelector("#provider-gemini"),
  providerChatGPT: document.querySelector("#provider-chatgpt"),
  openAI: document.querySelector("#open-ai-button"),
  disconnect: document.querySelector("#disconnect-button"),
  buildPlanPrompt: document.querySelector("#build-plan-prompt-button"),
  planPrompt: document.querySelector("#plan-prompt"),
  copyPlanPrompt: document.querySelector("#copy-plan-prompt-button"),
  planResponse: document.querySelector("#plan-response"),
  applyPlan: document.querySelector("#apply-plan-button"),
  planPreview: document.querySelector("#plan-preview"),
  planTitle: document.querySelector("#plan-title"),
  planSteps: document.querySelector("#plan-steps"),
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
let selectedProvider = null;
let saveTimer;

initialize().catch(showError);

async function initialize() {
  const saved = await chrome.storage.local.get(["goal", "provider", "plan"]);
  elements.goal.value = saved.goal ?? "";
  selectedProvider = saved.provider ?? null;
  renderProvider();
  renderPlan(saved.plan ?? null);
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
    await chrome.storage.local.remove("provider");
    selectedProvider = null;
    renderProvider();
    announce("AI 선택을 해제했습니다. 이미 열린 AI 웹사이트 탭은 직접 닫아 주세요.");
  } catch (error) {
    showError(error);
  }
});

elements.buildPlanPrompt.addEventListener("click", async () => {
  if (!getProviderInfo(selectedProvider)) {
    announce("먼저 Gemini 또는 ChatGPT를 선택하세요.");
    return;
  }
  if (!elements.goal.value.trim()) {
    announce("작업 목표를 먼저 입력하세요.");
    elements.goal.focus();
    return;
  }

  const prompt = AINavigatorWorkflow.buildPlanPrompt(elements.goal.value);
  elements.planPrompt.value = prompt;
  elements.planPrompt.hidden = false;
  elements.copyPlanPrompt.hidden = false;
  await copyPlanPrompt();
});

elements.copyPlanPrompt.addEventListener("click", copyPlanPrompt);

elements.applyPlan.addEventListener("click", async () => {
  try {
    const plan = AINavigatorWorkflow.parsePlanResponse(elements.planResponse.value);
    await chrome.storage.local.set({ plan });
    renderPlan(plan);
    announce(`"${plan.task}" 계획을 검증해 적용했습니다. ${plan.steps.length}개 단계가 준비되었습니다.`);
  } catch (error) {
    announce(error.message);
  }
});

elements.goal.addEventListener("input", () => {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    chrome.storage.local.set({ goal: elements.goal.value.trim() }).catch(showError);
  }, 250);
  elements.buildPlanPrompt.disabled = !elements.goal.value.trim() || !selectedProvider;
});

elements.start.addEventListener("click", async () => {
  started = true;
  paused = false;
  currentStep = 0;
  await render();
  announce("샘플 테스트 가이드를 시작했습니다.");
});

elements.previous.addEventListener("click", async () => {
  if (currentStep === 0) return;
  currentStep -= 1;
  await render();
});

elements.next.addEventListener("click", async () => {
  if (!started || currentStep >= steps.length - 1) return;
  currentStep += 1;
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
  currentStep = 0;
  started = true;
  paused = false;
  await render();
  announce("가이드를 처음부터 다시 시작했습니다.");
});

elements.stop.addEventListener("click", async () => {
  const result = await sendOverlayCommand("remove");
  started = false;
  paused = false;
  currentStep = 0;
  render();
  announce(result.ok ? "튜토리얼을 종료했습니다." : result.error);
});

elements.reset.addEventListener("click", async () => {
  clearTimeout(saveTimer);
  try {
    await chrome.storage.local.remove(["goal", "plan"]);
  } catch (error) {
    showError(error);
    return;
  }
  elements.goal.value = "";
  elements.planResponse.value = "";
  elements.planPrompt.value = "";
  elements.planPrompt.hidden = true;
  elements.copyPlanPrompt.hidden = true;
  renderPlan(null);
  const result = await sendOverlayCommand("remove");
  started = false;
  paused = false;
  currentStep = 0;
  render();
  announce(result.ok ? "목표와 테스트 진행 상태를 초기화했습니다." : result.error);
});

async function render() {
  const step = steps[currentStep];
  elements.counter.textContent = `${currentStep + 1} / ${steps.length}`;
  elements.number.textContent = String(currentStep + 1).padStart(2, "0");
  elements.title.textContent = step.title;
  elements.description.textContent = step.description;
  elements.progressFill.style.width = `${started ? ((currentStep + 1) / steps.length) * 100 : 0}%`;
  elements.progress.setAttribute("aria-valuenow", started ? String(currentStep + 1) : "0");
  elements.previous.disabled = currentStep === 0;
  elements.next.disabled = !started || currentStep === steps.length - 1;
  elements.pause.disabled = !started;
  elements.pause.textContent = paused ? "계속하기" : "일시정지";
  elements.start.textContent = started ? "현재 단계 다시 표시" : "테스트 가이드 시작";

  if (!started || paused) return;
  const result = await sendOverlayCommand("show");
  if (!result.ok) announce(result.error);
}

function sendOverlayCommand(command) {
  return chrome.runtime.sendMessage({
    type: "navigator:overlay",
    command,
    step: steps[currentStep],
    stepNumber: currentStep + 1,
    stepCount: steps.length
  }).catch((error) => ({ ok: false, error: error.message }));
}

function announce(message) {
  elements.notice.textContent = message;
}

async function selectProvider(provider) {
  await chrome.storage.local.set({ provider });
  selectedProvider = provider;
  renderProvider();
  announce(`${getProviderInfo(provider).name}을 선택했습니다. 실제 연결 상태는 AI 사이트에서 직접 확인해야 합니다.`);
}

function renderProvider() {
  const provider = getProviderInfo(selectedProvider);
  elements.providerGemini.setAttribute("aria-pressed", String(selectedProvider === "gemini"));
  elements.providerChatGPT.setAttribute("aria-pressed", String(selectedProvider === "chatgpt"));
  elements.providerStatus.textContent = provider ? `${provider.name} 선택됨 · 사이트 연결 미확인` : "선택 안 됨";
  elements.openAI.disabled = !provider;
  elements.disconnect.disabled = !provider;
  elements.buildPlanPrompt.disabled = !provider || !elements.goal.value.trim();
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
    detail.textContent = `찾을 요소: ${step.expected_element} · 완료 조건: ${step.completion_condition}`;
    item.append(goal, detail);
    elements.planSteps.append(item);
  }
}

async function copyPlanPrompt() {
  try {
    await navigator.clipboard.writeText(elements.planPrompt.value);
    announce("요청문을 복사했습니다. AI 사이트에 직접 붙여 넣으세요.");
  } catch (error) {
    announce(`요청문을 클립보드에 복사하지 못했습니다. 아래 텍스트를 직접 복사하세요. (${error.message})`);
  }
}

function getProviderInfo(provider) {
  if (provider === "gemini") return { name: "Gemini", url: "https://gemini.google.com/app" };
  if (provider === "chatgpt") return { name: "ChatGPT", url: "https://chatgpt.com/" };
  return null;
}

function showError(error) {
  announce(`저장하지 못했습니다: ${error.message}`);
}
