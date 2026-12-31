globalThis.AINavigatorWorkflow = (() => {
  const maxSteps = 30;
  const maxFieldLength = 500;

  function parsePlanResponse(response) {
    if (typeof response !== "string" || !response.trim()) {
      throw new Error("AI 응답을 붙여 넣으세요.");
    }

    const source = response.trim().replace(/^```(?:json)?\s*|\s*```$/gi, "");
    let value;

    try {
      value = JSON.parse(source);
    } catch (error) {
      throw new Error(`AI 응답을 JSON으로 읽을 수 없습니다: ${error.message}`);
    }

    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new Error("계획은 JSON 객체여야 합니다.");
    }
    const task = requiredText(value.task, "task");
    if (!Array.isArray(value.steps) || value.steps.length === 0 || value.steps.length > maxSteps) {
      throw new Error(`steps에는 1개 이상 ${maxSteps}개 이하의 단계가 필요합니다.`);
    }

    const steps = value.steps.map((step, index) => {
      if (!step || typeof step !== "object" || Array.isArray(step)) {
        throw new Error(`${index + 1}단계 형식이 올바르지 않습니다.`);
      }
      if (step.step !== index + 1) {
        throw new Error(`단계 번호는 1부터 순서대로 입력해야 합니다 (${index + 1}단계).`);
      }

      return {
        step: step.step,
        goal: requiredText(step.goal, `${index + 1}단계 goal`),
        expected_element: requiredText(step.expected_element, `${index + 1}단계 expected_element`),
        completion_condition: requiredText(step.completion_condition, `${index + 1}단계 completion_condition`)
      };
    });

    return { task, steps };
  }

  function requiredText(value, label) {
    if (typeof value !== "string" || !value.trim()) {
      throw new Error(`${label} 값이 필요합니다.`);
    }
    const text = value.trim();
    if (text.length > maxFieldLength) {
      throw new Error(`${label} 값은 ${maxFieldLength}자 이하여야 합니다.`);
    }
    return text;
  }

  function buildPlanPrompt(goal) {
    return [
      "사용자의 목표를 달성하기 위한 웹 작업 계획을 작성하세요.",
      "사이트의 보안 제한이나 로그인 절차를 우회하라고 안내하지 말고, 사용자가 직접 확인하고 수행할 수 있는 단계만 제안하세요.",
      "JSON 객체만 반환하고 Markdown 코드 펜스를 쓰지 마세요. 단계는 순서대로 1부터 번호를 매기고 30단계를 넘지 마세요.",
      "각 단계의 expected_element는 다음에 사용자가 화면에서 찾을 요소이며, completion_condition은 그 단계가 끝났다고 판단할 조건입니다.",
      '형식: {"task":"작업 제목","steps":[{"step":1,"goal":"수행 목표","expected_element":"예상 화면 요소","completion_condition":"완료 조건"}]}',
      "",
      `사용자 목표: ${goal.trim()}`
    ].join("\n");
  }

  return Object.freeze({ buildPlanPrompt, parsePlanResponse });
})();
