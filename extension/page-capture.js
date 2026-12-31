globalThis.AINavigatorScreenshot = (() => {
  const maxTileCount = 60;
  const overlapRatio = 0.15;
  const captureInterval = 550;
  const maxCanvasDimension = 16000;
  const maxCanvasPixels = 12000000;

  async function captureFullPage(tabId, windowId, onProgress = () => {}) {
    const original = await getPageMetrics(tabId);
    if (!original.viewportWidth || !original.viewportHeight || !original.pageHeight) {
      throw new Error("페이지 크기를 확인하지 못했습니다.");
    }

    const tiles = [];
    let pageHeight = original.pageHeight;
    let targetY = 0;
    let previousY = -1;
    let captureError = null;

    try {
      while (true) {
        if (tiles.length >= maxTileCount) {
          throw new Error(`페이지가 너무 길어 ${maxTileCount}개 구간 안에 캡처할 수 없습니다.`);
        }

        const [activeTab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
        if (activeTab?.id !== tabId) {
          throw new Error("캡처 중 활성 탭이 바뀌어 중단했습니다.");
        }

        await chrome.scripting.executeScript({
          target: { tabId },
          func: (scrollY, scrollX) => {
            const scroller = document.scrollingElement || document.documentElement;
            scroller.scrollLeft = scrollX;
            scroller.scrollTop = scrollY;
          },
          args: [targetY, original.scrollX]
        });
        await wait(captureInterval);

        const metrics = await getPageMetrics(tabId);
        pageHeight = Math.max(pageHeight, metrics.pageHeight);
        if (tiles.length && metrics.scrollY <= previousY) {
          throw new Error("페이지를 아래로 스크롤할 수 없어 전체 화면을 캡처하지 못했습니다.");
        }

        const screenshot = await chrome.tabs.captureVisibleTab(windowId, { format: "png" });
        if (!screenshot?.startsWith("data:image/png;base64,")) {
          throw new Error("페이지 캡처 구간을 이미지로 가져오지 못했습니다.");
        }
        tiles.push({
          screenshot,
          scrollY: metrics.scrollY,
          viewportWidth: metrics.viewportWidth,
          viewportHeight: metrics.viewportHeight
        });
        onProgress(tiles.length);

        const afterCapture = await getPageMetrics(tabId);
        pageHeight = Math.max(pageHeight, afterCapture.pageHeight);
        if (metrics.scrollY + metrics.viewportHeight >= pageHeight) break;

        previousY = metrics.scrollY;
        const overlap = Math.min(120, Math.floor(metrics.viewportHeight * overlapRatio));
        targetY = metrics.scrollY + Math.max(1, metrics.viewportHeight - overlap);
      }
    } catch (error) {
      captureError = error;
    }

    let restoreError = null;
    try {
      await chrome.scripting.executeScript({
        target: { tabId },
        func: (scrollY, scrollX) => {
          const scroller = document.scrollingElement || document.documentElement;
          scroller.scrollLeft = scrollX;
          scroller.scrollTop = scrollY;
        },
        args: [original.scrollY, original.scrollX]
      });
    } catch (error) {
      restoreError = error;
    }

    if (captureError && restoreError) {
      throw new Error(`${captureError.message} 페이지 위치 복원도 실패했습니다: ${restoreError.message}`);
    }
    if (captureError) throw captureError;
    if (restoreError) {
      throw new Error(`캡처 후 페이지 위치를 복원하지 못했습니다: ${restoreError.message}`);
    }

    return {
      screenshot: await stitchTiles(tiles, pageHeight),
      pageHeight,
      tileCount: tiles.length
    };
  }

  async function getPageMetrics(tabId) {
    const [result] = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => {
        const root = document.documentElement;
        const body = document.body;
        return {
          pageHeight: Math.max(root.scrollHeight, root.offsetHeight, body?.scrollHeight ?? 0, body?.offsetHeight ?? 0),
          viewportWidth: window.innerWidth,
          viewportHeight: window.innerHeight,
          scrollX: window.scrollX,
          scrollY: window.scrollY
        };
      }
    });
    if (!result?.result) throw new Error("페이지 크기 정보를 읽지 못했습니다.");
    return result.result;
  }

  async function stitchTiles(tiles, pageHeight) {
    const first = await loadImage(tiles[0].screenshot);
    const pixelRatioY = first.naturalHeight / tiles[0].viewportHeight;
    const output = calculateOutputSize(first.naturalWidth, pageHeight * pixelRatioY);
    const canvas = document.createElement("canvas");
    canvas.width = output.width;
    canvas.height = output.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("전체 페이지 이미지를 만들 수 없습니다.");

    let coveredThrough = 0;
    for (let index = 0; index < tiles.length; index += 1) {
      const tile = tiles[index];
      const image = index === 0 ? first : await loadImage(tile.screenshot);
      if (image.naturalWidth !== first.naturalWidth || image.naturalHeight !== first.naturalHeight) {
        throw new Error("캡처 도중 화면 크기가 바뀌어 이미지를 이어 붙이지 못했습니다.");
      }
      const crop = getTileCrop(tile, coveredThrough, pageHeight);
      if (!crop) continue;
      if (crop.start > coveredThrough) {
        throw new Error("캡처 구간 사이에 빈 화면이 있어 전체 이미지를 이어 붙이지 못했습니다.");
      }

      const sourceY = (crop.start - tile.scrollY) * pixelRatioY;
      const sourceHeight = crop.height * pixelRatioY;
      context.drawImage(
        image,
        0,
        sourceY,
        image.naturalWidth,
        sourceHeight,
        0,
        crop.start * pixelRatioY * output.scale,
        output.width,
        sourceHeight * output.scale
      );
      coveredThrough = crop.start + crop.height;
    }

    if (coveredThrough < pageHeight) {
      throw new Error("페이지 끝까지 캡처하지 못했습니다. 다시 시도해 주세요.");
    }

    try {
      return canvas.toDataURL("image/png");
    } catch (error) {
      throw new Error(`전체 페이지 이미지를 내보내지 못했습니다: ${error.message}`);
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  }

  function getTileCrop(tile, coveredThrough, pageHeight) {
    const start = Math.max(coveredThrough, tile.scrollY);
    const end = Math.min(pageHeight, tile.scrollY + tile.viewportHeight);
    if (end <= start) return null;
    return { start, height: end - start };
  }

  function calculateOutputSize(width, height) {
    const scale = Math.min(
      1,
      maxCanvasDimension / width,
      maxCanvasDimension / height,
      Math.sqrt(maxCanvasPixels / (width * height))
    );
    return {
      width: Math.max(1, Math.floor(width * scale)),
      height: Math.max(1, Math.floor(height * scale)),
      scale
    };
  }

  function loadImage(source) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("캡처 구간을 읽지 못했습니다."));
      image.src = source;
    });
  }

  function wait(milliseconds) {
    return new Promise((resolve) => setTimeout(resolve, milliseconds));
  }

  return Object.freeze({ calculateOutputSize, captureFullPage, getTileCrop });
})();
