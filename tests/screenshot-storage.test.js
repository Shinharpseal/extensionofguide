const assert = require("node:assert/strict");
const fs = require("node:fs");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(
  new URL("../extension/screenshot-storage.js", `file://${__filename}`),
  "utf8"
);

function createStorageContext() {
  const records = new Map();
  const objectStoreNames = new Set();
  const database = {
    objectStoreNames: {
      contains: (name) => objectStoreNames.has(name)
    },
    createObjectStore(name) {
      objectStoreNames.add(name);
    },
    transaction() {
      const transaction = {
        objectStore() {
          return {
            put(value, key) {
              const request = {};
              queueMicrotask(() => {
                records.set(key, value);
                request.result = key;
                request.onsuccess?.();
                transaction.oncomplete?.();
              });
              return request;
            },
            get(key) {
              const request = {};
              queueMicrotask(() => {
                request.result = records.get(key);
                request.onsuccess?.();
                transaction.oncomplete?.();
              });
              return request;
            },
            delete(key) {
              const request = {};
              queueMicrotask(() => {
                records.delete(key);
                request.result = undefined;
                request.onsuccess?.();
                transaction.oncomplete?.();
              });
              return request;
            }
          };
        },
        abort() {
          transaction.onabort?.();
        },
        close() {}
      };
      return transaction;
    },
    close() {}
  };
  const indexedDB = {
    open() {
      const request = { result: database };
      queueMicrotask(() => {
        request.onupgradeneeded?.();
        request.onsuccess?.();
      });
      return request;
    }
  };
  const context = { indexedDB, Date, Error, Promise };
  context.globalThis = context;
  vm.runInNewContext(source, context);
  return context.globalThis.AINavigatorScreenshotStorage;
}

test("persists one latest capture and can load or remove it", async () => {
  const storage = createStorageContext();
  const first = await storage.saveLatest("data:image/png;base64,first");
  assert.equal(first.screenshot, "data:image/png;base64,first");
  assert.equal((await storage.getLatest()).screenshot, first.screenshot);

  await storage.saveLatest("data:image/png;base64,second");
  assert.equal((await storage.getLatest()).screenshot, "data:image/png;base64,second");

  await storage.clearLatest();
  assert.equal(await storage.getLatest(), null);
});

test("rejects invalid screenshot data instead of saving it", async () => {
  const storage = createStorageContext();
  await assert.rejects(() => storage.saveLatest("not-a-png"), /PNG 캡처 이미지/);
});
