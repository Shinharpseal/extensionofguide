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
    }]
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

test("builds a plan prompt with the user's goal", () => {
  const prompt = workflow.buildPlanPrompt("알림 설정 변경");

  assert.match(prompt, /알림 설정 변경/);
  assert.match(prompt, /completion_condition/);
});
