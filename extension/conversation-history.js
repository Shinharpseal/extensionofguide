globalThis.AINavigatorHistory = (() => {
  const maxConversations = 20;
  const maxResponseLength = 50000;

  function normalize(records) {
    if (!Array.isArray(records)) return [];
    return records
      .map(normalizeRecord)
      .filter(Boolean)
      .slice(0, maxConversations);
  }

  function prepend(records, record) {
    const normalizedRecord = normalizeRecord(record);
    if (!normalizedRecord) {
      throw new Error("대화 기록 형식이 올바르지 않습니다.");
    }
    return [normalizedRecord, ...normalize(records)].slice(0, maxConversations);
  }

  function normalizeRecord(record) {
    if (!record || typeof record !== "object" || Array.isArray(record)) return null;
    const { createdAt, provider, goal, prompt, response } = record;
    if (!Number.isFinite(createdAt)
      || !["gemini", "chatgpt"].includes(provider)
      || typeof goal !== "string" || !goal.trim() || goal.length > 400
      || typeof prompt !== "string" || !prompt.trim() || prompt.length > 10000
      || typeof response !== "string" || !response.trim() || response.length > maxResponseLength) {
      return null;
    }
    return { createdAt, provider, goal, prompt, response };
  }

  return Object.freeze({ maxConversations, normalize, prepend });
})();
