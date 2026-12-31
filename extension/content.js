if (window.__aiNavigatorContentVersion !== "0.3.0") {
  document.querySelectorAll("[data-ai-navigator-overlay]").forEach((overlay) => overlay.remove());
  window.__aiNavigatorContentVersion = "0.3.0";

  const host = document.createElement("div");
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
        border: 3px dashed #2878f0;
        border-radius: 8px;
        background: #2f80ff0b;
        box-shadow: 0 0 0 3px #ffffffcc, 0 2px 14px #143f8a24;
        transition: left 180ms ease, top 180ms ease, width 180ms ease, height 180ms ease;
      }

      .guide-card {
        position: fixed;
        width: min(520px, calc(100vw - 32px));
        max-height: calc(100vh - 24px);
        overflow: auto;
        box-sizing: border-box;
        padding: 28px;
        border: 1px solid #dce4ef;
        border-radius: 16px;
        background: #fff;
        box-shadow: 0 12px 32px #15243b26;
        color: #20242b;
        font: clamp(24px, 2.8vw, 39px)/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        pointer-events: auto;
      }

      .guide-top {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 20px;
      }

      .guide-label {
        margin: 0 0 12px;
        color: #2864dc;
        font-size: clamp(19px, 2.1vw, 30px);
        font-weight: 700;
        letter-spacing: .05em;
        text-transform: uppercase;
      }

      .guide-title {
        margin: 0;
        font-size: clamp(24px, 2.8vw, 39px);
        font-weight: 650;
      }

      .guide-description {
        margin: 16px 0 0;
        color: #6f7885;
        font-size: clamp(22px, 2.35vw, 33px);
      }

      .close {
        display: grid;
        width: 48px;
        height: 48px;
        flex: 0 0 48px;
        place-items: center;
        padding: 0;
        border: 0;
        border-radius: 12px;
        background: transparent;
        color: #75808c;
        cursor: pointer;
        font: 36px/1 sans-serif;
      }

      .close:hover {
        background: #f1f3f6;
      }

      .step {
        display: inline-block;
        margin-top: 22px;
        padding: 9px 18px;
        border-radius: 99px;
        background: #edf3ff;
        color: #2458bb;
        font-size: clamp(19px, 2.1vw, 30px);
        font-weight: 600;
      }
    </style>
    <div class="spotlight" hidden></div>
    <section class="guide-card" hidden role="status" aria-live="polite">
      <div class="guide-top">
        <div>
          <p class="guide-label">AI Navigator · 테스트</p>
          <h2 class="guide-title"></h2>
        </div>
        <button class="close" type="button" aria-label="오버레이 제거">×</button>
      </div>
      <p class="guide-description"></p>
      <span class="step"></span>
    </section>
  `;

  document.documentElement.append(host);

  const spotlight = shadow.querySelector(".spotlight");
  const card = shadow.querySelector(".guide-card");
  const title = shadow.querySelector(".guide-title");
  const description = shadow.querySelector(".guide-description");
  const stepIndicator = shadow.querySelector(".step");
  let activeStep;

  function positionOverlay() {
    if (!activeStep) return;

    const width = Math.max(100, Math.min(window.innerWidth - 24, window.innerWidth * activeStep.target.width));
    const height = Math.max(64, Math.min(window.innerHeight - 24, window.innerHeight * activeStep.target.height));
    const left = Math.max(12, Math.min(window.innerWidth - width - 12, window.innerWidth * activeStep.target.left));
    const top = Math.max(12, Math.min(window.innerHeight - height - 12, window.innerHeight * activeStep.target.top));

    spotlight.style.left = `${left}px`;
    spotlight.style.top = `${top}px`;
    spotlight.style.width = `${width}px`;
    spotlight.style.height = `${height}px`;

    const cardWidth = Math.min(520, window.innerWidth - 32);
    const cardLeft = Math.max(16, Math.min(window.innerWidth - cardWidth - 16, left));
    const preferredTop = top + height + 12;
    const cardHeight = card.getBoundingClientRect().height;
    const cardTop = preferredTop + cardHeight <= window.innerHeight - 12
      ? preferredTop
      : Math.max(12, top - cardHeight - 12);
    card.style.left = `${cardLeft}px`;
    card.style.top = `${cardTop}px`;
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type !== "navigator:overlay") return false;

    if (message.command === "remove") {
      activeStep = undefined;
      spotlight.hidden = true;
      card.hidden = true;
      sendResponse({ ok: true });
      return false;
    }

    if (!message.step?.target) {
      sendResponse({ ok: false, error: "표시할 테스트 단계 데이터가 없습니다." });
      return false;
    }

    activeStep = message.step;
    title.textContent = message.step.goal ?? message.step.title ?? "";
    description.textContent = [
      message.step.expected_element ? `찾을 요소: ${message.step.expected_element}` : "",
      message.step.completion_condition ? `완료 조건: ${message.step.completion_condition}` : message.step.description ?? ""
    ].filter(Boolean).join(" · ");
    stepIndicator.textContent = `단계 ${message.stepNumber} / ${message.stepCount}`;
    spotlight.hidden = false;
    card.hidden = false;
    positionOverlay();
    sendResponse({ ok: true });
    return false;
  });

  shadow.querySelector(".close").addEventListener("click", () => {
    activeStep = undefined;
    spotlight.hidden = true;
    card.hidden = true;
  });

  window.addEventListener("resize", positionOverlay, { passive: true });
  window.addEventListener("scroll", positionOverlay, { passive: true, capture: true });
}
