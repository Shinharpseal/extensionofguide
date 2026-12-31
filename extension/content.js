if (!window.__aiNavigatorContentReady) {
  window.__aiNavigatorContentReady = true;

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
        width: min(292px, calc(100vw - 32px));
        box-sizing: border-box;
        padding: 13px 14px 12px;
        border: 1px solid #dce4ef;
        border-radius: 10px;
        background: #fff;
        box-shadow: 0 8px 26px #15243b26;
        color: #20242b;
        font: 13px/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        pointer-events: auto;
      }

      .guide-top {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 12px;
      }

      .guide-label {
        margin: 0 0 5px;
        color: #2864dc;
        font-size: 10px;
        font-weight: 700;
        letter-spacing: .05em;
        text-transform: uppercase;
      }

      .guide-title {
        margin: 0;
        font-size: 13px;
        font-weight: 650;
      }

      .guide-description {
        margin: 6px 0 0;
        color: #6f7885;
        font-size: 11px;
      }

      .close {
        display: grid;
        width: 24px;
        height: 24px;
        flex: 0 0 24px;
        place-items: center;
        padding: 0;
        border: 0;
        border-radius: 6px;
        background: transparent;
        color: #75808c;
        cursor: pointer;
        font: 18px/1 sans-serif;
      }

      .close:hover {
        background: #f1f3f6;
      }

      .step {
        display: inline-block;
        margin-top: 10px;
        padding: 3px 7px;
        border-radius: 99px;
        background: #edf3ff;
        color: #2458bb;
        font-size: 10px;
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

    const cardWidth = Math.min(292, window.innerWidth - 32);
    const cardLeft = Math.max(16, Math.min(window.innerWidth - cardWidth - 16, left));
    const preferredTop = top + height + 12;
    const cardTop = preferredTop + 112 < window.innerHeight ? preferredTop : Math.max(12, top - 112);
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
    title.textContent = message.step.title;
    description.textContent = message.step.description;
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
