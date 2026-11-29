#!/usr/bin/env node
/**
 * Recovery-in-place v2 (2026-11-14, GBT round 6): v1 (`_scratch_resume_round6_room_dc54498f.mjs`)
 * điều hướng về "Bài tập" OK rồi gọi `locateCompletedCandidateOrOpenFromNotification()` - hàm này
 * tự nhảy sang tab "Thông báo" để thử fallback, FAIL nốt, và KHÔNG điều hướng lại về "Bài tập" khi
 * fail - để lại device kẹt ở "Thông báo" (xác nhận qua uiautomator dump: toàn text thông báo cũ,
 * không phải list bài tập) nên `persistentSwipeLocate()` sau đó luôn thấy 0 card (seenLog toàn []).
 *
 * Bản này: điều hướng lại về "Bài tập", BỎ QUA HẲN locateCompletedCandidateOrOpenFromNotification()
 * (đã chứng minh fail 2 lần liên tiếp với đúng room này), chỉ dùng persistentSwipeLocate() thuần
 * (đã proven work ở round 2, COPY nguyên văn) để tìm card "Làm lại".
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

import { parseEnvFile } from "./src/config.js";
import { MaestroMcpBridge } from "./bridge/maestroMcpBridge.js";
import { HomeworkExamEngine } from "./bai_tap/navigation/homeworkExamEngine.js";
import { resolveHomeworkExamQuestionsForRoomId } from "./bai_tap/discovery/teacherMaterialsExamResolver.js";
import {
  collectTextNodesWithBoundsInsideScrollableList,
  parseHomeworkCardsWithDetail,
  centerPoint,
} from "./bai_tap/discovery/homeworkUiList.js";
import {
  resolveScoringPlanForCandidate,
  buildWeightedWantCorrectPlan,
} from "../flows/web/giao_bai_tap/e2e-teacher-assign-full-scored-target5.mjs";
import { findMatchingQuestion } from "./bai_tap/discovery/answerSetMatcher.js";

const SELF_DIR = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = join(SELF_DIR, "..");
const OUTPUT_FILE = join(PROJECT_ROOT, "automation", "output", "resume_round6b_room_dc54498f_report.json");
const ROOT_ENV = parseEnvFile(join(PROJECT_ROOT, ".env"));

const APP_ID = process.env.APP_ID || ROOT_ENV.APP_ID;
const MAESTRO_DEVICE = process.env.MAESTRO_DEVICE || "";
const TARGET_ROOM_ID = "dc54498f-0df1-4405-9052-e05ac9c4bcc8";
const TARGET_TITLE = "You hear these sentences. Choose the correct meaning or feature (A, B, C or D).";
const FIRST_ACTUAL_SCORE = 3;
const REDO_SCORE_MIN = 6.1;
const REDO_SCORE_MAX = 9.9;

function log(...args) {
  console.log(...args);
}
function fmtSec(ms) {
  return ms == null ? "-" : `${(ms / 1000).toFixed(2)}s`;
}
async function timed(fn) {
  const startedAt = Date.now();
  const result = await fn();
  const endedAt = Date.now();
  return { result, startedAt, endedAt, durationMs: endedAt - startedAt };
}
function collectAllTexts(node, acc = []) {
  const t = node?.attributes?.text;
  if (typeof t === "string" && t.trim()) acc.push(t.trim());
  for (const c of node?.children ?? []) collectAllTexts(c, acc);
  return acc;
}
function rawAdbSwipe(x1, y1, x2, y2, durationMs = 250) {
  execFileSync("adb", ["shell", "input", "swipe", String(x1), String(y1), String(x2), String(y2), String(durationMs)]);
}
function rawAdbSwipeDown() {
  rawAdbSwipe(460, 1700, 460, 700, 250);
}
function rawAdbSwipeUp() {
  rawAdbSwipe(460, 700, 460, 1900, 200);
}
async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function persistentSwipeLocate(bridge, { title, dueDateFragment, maxSwipes, ctaFilter = /Làm bài|Tiếp tục/, alreadyAtTop = false }) {
  if (!alreadyAtTop) {
    for (let i = 0; i < 24; i++) {
      rawAdbSwipeUp();
      await sleep(250);
    }
  }
  let sectionSeen = false;
  const seenLog = [];
  for (let i = 0; i <= maxSwipes; i++) {
    const tree = await bridge.hierarchy();
    const nodes = collectTextNodesWithBoundsInsideScrollableList(tree, []);
    const parsed = parseHomeworkCardsWithDetail(nodes, { sectionSeen });
    sectionSeen = parsed.sectionSeen;
    seenLog.push(parsed.cards.map((c) => `${c.title}|${c.dueDate ?? c.score ?? "-"}|${c.cta}`));
    const match = parsed.cards.find(
      (c) => c.title === title && (!dueDateFragment || (c.dueDate && c.dueDate.includes(dueDateFragment))) && c.cta && ctaFilter.test(c.cta),
    );
    if (match) return { ok: true, card: match, swipesUsed: i, seenLog };
    if (i === maxSwipes) break;
    rawAdbSwipeDown();
    await sleep(350);
  }
  return { ok: false, swipesUsed: maxSwipes, seenLog };
}

async function answerAllQuestions(bridge, exam, questions, correctIndices) {
  const wantCorrectMap = buildWeightedWantCorrectPlan(questions, correctIndices);
  const answeredIds = new Set();
  const answerLog = [];
  const perQuestion = [];
  let carryTree = null;
  let lastOutcome = null;
  while (answeredIds.size < questions.length) {
    const questionIndex = answeredIds.size + 1;
    const pool = questions.filter((q) => !answeredIds.has(q.id));
    const matchT = await timed(() => findMatchingQuestion(bridge, pool, carryTree, questionIndex));
    const matchResult = matchT.result;
    if (matchResult.status !== "MATCHED") {
      const outcomeLabel = matchResult.status === "AMBIGUOUS" ? "AMBIGUOUS_MATCH" : "NO_MATCH";
      return {
        ok: false,
        reason:
          matchResult.status === "AMBIGUOUS"
            ? `AMBIGUOUS_MATCH ở câu ${questionIndex}: ${matchResult.diagnostic.contentEvidence?.candidates?.length ?? "?"} candidate CMS cùng khớp đủ answer-set.`
            : `NO_MATCH ở câu ${questionIndex} (còn ${pool.length} câu).`,
        outcomeLabel,
        answerLog,
        perQuestion,
      };
    }
    const matched = matchResult.question;
    const isLast = answeredIds.size === questions.length - 1;
    const wantCorrect = wantCorrectMap.get(matched.id);
    const answerT = await timed(() =>
      exam.answerCurrentQuestionOneShot(matched, {
        wantCorrect,
        resultLabel: isLast ? "resume_round6b_result_screen" : null,
        snapshot: matched._snapshot ?? null,
      }),
    );
    const outcome = answerT.result;
    if (!outcome.supported) {
      return { ok: false, reason: `Handler không hỗ trợ câu "${matched.question}": ${outcome.reason}`, outcomeLabel: "BLOCKED_MISSING_EXERCISE_HANDLER", answerLog, perQuestion };
    }
    lastOutcome = outcome;
    carryTree = outcome.finalTree ?? null;
    answeredIds.add(matched.id);
    answerLog.push({ id: matched.id, question: matched.question, wantCorrect, isTargetCorrect: outcome.isTargetCorrect });
    perQuestion.push({ index: questionIndex, wantCorrect, isTargetCorrect: outcome.isTargetCorrect, durationMs: answerT.endedAt - matchT.startedAt });
    log(`    Câu ${answeredIds.size}/${questions.length}: nhắm ${wantCorrect ? "ĐÚNG" : "SAI"}, isTargetCorrect=${outcome.isTargetCorrect}, total=${fmtSec(answerT.endedAt - matchT.startedAt)}`);
  }
  return { ok: true, lastOutcome, answerLog, perQuestion };
}

function finish(evidence) {
  mkdirSync(dirname(OUTPUT_FILE), { recursive: true });
  writeFileSync(OUTPUT_FILE, JSON.stringify(evidence, null, 2));
  log(`\n[OVERALL] ${evidence.status}`);
  if (evidence.error) log(`[ROOT_CAUSE] ${evidence.error}`);
  log(`\nĐã ghi report ra ${OUTPUT_FILE}`);
  return evidence;
}

async function main() {
  const evidence = { title: TARGET_TITLE, roomId: TARGET_ROOM_ID, firstAttempt: { targetScoreRange: "[0, 4.9]", targetScore: 3, actualScore: FIRST_ACTUAL_SCORE, matched: true } };
  const overallStart = Date.now();

  log(`[1] Resolve câu hỏi/đáp án thật qua CMS cho room_id=${TARGET_ROOM_ID}...`);
  const resolved = await resolveHomeworkExamQuestionsForRoomId(TARGET_ROOM_ID);
  if (resolved.status !== "RESOLVED") {
    return finish({ ...evidence, status: "BLOCKED", error: `resolveHomeworkExamQuestionsForRoomId status=${resolved.status}: ${resolved.reason}` });
  }
  const QUESTIONS = resolved.questions;
  log(`  [PASS] ${QUESTIONS.length} scored items resolved từ CMS.`);

  const redoPlan = resolveScoringPlanForCandidate(QUESTIONS, { mode: "range", rangeMin: REDO_SCORE_MIN, rangeMax: REDO_SCORE_MAX });
  if (!redoPlan.achievable) {
    return finish({ ...evidence, status: "BLOCKED", error: `Không có điểm khả thi trong [${REDO_SCORE_MIN},${REDO_SCORE_MAX}]: ${redoPlan.reason}` });
  }
  log(`  [PASS] targetScore Làm lại=${redoPlan.targetScore} (cần đúng ${redoPlan.correctIndices.size}/${QUESTIONS.length}).`);

  const bridge = new MaestroMcpBridge({ appId: APP_ID, deviceId: MAESTRO_DEVICE });
  await bridge.start();
  const exam = new HomeworkExamEngine(bridge);

  try {
    log(`[2] Thoát hẳn khỏi "Thông báo" (kẹt từ v1), vào lại tab "Bài tập"...`);
    const backToList = await bridge.runSteps([
      "back",
      "back",
      { tapOn: { text: "Bài tập" } },
      { extendedWaitUntil: { visible: { text: ".*(Bài tập về nhà|Bài tập nâng cao|2 tuần gần nhất|1 tháng gần nhất).*" }, timeout: 15000 } },
    ]);
    const liveTreeAfterNav = await bridge.hierarchy();
    const liveTextsAfterNav = collectAllTexts(liveTreeAfterNav);
    log(`  [NAV] success=${backToList.success} texts=${JSON.stringify(liveTextsAfterNav.slice(0, 15))}`);
    if (!backToList.success || !liveTextsAfterNav.some((t) => /Bài tập về nhà|2 tuần gần nhất|1 tháng gần nhất/.test(t))) {
      return finish({ ...evidence, status: "FAIL", error: `Không xác nhận được đang ở list "Bài tập": ${backToList.error ?? "texts không khớp"}`, liveTexts: liveTextsAfterNav.slice(0, 40) });
    }
    log(`  [PASS] Đã về tab "Bài tập".`);

    log(`[4] Persistent raw-adb-swipe locate card "${TARGET_TITLE}" (cta="Làm lại")...`);
    const located = await persistentSwipeLocate(bridge, { title: TARGET_TITLE, dueDateFragment: null, maxSwipes: 50, ctaFilter: /^Làm lại$/, alreadyAtTop: true });
    if (!located.ok) {
      return finish({ ...evidence, status: "FAIL", error: `Không tìm thấy card "${TARGET_TITLE}" cta="Làm lại" sau ${located.swipesUsed} lượt persistent-swipe.`, seenLog: located.seenLog.slice(-10) });
    }
    log(`  [PASS] Tìm thấy card "Làm lại" sau ${located.swipesUsed} lượt persistent-swipe.`);
    const ctaPoint = centerPoint(located.card.ctaBounds);
    const tapRedo = await bridge.runSteps([
      { tapOn: { point: `${ctaPoint.x},${ctaPoint.y}` } },
      { waitForAnimationToEnd: { timeout: 3000 } },
      { runFlow: { when: { visible: "AI hỗ trợ học tập" }, commands: [{ tapOn: "Tiếp tục" }] } },
      { extendedWaitUntil: { visible: { id: "exercise_close_button" }, timeout: 15000 } },
    ]);
    const redoAttemptStartedAt = Date.now();
    if (!tapRedo.success) {
      return finish({ ...evidence, status: "FAIL", error: `Tap "Làm lại" thất bại: ${tapRedo.error}` });
    }
    log(`  [PASS] Đã tap "Làm lại" - vào màn Doing (lần 2).`);

    log(`[5] Trả lời lại ${QUESTIONS.length} câu, nhắm điểm ${redoPlan.targetScore} (range [${REDO_SCORE_MIN},${REDO_SCORE_MAX}])...`);
    const redoAnswer = await answerAllQuestions(bridge, exam, QUESTIONS, redoPlan.correctIndices);
    if (!redoAnswer.ok) {
      return finish({ ...evidence, status: redoAnswer.outcomeLabel === "BLOCKED_MISSING_EXERCISE_HANDLER" ? "BLOCKED" : "FAIL", error: redoAnswer.reason, redoAnswerLog: redoAnswer.answerLog });
    }
    const redoFinalTree = redoAnswer.lastOutcome?.finalTree ?? null;
    if (!exam.isResultScreen(redoFinalTree)) {
      const liveTree = await bridge.hierarchy();
      return finish({ ...evidence, status: "FAIL", error: "Không thấy màn Kết quả sau khi trả lời hết câu (Làm lại).", liveTexts: collectAllTexts(liveTree).slice(0, 40) });
    }
    const redoAttemptEndedAt = Date.now();
    const redoResult = exam.readResult(redoFinalTree);
    const redoActualScore = redoResult.score === null ? null : Number(redoResult.score);
    const redoMatched = redoActualScore !== null && !Number.isNaN(redoActualScore) && Math.abs(redoActualScore - redoPlan.targetScore) < 1e-6;
    evidence.redoAttempt = {
      targetScoreRange: `[${REDO_SCORE_MIN}, ${REDO_SCORE_MAX}]`,
      targetScore: redoPlan.targetScore,
      actualScore: redoActualScore,
      correct: redoResult.correct,
      matched: redoMatched,
      durationMs: redoAttemptEndedAt - redoAttemptStartedAt,
      perQuestion: redoAnswer.perQuestion,
    };
    log(`  TARGET=${redoPlan.targetScore} ĐIỂM THẬT=${redoResult.score} CHÍNH XÁC=${redoResult.correct} THỜI GIAN=${fmtSec(redoAttemptEndedAt - redoAttemptStartedAt)}`);
    if (!redoMatched) {
      return finish({ ...evidence, status: "FAIL", error: `Điểm thật ${redoActualScore} KHÁC target ${redoPlan.targetScore}.` });
    }

    log(`[6] Đọc CTA thật đang hiển thị trên màn Kết quả rồi bấm THẬT...`);
    const ctaTexts = collectAllTexts(redoFinalTree);
    const hasTiepTheo = ctaTexts.some((t) => /Tiếp theo/.test(t));
    const hasHoanThanh = ctaTexts.some((t) => /Hoàn thành/.test(t));
    if (!hasTiepTheo && !hasHoanThanh) {
      return finish({ ...evidence, status: "FAIL", error: `Không thấy CTA "Tiếp theo" lẫn "Hoàn thành". Texts: ${JSON.stringify(ctaTexts)}` });
    }
    const ctaToTap = hasTiepTheo ? "Tiếp theo" : "Hoàn thành";
    const tapFinalCta = await bridge.runSteps([{ tapOn: { text: `.*(${ctaToTap}).*` } }]);
    if (!tapFinalCta.success) {
      return finish({ ...evidence, status: "FAIL", error: `Tap "${ctaToTap}" thất bại: ${tapFinalCta.error}` });
    }
    const landExpectation = ctaToTap === "Tiếp theo" ? { id: "exercise_close_button" } : { id: "homework_screen" };
    const landResult = await bridge.wait(landExpectation, { timeout: 30000 });
    evidence.finalCta = { cta: ctaToTap, landed: landResult.success };
    if (!landResult.success) {
      return finish({ ...evidence, status: "FAIL", error: `Bấm "${ctaToTap}" nhưng không xác nhận được điều hướng đúng: ${landResult.error}` });
    }
    log(`  [PASS] Đã bấm THẬT "${ctaToTap}" - điều hướng đúng.`);

    evidence.totalDurationSeconds = (Date.now() - overallStart) / 1000;
    return finish({ ...evidence, status: "PASS" });
  } finally {
    await bridge.stop();
    log("[MCP] Đã dừng tiến trình `maestro mcp`.");
  }
}

main()
  .then((r) => {
    process.exit(r.status === "PASS" ? 0 : r.status === "BLOCKED" ? 3 : 1);
  })
  .catch((err) => {
    console.error("[resume-round6b] Dừng lại vì lỗi ngoài dự kiến:\n", err);
    process.exit(2);
  });
