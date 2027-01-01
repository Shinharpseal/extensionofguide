if (window.__aiNavigatorContentVersion !== "0.5.0") {
  if (window.__aiNavigatorContentListener) {
    chrome.runtime.onMessage.removeListener(window.__aiNavigatorContentListener);
  }
  document.querySelectorAll("[data-ai-navigator-overlay]").forEach((overlay) => overlay.remove());
  window.__aiNavigatorContentVersion = "0.5.0";

  const host = document.createElement("div");
  const targetIdAttribute = "data-ai-navigator-target-id";
  host.setAttribute("data-ai-navigator-overlay", "");
  const shadow = host.attachShadow({ mode: "closed" });

  shadow.innerHTML = `
    <style>
      :host {
        all: initial;
        position: fixed;
        z-index: 2147483647;
        inset: 0;
        pointer-events: none;
      }

      .spotlight {
        position: fixed;
        box-sizing: border-box;
        border: 2px dashed rgb(40 120 240 / 55%);
        border-radius: 8px;
        background: #2f80ff07;
        box-shadow: 0 0 0 2px #ffffffaa, 0 1px 8px #143f8a18;
        transition: left 180ms ease, top 180ms ease, width 180ms ease, height 180ms ease;
      }

      .guide-card {
        position: fixed;
        width: min(390px, calc(100vw - 32px));
        max-width: calc(100vw - 16px);
        min-width: 240px;
        min-height: 150px;
        max-height: calc(100vh - 16px);
        overflow: auto;
        box-sizing: border-box;
        padding: 21px;
        border: 1px solid #dce4ef;
        border-radius: 16px;
        background: #fff;
        box-shadow: 0 12px 32px #15243b26;
        color: #20242b;
        font: clamp(18px, 2.1vw, 29px)/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        pointer-events: auto;
        resize: both;
      }

      .guide-top {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 20px;
        cursor: move;
        touch-action: none;
        user-select: none;
      }

      .guide-label {
        margin: 0 0 12px;
        color: #2864dc;
        font-size: clamp(14px, 1.6vw, 23px);
        font-weight: 700;
        letter-spacing: .05em;
        text-transform: uppercase;
      }

      .guide-title {
        margin: 0;
        font-size: clamp(18px, 2.1vw, 29px);
        font-weight: 650;
      }

      .guide-description {
        margin: 16px 0 0;
        color: #6f7885;
        font-size: clamp(16px, 1.8vw, 25px);
      }

      .step-url {
        display: block;
        margin-top: 12px;
        color: #2458bb;
        font-size: clamp(14px, 1.6vw, 22px);
        overflow-wrap: anywhere;
      }

      .close {
        display: grid;
        width: 36px;
        height: 36px;
        flex: 0 0 36px;
        place-items: center;
        padding: 0;
        border: 0;
        border-radius: 12px;
        background: transparent;
        color: #75808c;
        cursor: pointer;
        font: 27px/1 sans-serif;
      }

      .close:hover {
        background: #f1f3f6;
      }

      .step {
        display: inline-block;
        margin-top: 22px;
        padding: 7px 14px;
        border-radius: 99px;
        background: #edf3ff;
        color: #2458bb;
        font-size: clamp(14px, 1.6vw, 23px);
        font-weight: 600;
      }
    </style>
    <div class="spotlight" hidden></div>
    <section class="guide-card" hidden role="status" aria-live="polite"
      title="상단을 끌어 이동하고 오른쪽 아래 모서리로 크기를 조절할 수 있습니다.">
      <div class="guide-top">
        <div>
          <p class="guide-label">AI Navigator · 테스트</p>
          <h2 class="guide-title"></h2>
        </div>
        <button class="close" type="button" aria-label="오버레이 제거">×</button>
      </div>
      <p class="guide-description"></p>
      <a class="step-url" hidden target="_blank" rel="noopener noreferrer"></a>
      <span class="step"></span>
    </section>
  `;

  document.documentElement.append(host);

  const spotlight = shadow.querySelector(".spotlight");
  const card = shadow.querySelector(".guide-card");
  const title = shadow.querySelector(".guide-title");
  const description = shadow.querySelector(".guide-description");
  const stepUrl = shadow.querySelector(".step-url");
  const stepIndicator = shadow.querySelector(".step");
  let activeStep;
  let activeTargetElement;
  let activeCoordinateSpace = "viewport";
  let cardPosition;
  let dragOrigin;

  function positionOverlay() {
    if (!activeStep) return;

    if (!activeStep.targetId && !activeStep.target) {
      spotlight.hidden = true;
      const cardWidth = card.getBoundingClientRect().width || Math.min(390, window.innerWidth - 32);
      const cardHeight = card.getBoundingClientRect().height || 180;
      cardPosition = {
        left: Math.max(8, Math.min(window.innerWidth - cardWidth - 8,
          cardPosition?.left ?? (window.innerWidth - cardWidth) / 2)),
        top: Math.max(8, Math.min(window.innerHeight - cardHeight - 8,
          cardPosition?.top ?? (window.innerHeight - cardHeight) / 3))
      };
      card.style.left = `${cardPosition.left}px`;
      card.style.top = `${cardPosition.top}px`;
      return true;
    }

    let left;
    let top;
    let width;
    let height;
    if (activeStep.targetId) {
      if (!activeTargetElement?.isConnected) {
        spotlight.hidden = true;
        return false;
      }
      const rect = activeTargetElement.getBoundingClientRect();
      const right = Math.min(window.innerWidth, rect.right);
      const bottom = Math.min(window.innerHeight, rect.bottom);
      left = Math.max(0, rect.left);
      top = Math.max(0, rect.top);
      width = right - left;
      height = bottom - top;
      if (width <= 0 || height <= 0) {
        spotlight.hidden = true;
        return false;
      }
    } else {
      const target = getViewportTarget(activeStep.target);
      width = Math.max(100, Math.min(window.innerWidth - 24, window.innerWidth * target.width));
      height = Math.max(64, Math.min(window.innerHeight - 24, window.innerHeight * target.height));
      left = Math.max(12, Math.min(window.innerWidth - width - 12, window.innerWidth * target.left));
      top = Math.max(12, Math.min(window.innerHeight - height - 12, window.innerHeight * target.top));
    }

    spotlight.hidden = false;
    spotlight.style.left = `${left}px`;
    spotlight.style.top = `${top}px`;
    spotlight.style.width = `${width}px`;
    spotlight.style.height = `${height}px`;

    const cardWidth = card.getBoundingClientRect().width || Math.min(390, window.innerWidth - 32);
    const preferredTop = top + height + 12;
    const cardHeight = card.getBoundingClientRect().height;
    const preferredCardTop = preferredTop + cardHeight <= window.innerHeight - 12
      ? preferredTop
      : Math.max(12, top - cardHeight - 12);
    const cardLeft = cardPosition?.left ?? Math.max(16, Math.min(window.innerWidth - cardWidth - 16, left));
    const cardTop = cardPosition?.top ?? preferredCardTop;
    cardPosition = {
      left: Math.max(8, Math.min(window.innerWidth - cardWidth - 8, cardLeft)),
      top: Math.max(8, Math.min(window.innerHeight - cardHeight - 8, cardTop))
    };
    card.style.left = `${cardPosition.left}px`;
    card.style.top = `${cardPosition.top}px`;
    return true;
  }

  function getPageHeight() {
    const root = document.documentElement;
    const body = document.body;
    return Math.max(root.scrollHeight, root.offsetHeight, body?.scrollHeight ?? 0, body?.offsetHeight ?? 0);
  }

  function getViewportTarget(target) {
    if (activeCoordinateSpace !== "page") return target;
    return AINavigatorWorkflow.projectPageTargetToViewport(
      target,
      getPageHeight(),
      window.innerHeight,
      window.scrollY
    );
  }

  const contentListener = (message, _sender, sendResponse) => {
    if (message?.type !== "navigator:overlay:v2") return false;

    if (message.command === "remove") {
      activeStep = undefined;
      activeTargetElement = undefined;
      activeCoordinateSpace = "viewport";
      cardPosition = undefined;
      spotlight.hidden = true;
      card.hidden = true;
      sendResponse({ ok: true });
      return false;
    }

    activeStep = message.step;
    activeCoordinateSpace = message.coordinateSpace === "page" ? "page" : "viewport";
    activeTargetElement = activeStep.targetId
      ? findTargetElement(activeStep.targetId)
      : undefined;
    if (activeStep.targetId && !activeTargetElement) {
      activeStep = undefined;
      sendResponse({
        ok: false,
        error: "대상 UI 요소를 찾지 못했습니다. 페이지가 바뀌었으면 새 계획을 만들어 주세요."
      });
      return false;
    }
    title.textContent = message.step.goal ?? message.step.title ?? "";
    stepUrl.hidden = !message.step.url;
    stepUrl.href = message.step.url ?? "";
    stepUrl.textContent = message.step.url ?? "";
    description.textContent = [
      message.step.expected_element ? `찾을 요소: ${message.step.expected_element}` : "",
      message.step.completion_condition ? `완료 조건: ${message.step.completion_condition}` : message.step.description ?? ""
    ].filter(Boolean).join(" · ");
    stepIndicator.textContent = `단계 ${message.stepNumber} / ${message.stepCount}`;
    if (activeCoordinateSpace === "page" && activeStep.target) {
      const pageHeight = getPageHeight();
      const scrollTop = AINavigatorWorkflow.pageTargetScrollTop(
        activeStep.target,
        pageHeight,
        window.innerHeight
      );
      const scroller = document.scrollingElement || document.documentElement;
      scroller.scrollTop = scrollTop;
    }
    spotlight.hidden = false;
    card.hidden = false;
    if (activeStep.targetId) {
      const rect = activeTargetElement.getBoundingClientRect();
      if (rect.bottom <= 0 || rect.top >= window.innerHeight
        || rect.right <= 0 || rect.left >= window.innerWidth) {
        activeTargetElement.scrollIntoView({ block: "center", inline: "center" });
      }
    }
    if (!positionOverlay()) {
      sendResponse({ ok: false, error: "대상 UI 요소가 현재 페이지 화면에 표시되지 않습니다." });
      return false;
    }
    sendResponse({ ok: true });
    return false;
  };
  window.__aiNavigatorContentListener = contentListener;
  chrome.runtime.onMessage.addListener(contentListener);

  function findTargetElement(targetId) {
    const roots = [document];
    const visitedRoots = new Set();
    while (roots.length) {
      const root = roots.shift();
      if (visitedRoots.has(root)) continue;
      visitedRoots.add(root);
      for (const element of root.querySelectorAll(`[${targetIdAttribute}]`)) {
        if (element.getAttribute(targetIdAttribute) === targetId) return element;
      }
      for (const element of root.querySelectorAll("*")) {
        if (element.shadowRoot) roots.push(element.shadowRoot);
      }
    }
    return undefined;
  }

  shadow.querySelector(".close").addEventListener("click", () => {
    activeStep = undefined;
    activeTargetElement = undefined;
    spotlight.hidden = true;
    card.hidden = true;
  });

  shadow.querySelector(".guide-top").addEventListener("pointerdown", (event) => {
    if (event.target.closest("button")) return;
    const rect = card.getBoundingClientRect();
    dragOrigin = { x: event.clientX, y: event.clientY, left: rect.left, top: rect.top };
    card.setPointerCapture(event.pointerId);
    event.preventDefault();
  });

  card.addEventListener("pointermove", (event) => {
    if (!dragOrigin) return;
    const width = card.getBoundingClientRect().width;
    const height = card.getBoundingClientRect().height;
    cardPosition = {
      left: Math.max(8, Math.min(window.innerWidth - width - 8, dragOrigin.left + event.clientX - dragOrigin.x)),
      top: Math.max(8, Math.min(window.innerHeight - height - 8, dragOrigin.top + event.clientY - dragOrigin.y))
    };
    card.style.left = `${cardPosition.left}px`;
    card.style.top = `${cardPosition.top}px`;
  });

  const endDrag = () => {
    dragOrigin = undefined;
    if (activeStep) positionOverlay();
  };
  card.addEventListener("pointerup", endDrag);
  card.addEventListener("pointercancel", endDrag);

  window.addEventListener("resize", positionOverlay, { passive: true });
  window.addEventListener("scroll", positionOverlay, { passive: true, capture: true });
}
