#!/usr/bin/env node
/**
 * Recovery-in-place (2026-11-28, GBT round tiếp theo sau round đã PASS lúc 01:13-01:20 UTC): main
 * flow (e2e-giaobai-range34-lamlai-range67.mjs) đã giao THẬT room c3c82646-9c07-41ad-9cf6-945e3d022e79
 * (lớp "QA-Auto-1128-0729", profile "Nguyễn Minh Trang", item "Read and complete each sentence with
 * the correct word (A, B, C or D).", hạn nộp 05/12/2026) và dừng ở AMBIGUOUS_MATCH câu 5/10 lần làm
 * đầu: đề có THẬT 2 câu trùng text+answer-set "Why are you going to join a music club? _____"
 * (id=039245cd-061f-4da7-9646-6e62d4301434 và id=c73aca0b-2bbd-4d97-b590-d7743dd793ce), chỉ khác thứ
 * tự 2 đáp án sai cuối - matcher (đúng thiết kế, answerSetMatcher.js) từ chối đoán khi answer-SET
 * trùng nhau.
 *
 * KHÔNG re-run script chính (sẽ giao thêm 1 room thật thứ 2,
 * [[feedback_recover_inplace_not_retry_after_partial_write]]). Device xác nhận (hierarchy đọc thật
 * lúc 08:26) vẫn đang đứng yên ở đúng câu 5 đó, chưa tap gì. Phân biệt 2 candidate trùng nhau bằng
 * THỨ TỰ hiển thị thật của 4 đáp án (set-based match không phân biệt được nhưng order THẬT có khác
 * nhau giữa 2 candidate) - bổ sung đúng 1 lớp tie-break hẹp (CHỈ áp dụng khi candidate set AMBIGUOUS
 * ĐÚNG BẰNG cặp trùng đã biết này) lên trên `answerAllQuestions()`/`findMatchingQuestion()` nguyên
 * bản (KHÔNG viết engine mới, KHÔNG đổi answerSetMatcher.js).
 *
 * Target điểm lần đầu đã cam kết trước đó (log thật): 3/10 (2 câu đã ĐÚNG: 2dfac47f, 048b7fc2; 2 câu
 * đã SAI: 34d28b03, f17998b5) - correctIndices gốc (random) đã mất khi process cũ thoát, nhưng về mặt
 * số học bất kỳ lựa chọn "đúng thêm đúng 1 trong 6 câu còn lại" nào cũng cho CÙNG điểm 3/10 - chọn
 * câu 5 (039245cd, xác nhận qua order-match) làm câu ĐÚNG thứ 3, 5 câu còn lại SAI (nhất quán số học).
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { parseEnvFile } from "./src/config.js";
import { MaestroMcpBridge } from "./bridge/maestroMcpBridge.js";
import { HomeworkExamEngine } from "./bai_tap/navigation/homeworkExamEngine.js";
import { resolveHomeworkExamQuestionsForRoomId } from "./bai_tap/discovery/teacherMaterialsExamResolver.js";
import { locateCompletedCandidateOrOpenFromNotification } from "./bai_tap/discovery/locateCompletedCandidate.js";
import { centerPoint } from "./bai_tap/discovery/homeworkUiList.js";
import { findMatchingQuestion } from "./bai_tap/discovery/answerSetMatcher.js";
import { resolveScoringPlanForCandidate, buildWeightedWantCorrectPlan } from "../flows/web/giao_bai_tap/e2e-teacher-assign-full-scored-target5.mjs";

const SELF_DIR = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = join(SELF_DIR, "..");
const ROOT_ENV = parseEnvFile(join(PROJECT_ROOT, ".env"));
const APP_ID = process.env.APP_ID || ROOT_ENV.APP_ID;

const ROOM_ID = "c3c82646-9c07-41ad-9cf6-945e3d022e79";
const ITEM_NAME = "Read and complete each sentence with the correct word (A, B, C or D).";
const DUE_DATE_DDMMYYYY = "05/12/2026";
const DUP_A = "039245cd-061f-4da7-9646-6e62d4301434"; // order khớp ĐÚNG HỆT với màn hình thật đã đọc.
const DUP_B = "c73aca0b-2bbd-4d97-b590-d7743dd793ce";
const FIRST_ALREADY_ANSWERED = [
  { id: "2dfac47f-baf8-4a13-8fc6-1e1bf2602514", wantCorrect: true },
  { id: "048b7fc2-9070-495d-bd0a-87cbf46625b5", wantCorrect: true },
  { id: "34d28b03-3166-4052-963b-8a257c5ffe14", wantCorrect: false },
  { id: "f17998b5-3a8f-4459-88e8-9b9a99d5e187", wantCorrect: false },
];
const REDO_SCORE_MIN = 6.1;
const REDO_SCORE_MAX = 9.9;
const MAX_LOCATE_SCROLLS = 60;
const OUTPUT_FILE = join(PROJECT_ROOT, "automation", "output", "scratch_resume_gbt_round_20261128_ambiguous_duplicate_report.json");

function log(...a) { console.log(...a); }
function collectAllTexts(node, acc = []) {
  const t = node?.attributes?.text;
  if (typeof t === "string" && t.trim()) acc.push(t.trim());
  for (const c of node?.children ?? []) collectAllTexts(c, acc);
  return acc;
}
function fmtSec(ms) { return ms == null ? "-" : `${(ms / 1000).toFixed(2)}s`; }
async function timed(fn) {
  const startedAt = Date.now();
  const result = await fn();
  const endedAt = Date.now();
  return { result, startedAt, endedAt, durationMs: endedAt - startedAt };
}

/** Tie-break HẸP: chỉ xử lý đúng 1 case đã biết trước (cặp DUP_A/DUP_B trùng answer-set) - phân biệt
 * bằng THỨ TỰ hiển thị thật của 4 đáp án (khác answer-SET matching của answerSetMatcher.js, vốn
 * không phân biệt được 2 câu này vì chỉ so set). Case khác -> trả null, để caller xử lý như AMBIGUOUS
 * thật (không mở rộng phạm vi tie-break ra ngoài case đã biết). */
function tryResolveKnownDuplicate(diag, pool, tree) {
  const candidateIds = new Set((diag.contentEvidence?.candidates ?? []).map((c) => c.id));
  if (candidateIds.size !== 2 || !candidateIds.has(DUP_A) || !candidateIds.has(DUP_B)) return null;
  const a = pool.find((q) => q.id === DUP_A);
  const b = pool.find((q) => q.id === DUP_B);
  if (!a || !b) return null;
  const allTexts = collectAllTexts(tree);
  const relevant = new Set([...a.answers, ...b.answers]);
  const displayedOrder = allTexts.filter((t) => relevant.has(t));
  const aOrderMatches = JSON.stringify(displayedOrder) === JSON.stringify(a.answers);
  const bOrderMatches = JSON.stringify(displayedOrder) === JSON.stringify(b.answers);
  if (aOrderMatches && !bOrderMatches) return a;
  if (bOrderMatches && !aOrderMatches) return b;
  return null; // cả 2 hoặc không cái nào khớp order -> KHÔNG đoán, để caller báo AMBIGUOUS thật.
}

/** COPY tinh thần answerAllQuestions() của e2e-giaobai-range34-lamlai-range67.mjs - THÊM seed
 * answeredIds (để resume giữa chừng) + lớp tie-break hẹp ở trên khi gặp AMBIGUOUS đúng cặp đã biết. */
async function answerAllQuestionsResumable(bridge, exam, questions, correctIndices, seedAnsweredIds = []) {
  const wantCorrectMap = buildWeightedWantCorrectPlan(questions, correctIndices);
  const answeredIds = new Set(seedAnsweredIds);
  const answerLog = [];
  const perQuestion = [];
  let carryTree = null;
  let lastOutcome = null;
  while (answeredIds.size < questions.length) {
    const questionIndex = answeredIds.size + 1;
    const pool = questions.filter((q) => !answeredIds.has(q.id));
    const matchT = await timed(() => findMatchingQuestion(bridge, pool, carryTree, questionIndex));
    let matchResult = matchT.result;
    let viaTieBreak = false;
    if (matchResult.status === "AMBIGUOUS") {
      const tree = carryTree ?? (await bridge.hierarchy());
      const resolved = tryResolveKnownDuplicate(matchResult.diagnostic, pool, tree);
      if (resolved) {
        matchResult = { status: "MATCHED", question: { ...resolved, _snapshot: null } };
        viaTieBreak = true;
        log(`  [TIE-BREAK] Câu ${questionIndex}: cặp trùng answer-set đã biết (DUP_A/DUP_B) - phân biệt bằng thứ tự hiển thị thật -> id=${resolved.id}.`);
      }
    }
    if (matchResult.status !== "MATCHED") {
      const outcomeLabel = matchResult.status === "AMBIGUOUS" ? "AMBIGUOUS_MATCH" : "NO_MATCH";
      return {
        ok: false,
        reason:
          matchResult.status === "AMBIGUOUS"
            ? `AMBIGUOUS_MATCH ở câu ${questionIndex} (không phải cặp trùng đã biết, hoặc order không phân biệt được).`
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
        resultLabel: isLast ? "gbt_round_20261128_resume_result_screen" : null,
        snapshot: viaTieBreak ? null : (matched._snapshot ?? null),
      }),
    );
    const outcome = answerT.result;
    if (!outcome.supported) {
      return { ok: false, reason: `Handler không hỗ trợ câu "${matched.question}": ${outcome.reason}`, outcomeLabel: "BLOCKED_MISSING_EXERCISE_HANDLER", answerLog, perQuestion };
    }
    lastOutcome = outcome;
    carryTree = outcome.finalTree ?? null;
    answeredIds.add(matched.id);
    answerLog.push({ id: matched.id, question: matched.question, wantCorrect, isTargetCorrect: outcome.isTargetCorrect, viaTieBreak });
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
  const evidence = { roomId: ROOM_ID, itemName: ITEM_NAME };
  const overallStart = Date.now();

  log(`[1] Resolve câu hỏi/đáp án thật qua CMS cho room_id=${ROOM_ID}...`);
  const resolved = await resolveHomeworkExamQuestionsForRoomId(ROOM_ID);
  if (resolved.status !== "RESOLVED") return finish({ ...evidence, status: "BLOCKED", error: `resolve FAIL: ${resolved.status}/${resolved.reason}` });
  const QUESTIONS = resolved.questions;
  log(`  [PASS] ${QUESTIONS.length} scored items resolved.`);

  const idToIndex = new Map(QUESTIONS.map((q, i) => [q.id, i]));
  const firstCorrectIndices = new Set(
    [...FIRST_ALREADY_ANSWERED.filter((e) => e.wantCorrect).map((e) => e.id), DUP_A].map((id) => idToIndex.get(id)),
  );
  log(`  [PLAN] Lần làm đầu: correctIndices (đã trả lời + câu 5 DUP_A) = ${[...firstCorrectIndices].join(",")} (target 3/10).`);

  const bridge = new MaestroMcpBridge({ appId: APP_ID, deviceId: "" });
  await bridge.start();
  const exam = new HomeworkExamEngine(bridge);

  try {
    log(`[2] Xác nhận device vẫn đứng ở câu 5 (chưa tap gì) trước khi tiếp tục...`);
    const treeNow = await bridge.hierarchy();
    const textsNow = collectAllTexts(treeNow);
    if (!textsNow.some((t) => /Why are you going to join a music club/.test(t))) {
      return finish({ ...evidence, status: "BLOCKED", error: `Device KHÔNG còn ở câu 5 như kỳ vọng - texts hiện tại: ${JSON.stringify(textsNow.slice(0, 20))}` });
    }
    log(`  [PASS] Device xác nhận vẫn ở đúng câu 5 ("Why are you going to join a music club?").`);

    log(`[3] Tiếp tục trả lời từ câu 5/10 (seed 4 câu đã trả lời thật trước đó)...`);
    const firstAnswer = await answerAllQuestionsResumable(
      bridge, exam, QUESTIONS, firstCorrectIndices,
      FIRST_ALREADY_ANSWERED.map((e) => e.id),
    );
    if (!firstAnswer.ok) {
      return finish({ ...evidence, status: firstAnswer.outcomeLabel === "BLOCKED_MISSING_EXERCISE_HANDLER" ? "BLOCKED" : "FAIL", error: firstAnswer.reason, answerLog: firstAnswer.answerLog });
    }
    const firstFinalTree = firstAnswer.lastOutcome?.finalTree ?? null;
    if (!exam.isResultScreen(firstFinalTree)) {
      return finish({ ...evidence, status: "FAIL", error: "Không thấy màn Kết quả sau khi trả lời hết câu (lần làm đầu, resume).", liveTexts: collectAllTexts(await bridge.hierarchy()).slice(0, 40) });
    }
    const firstResult = exam.readResult(firstFinalTree);
    const firstActualScore = firstResult.score === null ? null : Number(firstResult.score);
    evidence.firstAttempt = { targetScore: 3, actualScore: firstActualScore, correct: firstResult.correct, perQuestion: firstAnswer.perQuestion, answerLog: firstAnswer.answerLog };
    log(`  TARGET=3 ĐIỂM THẬT=${firstResult.score} CHÍNH XÁC=${firstResult.correct}`);
    if (firstActualScore !== 3) {
      return finish({ ...evidence, status: "FAIL", error: `Điểm thật ${firstActualScore} KHÁC target 3.` });
    }

    const closeFirst = await bridge.runSteps([
      { runFlow: { when: { visible: "Hoàn thành" }, commands: [{ tapOn: { text: ".*(Hoàn thành).*" } }] } },
      { runFlow: { when: { visible: "Tiếp theo" }, commands: [{ tapOn: { id: "exercise_result_close_button" } }] } },
      { extendedWaitUntil: { visible: { id: "homework_screen" }, timeout: 30000 } },
    ]);
    if (!closeFirst.success) return finish({ ...evidence, status: "FAIL", error: `Không quay lại homework_screen sau lần làm đầu: ${closeFirst.error}` });
    log(`  [PASS] Đã đóng màn Kết quả (lần đầu), về lại danh sách Bài tập.`);

    log(`[4] Tìm lại card "${ITEM_NAME}" (cta="Làm lại")...`);
    const relocated = await locateCompletedCandidateOrOpenFromNotification(bridge, ITEM_NAME, {
      maxScrolls: MAX_LOCATE_SCROLLS,
      expectedScore: firstActualScore,
      notificationDueDateDdMmYyyy: DUE_DATE_DDMMYYYY,
    });
    evidence.locateLamLai = { source: relocated.source, scrollsUsed: relocated.scrollsUsed };
    let redoAttemptStartedAt;
    if (relocated.source === "NOTIFICATION" && relocated.alreadyOnDoingScreen) {
      log(`  [PASS] Fallback thông báo "giao bài" PASS - đã vào màn Doing (lần 2).`);
      redoAttemptStartedAt = Date.now();
    } else {
      const freshCandidate = relocated.candidates?.[0];
      if (!freshCandidate) {
        return finish({ ...evidence, status: "FAIL", error: `Không tìm lại được card "${ITEM_NAME}" cta="Làm lại" sau ${relocated.scrollsUsed} lượt cuộn.` });
      }
      log(`  [PASS] Tìm thấy card "Làm lại" sau ${relocated.scrollsUsed} lượt cuộn.`);
      const ctaPoint = centerPoint(freshCandidate.ctaBounds);
      const tapRedo = await bridge.runSteps([
        { tapOn: { point: `${ctaPoint.x},${ctaPoint.y}` } },
        { waitForAnimationToEnd: { timeout: 3000 } },
        { runFlow: { when: { visible: "AI hỗ trợ học tập" }, commands: [{ tapOn: "Tiếp tục" }] } },
        { extendedWaitUntil: { visible: { id: "exercise_close_button" }, timeout: 15000 } },
      ]);
      redoAttemptStartedAt = Date.now();
      if (!tapRedo.success) return finish({ ...evidence, status: "FAIL", error: `Tap "Làm lại" thất bại: ${tapRedo.error}` });
      log(`  [PASS] Đã tap "Làm lại" - vào màn Doing (lần 2).`);
    }

    const redoPlan = resolveScoringPlanForCandidate(QUESTIONS, { mode: "range", rangeMin: REDO_SCORE_MIN, rangeMax: REDO_SCORE_MAX });
    if (!redoPlan.achievable) return finish({ ...evidence, status: "BLOCKED", error: `Không random được target score trong [${REDO_SCORE_MIN},${REDO_SCORE_MAX}]: ${redoPlan.reason}` });
    log(`[5] Trả lời lại ${QUESTIONS.length} câu, nhắm điểm ${redoPlan.targetScore} (range [${REDO_SCORE_MIN},${REDO_SCORE_MAX}])...`);
    const redoAnswer = await answerAllQuestionsResumable(bridge, exam, QUESTIONS, redoPlan.correctIndices, []);
    if (!redoAnswer.ok) {
      return finish({ ...evidence, status: redoAnswer.outcomeLabel === "BLOCKED_MISSING_EXERCISE_HANDLER" ? "BLOCKED" : "FAIL", error: redoAnswer.reason, redoAnswerLog: redoAnswer.answerLog });
    }
    const redoFinalTree = redoAnswer.lastOutcome?.finalTree ?? null;
    if (!exam.isResultScreen(redoFinalTree)) {
      return finish({ ...evidence, status: "FAIL", error: "Không thấy màn Kết quả sau khi trả lời hết câu (Làm lại)." });
    }
    const redoResult = exam.readResult(redoFinalTree);
    const redoActualScore = redoResult.score === null ? null : Number(redoResult.score);
    const redoMatched = redoActualScore !== null && Math.abs(redoActualScore - redoPlan.targetScore) < 1e-6;
    evidence.redoAttempt = { targetScoreRange: `[${REDO_SCORE_MIN}, ${REDO_SCORE_MAX}]`, targetScore: redoPlan.targetScore, actualScore: redoActualScore, correct: redoResult.correct, matched: redoMatched, perQuestion: redoAnswer.perQuestion, answerLog: redoAnswer.answerLog };
    log(`  TARGET=${redoPlan.targetScore} ĐIỂM THẬT=${redoResult.score} CHÍNH XÁC=${redoResult.correct}`);
    if (!redoMatched) return finish({ ...evidence, status: "FAIL", error: `Điểm thật ${redoActualScore} KHÁC target ${redoPlan.targetScore}.` });

    log(`[6] Đọc CTA thật đang hiển thị trên màn Kết quả rồi bấm THẬT...`);
    const ctaTexts = collectAllTexts(redoFinalTree);
    const hasTiepTheo = ctaTexts.some((t) => /Tiếp theo/.test(t));
    const hasHoanThanh = ctaTexts.some((t) => /Hoàn thành/.test(t));
    if (!hasTiepTheo && !hasHoanThanh) return finish({ ...evidence, status: "FAIL", error: `Không thấy CTA "Tiếp theo" lẫn "Hoàn thành". Texts: ${JSON.stringify(ctaTexts)}` });
    const ctaToTap = hasTiepTheo ? "Tiếp theo" : "Hoàn thành";
    const tapFinalCta = await bridge.runSteps([{ tapOn: { text: `.*(${ctaToTap}).*` } }]);
    if (!tapFinalCta.success) return finish({ ...evidence, status: "FAIL", error: `Tap "${ctaToTap}" thất bại: ${tapFinalCta.error}` });
    const landExpectation = ctaToTap === "Tiếp theo" ? { id: "exercise_close_button" } : { id: "homework_screen" };
    const landResult = await bridge.wait(landExpectation, { timeout: 30000 });
    evidence.finalCta = { cta: ctaToTap, landed: landResult.success };
    if (!landResult.success) return finish({ ...evidence, status: "FAIL", error: `Bấm "${ctaToTap}" nhưng không điều hướng đúng: ${landResult.error}` });
    log(`  [PASS] Đã bấm THẬT "${ctaToTap}" - điều hướng đúng.`);

    evidence.totalDurationSeconds = (Date.now() - overallStart) / 1000;
    return finish({ ...evidence, status: "PASS" });
  } finally {
    await bridge.stop();
    log("[MCP] Đã dừng tiến trình `maestro mcp`.");
  }
}

main()
  .then((r) => process.exit(r.status === "PASS" ? 0 : r.status === "BLOCKED" ? 3 : 1))
  .catch((err) => {
    console.error("\n[resume-gbt-round-20261128] Dừng lại vì lỗi ngoài dự kiến:\n", err);
    process.exit(2);
  });
