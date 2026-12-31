const assert = require("node:assert/strict");
const fs = require("node:fs");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(new URL("../extension/page-capture.js", `file://${__filename}`), "utf8");

function createCaptureContext() {
  const page = { height: 1300, width: 800, viewportHeight: 600, scrollX: 0, scrollY: 200 };
  const scroller = {
    get scrollLeft() { return page.scrollX; },
    set scrollLeft(value) { page.scrollX = value; },
    get scrollTop() { return page.scrollY; },
    set scrollTop(value) {
      page.scrollY = Math.max(0, Math.min(page.height - page.viewportHeight, value));
    }
  };
  const root = {
    get scrollHeight() { return page.height; },
    get offsetHeight() { return page.height; }
  };
  const document = {
    scrollingElement: scroller,
    documentElement: root,
    body: root,
    createElement() {
      return {
        width: 0,
        height: 0,
        getContext: () => ({ drawImage() {} }),
        toDataURL: () => "data:image/png;base64,stitched"
      };
    }
  };
  const window = {
    innerWidth: page.width,
    innerHeight: page.viewportHeight,
    get scrollX() { return page.scrollX; },
    get scrollY() { return page.scrollY; }
  };
  let captures = 0;
  const chrome = {
    tabs: {
      query: async () => [{ id: 7 }],
      captureVisibleTab: async () => {
        captures += 1;
        return "data:image/png;base64,tile";
      }
    },
    scripting: {
      executeScript: async ({ func, args = [] }) => [{ result: func(...args) }]
    }
  };
  class FakeImage {
    naturalWidth = page.width;
    naturalHeight = page.viewportHeight;
    set src(_value) {
      queueMicrotask(() => this.onload());
    }
  }
  const context = {
    chrome,
    document,
    globalThis: {},
    window,
    Image: FakeImage,
    setTimeout
  };
  vm.runInNewContext(source, context);
  return { page, captures: () => captures, screenshot: context.globalThis.AINavigatorScreenshot };
}

test("captures and stitches full-page tiles, then restores the original scroll position", async () => {
  const { page, captures, screenshot } = createCaptureContext();
  const progress = [];
  const result = await screenshot.captureFullPage(7, 1, (count) => progress.push(count));

  assert.equal(result.screenshot, "data:image/png;base64,stitched");
  assert.equal(result.pageHeight, 1300);
  assert.equal(result.tileCount, 3);
  assert.equal(captures(), 3);
  assert.deepEqual(progress, [1, 2, 3]);
  assert.equal(page.scrollY, 200);
});

test("scales large stitched images below canvas limits", () => {
  const { screenshot } = createCaptureContext();
  const size = screenshot.calculateOutputSize(4000, 20000);

  assert.ok(size.width <= 16000);
  assert.ok(size.height <= 16000);
  assert.ok(size.width * size.height <= 12000000);
});

test("crops tile overlap without leaving gaps", () => {
  const { screenshot } = createCaptureContext();
  const firstCrop = screenshot.getTileCrop({ scrollY: 0, viewportHeight: 600 }, 0, 1300);
  const secondCrop = screenshot.getTileCrop({ scrollY: 510, viewportHeight: 600 }, 600, 1300);

  assert.deepEqual(JSON.parse(JSON.stringify(firstCrop)), { start: 0, height: 600 });
  assert.deepEqual(JSON.parse(JSON.stringify(secondCrop)), { start: 600, height: 510 });
});
