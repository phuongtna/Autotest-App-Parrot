#!/usr/bin/env node
/**
 * Fixture test cho scrollToTop() (automation/bai_tap/discovery/findAssignment.js) - fallback
 * chiều DOWN thêm 2026-12-25, bug THẬT: khi viewport đã ở đỉnh thật (card "Tiếp tục" ghim phía
 * trên anchor "2 tuần gần nhất"), scrollUntilVisible(direction=UP) không bao giờ thấy anchor vì
 * nó nằm DƯỚI, cuộn UP là no-op. Không gọi bridge/device thật - chỉ mock bridge.runSteps().
 *
 * Chạy: node automation/bai_tap/discovery/scrollToTop.fixtureTest.mjs
 */
import { scrollToTop } from "./findAssignment.js";

function mockBridge(directionResults) {
  const calls = [];
  return {
    calls,
    runSteps: async (steps) => {
      const direction = steps[0].scrollUntilVisible.direction;
      calls.push(direction);
      return directionResults[direction];
    },
  };
}

async function case_up_succeeds() {
  const bridge = mockBridge({ UP: { success: true } });
  const result = await scrollToTop(bridge);
  if (!result.atTop || bridge.calls.length !== 1) throw new Error("A FAIL: phải thành công ngay ở UP, không gọi DOWN");
  console.log("A PASS: UP thành công -> không cần fallback");
}

async function case_up_fails_down_succeeds() {
  const bridge = mockBridge({ UP: { success: false, error: "timeout UP" }, DOWN: { success: true } });
  const result = await scrollToTop(bridge);
  if (!result.atTop || bridge.calls.join(",") !== "UP,DOWN") throw new Error("B FAIL: phải fallback sang DOWN và thành công");
  console.log("B PASS: UP thất bại -> fallback DOWN thành công (case viewport đã ở đỉnh thật)");
}

async function case_both_fail() {
  const bridge = mockBridge({ UP: { success: false, error: "timeout UP" }, DOWN: { success: false, error: "timeout DOWN" } });
  const result = await scrollToTop(bridge);
  if (result.atTop || !/timeout DOWN/.test(result.reason)) throw new Error("C FAIL: phải báo atTop:false kèm lý do của lần thử cuối");
  console.log("C PASS: cả 2 chiều đều thất bại -> atTop:false, reason rõ ràng");
}

await case_up_succeeds();
await case_up_fails_down_succeeds();
await case_both_fail();
console.log("ALL PASS");
