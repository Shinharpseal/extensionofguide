const assert = require("node:assert/strict");
const fs = require("node:fs");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(new URL("../extension/workflow.js", `file://${__filename}`), "utf8");
const context = { globalThis: {}, URL };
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
      url: "https://example.com/settings?session=ignored#save",
      target_id: "nav-session-1"
    }]
  });
  const plan = workflow.parsePlanResponse(response, 3, ["nav-session-1"]);

  assert.equal(plan.steps[0].targetId, "nav-session-1");
  assert.equal(plan.steps[0].url, "https://example.com/settings");
  assert.equal("target" in plan.steps[0], false);
  assert.throws(
    () => workflow.parsePlanResponse(response, 3, ["nav-session-2"]),
    /현재 페이지 요소 목록에 없습니다/
  );
});

test("accepts URL-only steps and rejects unsafe AI-provided URLs", () => {
  const plan = workflow.parsePlanResponse(JSON.stringify({
    task: "EBSi 문제집 찾기",
    steps: [{
      step: 1,
      goal: "EBSi를 엽니다",
      expected_element: "EBSi 시작 주소",
      completion_condition: "EBSi 사이트가 열림",
      url: "https://www.ebsi.co.kr/"
    }]
  }));
  assert.equal(plan.steps[0].url, "https://www.ebsi.co.kr/");
  assert.equal("target" in plan.steps[0], false);

  const unsafePlan = JSON.stringify({
    task: "위험 링크",
    steps: [{
      step: 1,
      goal: "열기",
      expected_element: "링크",
      completion_condition: "열림",
      url: "javascript:alert(1)"
    }]
  });
  assert.throws(() => workflow.parsePlanResponse(unsafePlan), /HTTP 또는 HTTPS URL/);
});

test("builds a DOM-based plan prompt with the user's goal and current elements", () => {
  const pageSnapshot = {
    pageUrl: "https://example.com",
    viewport: { width: 1280, height: 800, scrollX: 0, scrollY: 0 },
    elements: [{ id: "nav-session-1", role: "link", text: "교재", href: "https://example.com/books" }]
  };
  const prompt = workflow.buildPlanPrompt("알림 설정 변경", pageSnapshot);

  assert.match(prompt, /알림 설정 변경/);
  assert.match(prompt, /target_id/);
  assert.match(prompt, /nav-session-1/);
  assert.doesNotMatch(prompt, /스크린샷/);
  assert.match(prompt, /completion_condition/);
  assert.match(prompt, /최대 3단계/);
  assert.match(prompt, /화면 표시 문구를 구체적으로 적고/);
  assert.match(prompt, /https:\/\/example\.com\/books/);
});

test("builds a goal-only prompt for the overall flow without collecting page elements", () => {
  const prompt = workflow.buildOverviewPrompt("새 계정을 만들고 알림을 설정하기");

  assert.match(prompt, /새 계정을 만들고 알림을 설정하기/);
  assert.match(prompt, /전체적인 흐름/);
  assert.match(prompt, /DOM/);
  assert.match(prompt, /최대 12단계/);
  assert.match(prompt, /공식 시작 주소를 url로 적고/);
  assert.doesNotMatch(prompt, /현재 페이지 DOM 스냅샷/);
});

test("parses and validates the overall flow guide", () => {
  const plan = workflow.parseOverviewResponse(JSON.stringify({
    task: "계정 설정",
    status_message: "계정 생성부터 알림 설정까지의 흐름입니다.",
    steps: [{
      step: 1,
      goal: "계정 정보를 입력하고 계정을 생성합니다.",
      expected_element: "계정 생성 화면",
      completion_condition: "계정 생성 완료 표시",
      url: "https://example.com/signup?campaign=ignored"
    }]
  }));

  assert.equal(plan.task, "계정 설정");
  assert.equal(plan.steps.length, 1);
  assert.equal(plan.steps[0].completion_condition, "계정 생성 완료 표시");
  assert.equal(plan.steps[0].url, "https://example.com/signup");
  assert.throws(
    () => workflow.parseOverviewResponse('{"task":"작업","steps":[{"step":2}]}'),
    /단계 번호는 1부터 순서대로/
  );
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
