globalThis.AINavigatorScreenshotStorage = (() => {
  const databaseName = "ai-navigator";
  const storeName = "screenshots";
  const latestKey = "latest";
  const version = 1;

  function openDatabase() {
    if (!globalThis.indexedDB) {
      return Promise.reject(new Error("브라우저에서 캡처 저장소를 사용할 수 없습니다."));
    }

    return new Promise((resolve, reject) => {
      const request = indexedDB.open(databaseName, version);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(storeName)) {
          database.createObjectStore(storeName);
        }
      };
      request.onsuccess = () => {
        request.result.onversionchange = () => request.result.close();
        resolve(request.result);
      };
      request.onerror = () => reject(new Error(
        `캡처 저장소를 열지 못했습니다: ${request.error?.message ?? "알 수 없는 오류"}`
      ));
      request.onblocked = () => reject(new Error("캡처 저장소가 다른 창에서 사용 중입니다."));
    });
  }

  async function withDatabase(operation) {
    const database = await openDatabase();
    try {
      return await operation(database);
    } finally {
      database.close();
    }
  }

  function runStoreRequest(database, mode, operation) {
    return new Promise((resolve, reject) => {
      let transaction;
      let request;
      let result;
      try {
        transaction = database.transaction(storeName, mode);
        transaction.oncomplete = () => resolve(result);
        transaction.onerror = () => reject(new Error(
          `캡처 저장 작업이 실패했습니다: ${transaction.error?.message ?? "알 수 없는 오류"}`
        ));
        transaction.onabort = () => reject(new Error("캡처 저장 작업이 중단되었습니다."));
        request = operation(transaction.objectStore(storeName));
        request.onsuccess = () => {
          result = request.result;
        };
        request.onerror = () => reject(new Error(
          `캡처 데이터에 접근하지 못했습니다: ${request.error?.message ?? "알 수 없는 오류"}`
        ));
      } catch (error) {
        transaction?.abort();
        reject(error);
      }
    });
  }

  async function saveLatest(screenshot) {
    if (typeof screenshot !== "string" || !screenshot.startsWith("data:image/png;base64,")
      || screenshot.length <= "data:image/png;base64,".length) {
      throw new Error("저장할 PNG 캡처 이미지가 올바르지 않습니다.");
    }

    const record = { screenshot, createdAt: Date.now() };
    await withDatabase((database) => runStoreRequest(
      database,
      "readwrite",
      (store) => store.put(record, latestKey)
    ));
    return record;
  }

  async function getLatest() {
    const record = await withDatabase((database) => runStoreRequest(
      database,
      "readonly",
      (store) => store.get(latestKey)
    ));
    if (record === undefined) return null;
    if (typeof record.screenshot !== "string" || !Number.isFinite(record.createdAt)) {
      throw new Error("저장된 캡처 데이터 형식이 올바르지 않습니다.");
    }
    return record;
  }

  async function clearLatest() {
    await withDatabase((database) => runStoreRequest(
      database,
      "readwrite",
      (store) => store.delete(latestKey)
    ));
  }

  return Object.freeze({ clearLatest, getLatest, saveLatest });
})();
