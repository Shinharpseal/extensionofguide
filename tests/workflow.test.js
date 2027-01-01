const assert = require("node:assert/strict");
const fs = require("node:fs");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(new URL("../extension/workflow.js", `file://${__filename}`), "utf8");
const context = { globalThis: {} };
vm.runInNewContext(source, context);
const workflow = context.globalThis.AINavigatorWorkflow;

test("parses a valid plan returned in a JSON code fence", () => {
  const plan = workflow.parsePlanResponse(`\`\`\`json
{"task":"알림 설정 변경","steps":[{"step":1,"goal":"설정 열기","expected_element":"설정 메뉴","completion_condition":"설정 화면 표시","target":{"left":0.1,"top":0.2,"width":0.3,"height":0.1}}]}
\`\`\``);

  assert.deepEqual(JSON.parse(JSON.stringify(plan)), {
    task: "알림 설정 변경",
    steps: [{
      step: 1,
      goal: "설정 열기",
      expected_element: "설정 메뉴",
      completion_condition: "설정 화면 표시",
      target: { left: 0.1, top: 0.2, width: 0.3, height: 0.1 }
    }],
    completed: false,
    status_message: ""
  });
});

test("rejects malformed JSON and missing plan fields", () => {
  assert.throws(() => workflow.parsePlanResponse("{"), /JSON으로 읽을 수 없습니다/);
  assert.throws(() => workflow.parsePlanResponse('{"task":"작업","steps":[]}'), /steps에는/);
  assert.throws(() => workflow.parsePlanResponse('{"task":"작업","steps":[{"step":1,"goal":"설정"}]}'), /expected_element/);
});

test("rejects non-sequential step numbers", () => {
  const response = '{"task":"작업","steps":[{"step":2,"goal":"설정 열기","expected_element":"메뉴","completion_condition":"화면 표시"}]}';

  assert.throws(() => workflow.parsePlanResponse(response), /단계 번호는 1부터 순서대로/);
});

test("accepts plans with more than the former three-step sample", () => {
  const steps = Array.from({ length: 35 }, (_, index) => ({
    step: index + 1,
    goal: `작업 ${index + 1}`,
    expected_element: "화면 요소",
    completion_condition: "완료 표시",
    target: { left: 0.1, top: 0.2, width: 0.3, height: 0.1 }
  }));
  const plan = workflow.parsePlanResponse(JSON.stringify({ task: "긴 작업", steps }));

  assert.equal(plan.steps.length, 35);
});

test("limits individual AI batches to three steps without limiting accumulated plans", () => {
  const steps = Array.from({ length: 4 }, (_, index) => ({
    step: index + 1,
    goal: `작업 ${index + 1}`,
    expected_element: "화면 요소",
    completion_condition: "완료 표시",
    target: { left: 0.1, top: 0.2, width: 0.3, height: 0.1 }
  }));
  const response = JSON.stringify({ task: "작업", steps });

  assert.throws(() => workflow.parsePlanResponse(response, 3), /3개까지/);
  assert.equal(workflow.parsePlanResponse(response).steps.length, 4);
});

test("rejects targets that extend outside the captured viewport", () => {
  const response = JSON.stringify({
    task: "작업",
    steps: [{
      step: 1,
      goal: "설정 열기",
      expected_element: "메뉴",
      completion_condition: "화면 표시",
      target: { left: 0.9, top: 0.2, width: 0.3, height: 0.1 }
    }]
  });

  assert.throws(() => workflow.parsePlanResponse(response), /target은 화면 안의 0~1 사이 좌표/);
});

test("rejects values that exceed the field limit instead of truncating them", () => {
  const task = "가".repeat(501);
  const response = JSON.stringify({
    task,
    steps: [{
      step: 1,
      goal: "설정 열기",
      expected_element: "메뉴",
      completion_condition: "화면 표시"
    }]
  });

  assert.throws(() => workflow.parsePlanResponse(response), /task 값은 500자 이하여야/);
});

test("accepts completion without future steps", () => {
  const plan = workflow.parsePlanResponse(
    '{"task":"설정 완료","completed":true,"status_message":"완료 확인","steps":[]}'
  );

  assert.equal(plan.completed, true);
  assert.deepEqual(JSON.parse(JSON.stringify(plan.steps)), []);
});

test("parses plans that target an inspected DOM element ID", () => {
  const response = JSON.stringify({
    task: "설정 저장",
    steps: [{
      step: 1,
      goal: "설정을 저장합니다",
      expected_element: "저장 버튼",
      completion_condition: "저장 완료 표시",
      target_id: "nav-session-1"
    }]
  });
  const plan = workflow.parsePlanResponse(response, 3, ["nav-session-1"], true);

  assert.equal(plan.steps[0].targetId, "nav-session-1");
  assert.equal("target" in plan.steps[0], false);
  assert.throws(
    () => workflow.parsePlanResponse(response, 3, ["nav-session-2"], true),
    /현재 페이지 요소 목록에 없습니다/
  );
});

test("requires a DOM element ID and rejects AI-provided target coordinates", () => {
  const response = JSON.stringify({
    task: "설정 저장",
    steps: [{
      step: 1,
      goal: "설정을 저장합니다",
      expected_element: "저장 버튼",
      completion_condition: "저장 완료 표시",
      target: { left: 0.1, top: 0.2, width: 0.3, height: 0.1 }
    }]
  });

  assert.throws(
    () => workflow.parsePlanResponse(response, 3, ["nav-session-1"], true),
    /target_id가 필요합니다. 좌표로 대체할 수 없습니다/
  );

  const responseWithIdAndCoordinates = JSON.stringify({
    task: "설정 저장",
    steps: [{
      step: 1,
      goal: "설정을 저장합니다",
      expected_element: "저장 버튼",
      completion_condition: "저장 완료 표시",
      target_id: "nav-session-1",
      target: { left: 0.1, top: 0.2, width: 0.3, height: 0.1 }
    }]
  });
  assert.throws(
    () => workflow.parsePlanResponse(responseWithIdAndCoordinates, 3, ["nav-session-1"], true),
    /허용되지 않은 좌표 또는 필드/
  );
});

test("builds a DOM-based plan prompt with the user's goal and current elements", () => {
  const pageSnapshot = {
    viewport: { width: 1280, height: 800, scrollX: 0, scrollY: 0 },
    elements: [{ id: "nav-session-1", role: "button", text: "저장" }]
  };
  const prompt = workflow.buildPlanPrompt("알림 설정 변경", pageSnapshot);

  assert.match(prompt, /알림 설정 변경/);
  assert.match(prompt, /target_id/);
  assert.match(prompt, /nav-session-1/);
  assert.doesNotMatch(prompt, /스크린샷/);
  assert.match(prompt, /completion_condition/);
  assert.match(prompt, /최대 3단계/);
});

test("builds a progress prompt from the current plan and user question", () => {
  const pageSnapshot = {
    viewport: { width: 1280, height: 800, scrollX: 0, scrollY: 0 },
    elements: [{ id: "nav-session-2", role: "button", text: "완료" }]
  };
  const prompt = workflow.buildProgressPrompt(
    "알림 끄기",
    [{ step: 1, goal: "설정 열기" }],
    0,
    "설정 메뉴가 안 보여요",
    pageSnapshot
  );

  assert.match(prompt, /알림 끄기/);
  assert.match(prompt, /설정 메뉴가 안 보여요/);
  assert.match(prompt, /최대 3단계/);
  assert.match(prompt, /nav-session-2/);
});

test("maps page-relative targets into the visible viewport", () => {
  const target = { left: 0.2, top: 0.5, width: 0.3, height: 0.02 };
  const scrollTop = workflow.pageTargetScrollTop(target, 3000, 600);
  const visibleTarget = workflow.projectPageTargetToViewport(target, 3000, 600, scrollTop);

  assert.equal(scrollTop, 1230);
  assert.equal(visibleTarget.top, 0.45);
  assert.equal(visibleTarget.height, 0.1);
});

test("keeps finished steps and appends the next batch with continuous numbering", () => {
  const previousSteps = Array.from({ length: 3 }, (_, index) => ({ step: index + 1, goal: `기존 ${index + 1}` }));
  const responsePlan = {
    completed: false,
    steps: [{ step: 1, goal: "새 1" }, { step: 2, goal: "새 2" }]
  };
  const merged = workflow.mergeProgressSteps(previousSteps, 2, responsePlan);

  assert.equal(merged.retainedStepCount, 2);
  assert.deepEqual(JSON.parse(JSON.stringify(merged.steps)), [
    { step: 1, goal: "기존 1" },
    { step: 2, goal: "기존 2" },
    { step: 3, goal: "새 1" },
    { step: 4, goal: "새 2" }
  ]);
});
