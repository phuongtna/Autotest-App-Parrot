#!/usr/bin/env node
/**
 * Resume chung cho GBT làm-bài/làm-lại khi script chính bị kẹt/crash GIỮA CHỪNG một lượt làm bài
 * (CTA "Tiếp theo" không đăng ký tap, host/session restart, answer-tap không commit...) trong khi
 * session Maestro vẫn còn sống. Gộp lại logic đã bị copy-paste ra hàng chục file _scratch_resume_*
 * (so sánh automation/_scratch_resume_ngoc_4d_round5_room_db31a2a0.mjs và
 * flows/web/giao_bai_tap/e2e-giaobai-range34-lamlai-range67.mjs): tự phát hiện màn hình hiện tại
 * (Doing / Kết quả) rồi resume đúng từ đó, KHÔNG launch lại app, KHÔNG assign/giao room mới.
 *
 * Dùng khi: app đang đứng ở màn Doing (còn dở câu) hoặc màn Kết quả (chưa bấm CTA cuối) của ĐÚNG
 * room_id đã biết. Không xử lý việc định vị lại card/room khi chưa rõ đang ở màn nào (ambiguous
 * room, cần mở qua thông báo...) - các case đó vẫn cần script riêng.
 *
 * Usage:
 *   ROOM_ID=<uuid> MODE=target TARGET_SCORE=6 node automation/resume_gbt.mjs
 *   ROOM_ID=<uuid> MODE=range SCORE_MIN=8 SCORE_MAX=9 node automation/resume_gbt.mjs
 */
import { parseEnvFile } from "./src/config.js";
import { MaestroMcpBridge } from "./bridge/maestroMcpBridge.js";
import { HomeworkExamEngine } from "./bai_tap/navigation/homeworkExamEngine.js";
import { resolveHomeworkExamQuestionsForRoomId } from "./bai_tap/discovery/teacherMaterialsExamResolver.js";
import { findMatchingQuestion } from "./bai_tap/discovery/answerSetMatcher.js";
import {
  resolveScoringPlanForCandidate,
  buildWeightedWantCorrectPlan,
} from "../flows/web/giao_bai_tap/e2e-teacher-assign-full-scored-target5.mjs";

const ROOT_ENV = parseEnvFile(new URL("../.env", import.meta.url).pathname);
const APP_ID = process.env.APP_ID || ROOT_ENV.APP_ID;
const MAESTRO_DEVICE = process.env.MAESTRO_DEVICE || "";

const ROOM_ID = process.env.ROOM_ID || "";
const MODE = process.env.MODE || "target"; // "target" | "range"
const TARGET_SCORE = process.env.TARGET_SCORE ? Number(process.env.TARGET_SCORE) : null;
const SCORE_MIN = process.env.SCORE_MIN ? Number(process.env.SCORE_MIN) : null;
const SCORE_MAX = process.env.SCORE_MAX ? Number(process.env.SCORE_MAX) : null;

function log(...a) {
  console.log(...a);
}
function collectAllTexts(node, acc = []) {
  const t = node?.attributes?.text;
  if (typeof t === "string" && t.trim()) acc.push(t.trim());
  for (const c of node?.children ?? []) collectAllTexts(c, acc);
  return acc;
}

/** Resume-aware: dừng khi THẤY màn Kết quả, không đếm cứng questions.length (câu đã trả lời thật
 * trước khi kẹt sẽ không hiển thị lại). Copy từ automation/_scratch_resume_ngoc_4d_round5_room_db31a2a0.mjs. */
async function answerRemainingUntilResult(bridge, exam, questions, correctIndices) {
  const wantCorrectMap = buildWeightedWantCorrectPlan(questions, correctIndices);
  const answeredIds = new Set();
  let questionIndex = 1;
  for (;;) {
    const tree = await bridge.hierarchy();
    if (exam.isResultScreen(tree)) return { ok: true, finalTree: tree };
    const pool = questions.filter((q) => !answeredIds.has(q.id));
    if (pool.length === 0) return { ok: false, reason: "Hết pool nhưng chưa thấy màn Kết quả." };
    const matchResult = await findMatchingQuestion(bridge, pool, tree, questionIndex);
    if (matchResult.status !== "MATCHED") {
      const label = matchResult.status === "AMBIGUOUS" ? "AMBIGUOUS_MATCH" : "NO_MATCH";
      return { ok: false, reason: `${label} ở câu hiện tại (còn ${pool.length} câu trong pool).` };
    }
    const matched = matchResult.question;
    const wantCorrect = wantCorrectMap.get(matched.id);
    const outcome = await exam.answerCurrentQuestionOneShot(matched, {
      wantCorrect,
      resultLabel: "resume_gbt_result_screen",
      snapshot: matched._snapshot ?? null,
    });
    if (!outcome.supported) {
      return { ok: false, reason: `Handler không hỗ trợ câu "${matched.question}": ${outcome.reason}` };
    }
    answeredIds.add(matched.id);
    log(`    [resume] câu còn lại #${questionIndex}: nhắm ${wantCorrect ? "ĐÚNG" : "SAI"}, isTargetCorrect=${outcome.isTargetCorrect}`);
    questionIndex += 1;
    if (exam.isResultScreen(outcome.finalTree)) return { ok: true, finalTree: outcome.finalTree };
  }
}

async function main() {
  if (!ROOM_ID) throw new Error("Thiếu ROOM_ID.");
  if (MODE === "target" && !Number.isFinite(TARGET_SCORE)) throw new Error("MODE=target yêu cầu TARGET_SCORE.");
  if (MODE === "range" && (!Number.isFinite(SCORE_MIN) || !Number.isFinite(SCORE_MAX))) {
    throw new Error("MODE=range yêu cầu SCORE_MIN và SCORE_MAX.");
  }

  log(`[1] Resolve câu hỏi/đáp án CMS cho room_id=${ROOM_ID}...`);
  const resolved = await resolveHomeworkExamQuestionsForRoomId(ROOM_ID);
  if (resolved.status !== "RESOLVED") throw new Error(`resolve status=${resolved.status}: ${resolved.reason}`);
  const QUESTIONS = resolved.questions;
  log(`  [PASS] ${QUESTIONS.length} scored items.`);

  const plan =
    MODE === "target"
      ? resolveScoringPlanForCandidate(QUESTIONS, { mode: "target", targetScoreEnv: TARGET_SCORE })
      : resolveScoringPlanForCandidate(QUESTIONS, { mode: "range", rangeMin: SCORE_MIN, rangeMax: SCORE_MAX });
  if (!plan.achievable) throw new Error(`Scoring plan không khả thi: ${plan.reason}`);
  log(`  [PASS] targetScore=${plan.targetScore} (cần đúng ${plan.correctIndices.size}/${QUESTIONS.length}).`);

  const bridge = new MaestroMcpBridge({ appId: APP_ID, deviceId: MAESTRO_DEVICE });
  await bridge.start();
  const exam = new HomeworkExamEngine(bridge);
  try {
    log(`[2] Kiểm tra màn hình hiện tại (KHÔNG launch/điều hướng lại)...`);
    const tree = await bridge.hierarchy();
    let finalTree;
    if (exam.isResultScreen(tree)) {
      log(`  App đã ở màn Kết quả - bỏ qua bước trả lời, đi thẳng bước bấm CTA.`);
      finalTree = tree;
    } else {
      const onDoing = await bridge.wait({ id: "exercise_close_button" }, { timeout: 2000 });
      if (!onDoing.success) {
        throw new Error("App không ở màn Doing lẫn màn Kết quả - cần script locate/relocate riêng, resume_gbt.mjs không xử lý case này.");
      }
      log(`  App đang ở màn Doing - trả lời tiếp các câu còn lại, nhắm điểm ${plan.targetScore}...`);
      const answered = await answerRemainingUntilResult(bridge, exam, QUESTIONS, plan.correctIndices);
      if (!answered.ok) throw new Error(`answerRemainingUntilResult FAIL: ${answered.reason}`);
      finalTree = answered.finalTree;
    }

    const result = exam.readResult(finalTree);
    const actualScore = result.score === null ? null : Number(result.score);
    const matched =
      MODE === "target"
        ? actualScore !== null && Math.abs(actualScore - plan.targetScore) < 1e-6
        : actualScore !== null && actualScore >= SCORE_MIN && actualScore <= SCORE_MAX;
    log(`  TARGET=${plan.targetScore} ĐIỂM THẬT=${result.score} CHÍNH XÁC=${result.correct} KHỚP=${matched}`);
    if (!matched) throw new Error(`actualScore=${actualScore} không khớp target.`);

    log(`[3] Đọc CTA thật rồi bấm THẬT...`);
    const ctaTexts = collectAllTexts(finalTree);
    const hasTiepTheo = ctaTexts.some((t) => /Tiếp theo/.test(t));
    const hasHoanThanh = ctaTexts.some((t) => /Hoàn thành/.test(t));
    if (!hasTiepTheo && !hasHoanThanh) throw new Error(`Không thấy CTA nào. Texts: ${JSON.stringify(ctaTexts)}`);
    const ctaToTap = hasTiepTheo ? "Tiếp theo" : "Hoàn thành";
    const tapFinalCta = await bridge.runSteps([{ tapOn: { text: `.*(${ctaToTap}).*` } }]);
    if (!tapFinalCta.success) throw new Error(`Tap "${ctaToTap}" thất bại: ${tapFinalCta.error}`);
    const landExpectation = ctaToTap === "Tiếp theo" ? { id: "exercise_close_button" } : { id: "homework_screen" };
    const landResult = await bridge.wait(landExpectation, { timeout: 30000 });
    if (!landResult.success) throw new Error(`Bấm "${ctaToTap}" nhưng không điều hướng đúng: ${landResult.error}`);
    log(`  [PASS] Đã bấm THẬT "${ctaToTap}" - điều hướng đúng.`);
    log(`\n[RECOVERY RESULT] PASS - actualScore=${result.score}, cta=${ctaToTap}`);
  } finally {
    await bridge.stop();
    log("[MCP] Đã dừng tiến trình `maestro mcp`.");
  }
}

main().catch((err) => {
  console.error("\n[recovery] Dừng lại vì lỗi:", err.message);
  process.exit(1);
});
