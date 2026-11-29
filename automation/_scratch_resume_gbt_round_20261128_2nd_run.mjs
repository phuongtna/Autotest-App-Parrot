#!/usr/bin/env node
/**
 * Recovery-in-place (2026-11-28, vòng GBT thứ 3 trong ngày): main script báo FAIL "Không thấy màn
 * Kết quả sau khi trả lời hết câu (lần làm đầu)" nhưng hierarchy đọc thật ngay sau đó xác nhận lần
 * làm đầu ĐÃ THẬT commit (device tự auto-chain về thẳng màn "Bài tập", card hiển thị điểm "2" khớp
 * đúng target=2, CTA "Làm lại") - false-negative detection đã biết
 * ([[project_result_screen_detect_fail_autochains_but_actually_passes]]), KHÔNG phải lần làm thật
 * thất bại. KHÔNG re-run script chính (sẽ giao thêm 1 room thật thứ 2,
 * [[feedback_recover_inplace_not_retry_after_partial_write]]) - chỉ tiếp tục "Làm lại" từ màn hình
 * hiện tại, tái dùng NGUYÊN VĂN answerAllQuestions() từ script chính.
 *
 * room_id=1883bfa6-067f-4558-b52f-a3248db2ffe0, item="G5-U 1-Lesson 2: Read and tick True or
 * False", due 05/12/2026, firstActualScore=2 (target=2, khớp), class="QA-Auto-1128-0729", profile
 * "Nguyễn Minh Trang".
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnvFile } from "./src/config.js";
import { MaestroMcpBridge } from "./bridge/maestroMcpBridge.js";
import { HomeworkExamEngine } from "./bai_tap/navigation/homeworkExamEngine.js";
import { resolveHomeworkExamQuestionsForRoomId } from "./bai_tap/discovery/teacherMaterialsExamResolver.js";
import { collectTextNodesWithBoundsInsideScrollableList, parseHomeworkCardsWithDetail, centerPoint } from "./bai_tap/discovery/homeworkUiList.js";
import { resolveScoringPlanForCandidate } from "../flows/web/giao_bai_tap/e2e-teacher-assign-full-scored-target5.mjs";
import { answerAllQuestions } from "../flows/web/giao_bai_tap/e2e-giaobai-range34-lamlai-range67.mjs";

const SELF_DIR = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = join(SELF_DIR, "..");
const ROOT_ENV = parseEnvFile(join(PROJECT_ROOT, ".env"));
const APP_ID = process.env.APP_ID || ROOT_ENV.APP_ID;

const ROOM_ID = "1883bfa6-067f-4558-b52f-a3248db2ffe0";
const ITEM_NAME = "G5-U 1-Lesson 2: Read and tick True or False";
const REDO_SCORE_MIN = 6.1;
const REDO_SCORE_MAX = 9.9;
const OUTPUT_FILE = join(PROJECT_ROOT, "automation", "output", "scratch_resume_gbt_round_20261128_2nd_run_report.json");

function log(...a) { console.log(...a); }
function collectAllTexts(node, acc = []) {
  const t = node?.attributes?.text;
  if (typeof t === "string" && t.trim()) acc.push(t.trim());
  for (const c of node?.children ?? []) collectAllTexts(c, acc);
  return acc;
}

async function main() {
  const resolved = await resolveHomeworkExamQuestionsForRoomId(ROOM_ID);
  if (resolved.status !== "RESOLVED") throw new Error(`resolve FAIL: ${resolved.status}/${resolved.reason}`);
  const QUESTIONS = resolved.questions;
  log(`[PASS] ${QUESTIONS.length} scored items resolved cho room ${ROOM_ID}.`);

  const redoPlan = resolveScoringPlanForCandidate(QUESTIONS, { mode: "range", rangeMin: REDO_SCORE_MIN, rangeMax: REDO_SCORE_MAX });
  if (!redoPlan.achievable) throw new Error(`Không random được target score trong [${REDO_SCORE_MIN},${REDO_SCORE_MAX}]: ${redoPlan.reason}`);
  log(`[PASS] targetScore Làm lại=${redoPlan.targetScore} (cần đúng ${redoPlan.correctIndices.size}/${QUESTIONS.length} item).`);

  const bridge = new MaestroMcpBridge({ appId: APP_ID, deviceId: "" });
  await bridge.start();
  const exam = new HomeworkExamEngine(bridge);
  let result = { status: "ERROR" };
  try {
    log(`[1] Xác nhận card "${ITEM_NAME}" (cta="Làm lại") đang hiển thị ngay trên màn "Bài tập"...`);
    const tree = await bridge.hierarchy();
    const nodes = collectTextNodesWithBoundsInsideScrollableList(tree, []);
    const parsed = parseHomeworkCardsWithDetail(nodes, { sectionSeen: false });
    const card = parsed.cards.find((c) => c.title === ITEM_NAME && c.cta === "Làm lại");
    if (!card) throw new Error(`Không thấy card "${ITEM_NAME}" cta="Làm lại" trên màn hiện tại. Cards thấy được: ${JSON.stringify(parsed.cards)}`);
    log(`  [PASS] Thấy card, điểm hiện tại=${card.score ?? "-"}.`);

    const ctaPoint = centerPoint(card.ctaBounds);
    const tapRedo = await bridge.runSteps([
      { tapOn: { point: `${ctaPoint.x},${ctaPoint.y}` } },
      { waitForAnimationToEnd: { timeout: 3000 } },
      { runFlow: { when: { visible: "AI hỗ trợ học tập" }, commands: [{ tapOn: "Tiếp tục" }] } },
      { extendedWaitUntil: { visible: { id: "exercise_close_button" }, timeout: 15000 } },
    ]);
    const redoAttemptStartedAt = Date.now();
    if (!tapRedo.success) throw new Error(`Tap "Làm lại" thất bại: ${tapRedo.error}`);
    log(`  [PASS] Đã tap "Làm lại" - vào màn Doing (lần 2).`);

    log(`[2] Trả lời lại ${QUESTIONS.length} câu, nhắm điểm ${redoPlan.targetScore} (range [${REDO_SCORE_MIN},${REDO_SCORE_MAX}])...`);
    const redoAnswer = await answerAllQuestions(bridge, exam, QUESTIONS, redoPlan.correctIndices);
    if (!redoAnswer.ok) throw new Error(`answerAllQuestions FAIL: ${redoAnswer.reason}`);
    const redoFinalTree = redoAnswer.lastOutcome?.finalTree ?? null;
    let redoResult, redoActualScore;
    if (!exam.isResultScreen(redoFinalTree)) {
      log(`  [WARN] isResultScreen() không nhận ra màn Kết quả (false-negative đã biết) - kiểm tra hierarchy hiện tại...`);
      const liveTree = await bridge.hierarchy();
      const liveTexts = collectAllTexts(liveTree);
      log(`  texts hiện tại: ${JSON.stringify(liveTexts.slice(0, 30))}`);
      throw new Error(`Không xác nhận được màn Kết quả sau khi trả lời hết câu (Làm lại) - cần kiểm tra thủ công. Texts: ${JSON.stringify(liveTexts)}`);
    }
    redoResult = exam.readResult(redoFinalTree);
    redoActualScore = redoResult.score === null ? null : Number(redoResult.score);
    const redoAttemptEndedAt = Date.now();
    const redoMatched = redoActualScore !== null && Math.abs(redoActualScore - redoPlan.targetScore) < 1e-6;
    log(`  TARGET=${redoPlan.targetScore} ĐIỂM THẬT=${redoResult.score} CHÍNH XÁC=${redoResult.correct} THỜI GIAN=${((redoAttemptEndedAt - redoAttemptStartedAt) / 1000).toFixed(2)}s`);
    if (!redoMatched) throw new Error(`Điểm thật ${redoActualScore} KHÁC target ${redoPlan.targetScore}.`);

    log(`[3] Đọc CTA thật đang hiển thị trên màn Kết quả rồi bấm THẬT...`);
    const ctaTexts = collectAllTexts(redoFinalTree);
    const hasTiepTheo = ctaTexts.some((t) => /Tiếp theo/.test(t));
    const hasHoanThanh = ctaTexts.some((t) => /Hoàn thành/.test(t));
    if (!hasTiepTheo && !hasHoanThanh) throw new Error(`Không thấy CTA "Tiếp theo" lẫn "Hoàn thành". Texts: ${JSON.stringify(ctaTexts)}`);
    const ctaToTap = hasTiepTheo ? "Tiếp theo" : "Hoàn thành";
    const tapFinalCta = await bridge.runSteps([{ tapOn: { text: `.*(${ctaToTap}).*` } }]);
    if (!tapFinalCta.success) throw new Error(`Tap "${ctaToTap}" thất bại: ${tapFinalCta.error}`);
    const landExpectation = ctaToTap === "Tiếp theo" ? { id: "exercise_close_button" } : { id: "homework_screen" };
    const landResult = await bridge.wait(landExpectation, { timeout: 30000 });
    if (!landResult.success) throw new Error(`Bấm "${ctaToTap}" nhưng không điều hướng đúng: ${landResult.error}`);
    log(`  [PASS] Đã bấm THẬT "${ctaToTap}" - điều hướng đúng.`);

    result = {
      status: "PASS",
      roomId: ROOM_ID,
      itemName: ITEM_NAME,
      firstAttempt: { targetScore: 2, actualScore: 2 },
      redoAttempt: { targetScoreRange: `[${REDO_SCORE_MIN}, ${REDO_SCORE_MAX}]`, targetScore: redoPlan.targetScore, actualScore: redoActualScore, matched: redoMatched, perQuestion: redoAnswer.perQuestion },
      finalCta: { cta: ctaToTap, landed: landResult.success },
    };
  } catch (err) {
    result = { status: "FAIL", error: err.message };
  } finally {
    await bridge.stop();
  }
  mkdirSync(dirname(OUTPUT_FILE), { recursive: true });
  writeFileSync(OUTPUT_FILE, JSON.stringify(result, null, 2), "utf8");
  console.log(JSON.stringify(result, null, 2));
  process.exit(result.status === "PASS" ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(2);
});
