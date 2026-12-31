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
let saveTimer;

initialize().catch(showError);

async function initialize() {
  const saved = await chrome.storage.local.get("goal");
  elements.goal.value = saved.goal ?? "";
  render();
}

elements.goal.addEventListener("input", () => {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    chrome.storage.local.set({ goal: elements.goal.value.trim() }).catch(showError);
  }, 250);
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
  elements.goal.value = "";
  await chrome.storage.local.remove("goal");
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

function showError(error) {
  announce(`저장하지 못했습니다: ${error.message}`);
}
