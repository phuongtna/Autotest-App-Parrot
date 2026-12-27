#!/usr/bin/env node
/**
 * E2E-GiaoBai-ProfileHienTai-Diem-Single
 *
 * FORK của e2e-giaobai-profilehientai-diem3-lamlai-diem8.mjs (2026-12-19, theo yêu cầu trực tiếp
 * "chạy lại 1 luồng GBT làm bài với điểm >2 ... không có retake, chỉ làm 1 lần"): giữ nguyên
 * TOÀN BỘ hạ tầng đã proven (assign qua Web GV, scoring engine subset-sum theo point CMS thật,
 * locate identity-based qua locateOpenAndVerifyAssignment(), đọc điểm thật từ result screen,
 * "profile hiện tại" KHÔNG tự switch) - CHỈ BỎ bước "Làm lại" (steps [4]-[6] của bản gốc: tìm lại
 * card, làm lại lần 2, đuổi theo CTA "Tiếp theo"/"Hoàn thành" sau đó). Sau lần làm DUY NHẤT, đóng
 * màn Kết quả về lại danh sách Bài tập rồi DỪNG - không có lượt làm thứ 2 nào.
 *
 * ENV: APP_ID/PHONE/OTP/MAESTRO_DEVICE (.env, test_data/accounts.env), TEACHER_USERNAME/
 *   TEACHER_PASSWORD/TEACHER_ACCESS_TOKEN (.env, get_teacher_token.sh), EXAM_COOKIE (.env,
 *   get_tokens.sh), TARGET_CLASS_NAME (default "7QA-ReRun-0820"), PROFILE_NAME (default
 *   "QA Auto Child 20260828_131937"), TARGET_SCORE (default 3, phải > 2 và <= 10),
 *   ASSIGN_DUE_DATE_DAYS_AHEAD (default 7), MAX_CANDIDATE_PRESCAN_ATTEMPTS (default 40).
 *
 * CHẠY: node flows/web/giao_bai_tap/e2e-giaobai-profilehientai-diem-single.mjs
 */

import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { parseEnvFile } from "../../../automation/src/config.js";
import { MaestroMcpBridge } from "../../../automation/bridge/maestroMcpBridge.js";
import { HomeworkExamEngine } from "../../../automation/bai_tap/navigation/homeworkExamEngine.js";
import {
  fetchEligibleAssignmentTree,
  findRoomIdByLessonItem,
} from "../../../automation/giao_bai_tap/navigation/teacherAssignmentApiDiscovery.js";
import { assignHomeworkFlow } from "../../../automation/giao_bai_tap/runtime/assignHomeworkFlow.js";
import { parseQuestionsFromExamPage } from "../../../automation/discovery/examPageScraper.js";
import { normalizeQuestions } from "../../../automation/model/questionModel.js";
import { resolveHomeworkExamQuestionsForRoomId } from "../../../automation/bai_tap/discovery/teacherMaterialsExamResolver.js";
import { findMatchingQuestion } from "../../../automation/bai_tap/discovery/answerSetMatcher.js";
// Dùng lại locateOpenAndVerifyAssignment() đã fix+proven (identity-based qua content-fingerprint,
// KHÔNG selector text/index thô) - xem docblock gốc trong e2e-teacher-assign-full-scored-target5.mjs
// và lý do chọn lại nó trong e2e-giaobai-profilehientai-diem3-lamlai-diem8.mjs.
import { locateOpenAndVerifyAssignment } from "./e2e-teacher-assign-full-scored-target5.mjs";

const SELF_DIR = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = join(SELF_DIR, "..", "..", "..");
const OUTPUT_FILE = join(PROJECT_ROOT, "automation", "output", "e2e_giaobai_profilehientai_diem_single_report.json");
const EXAM_SESSION_PATH = join(PROJECT_ROOT, "automation", ".cache", "exam_session.json");
const ACCOUNTS_ENV = parseEnvFile(join(PROJECT_ROOT, "test_data", "accounts.env"));
const ROOT_ENV = parseEnvFile(join(PROJECT_ROOT, ".env"));

const APP_ID = process.env.APP_ID || ROOT_ENV.APP_ID;
const PHONE = process.env.PHONE || ACCOUNTS_ENV.PHONE;
const OTP = process.env.OTP || ACCOUNTS_ENV.OTP;
const MAESTRO_DEVICE = process.env.MAESTRO_DEVICE || "";
const TARGET_CLASS_NAME = process.env.TARGET_CLASS_NAME || "7QA-ReRun-0820";
const PROFILE_NAME = process.env.PROFILE_NAME || "QA Auto Child 20260828_131937";
const TARGET_SCORE = Number(process.env.TARGET_SCORE || 3);
const ASSIGN_DUE_DATE_DAYS_AHEAD = Number(process.env.ASSIGN_DUE_DATE_DAYS_AHEAD || 7);
const MAX_CANDIDATE_PRESCAN_ATTEMPTS = Number(process.env.MAX_CANDIDATE_PRESCAN_ATTEMPTS || 40);
const POINT_SCALE = 1000;

function log(...args) {
  console.log(...args);
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function addDaysDdMmYyyy(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
}

function toDM(ddmmyyyy) {
  return ddmmyyyy.slice(0, 5);
}

function toIsoDatePrefix(ddmmyyyy) {
  const [dd, mm, yyyy] = ddmmyyyy.split("/");
  return `${yyyy}-${mm}-${dd}`;
}

/** COPY từ automation/bai_tap/setup-ktra_ket_qua_tiep_theo_hoan_thanh.mjs#flattenNonSpeak(). */
function flattenNonSpeak(eligibleTree) {
  const flat = [];
  for (const u of eligibleTree) {
    for (const l of u.lessons) {
      if (!l.lessonTag) continue;
      for (const it of l.items) {
        if (it.isSpeak) continue;
        if (!Array.isArray(it.examIds) || it.examIds.length !== 1) continue;
        flat.push({ unitName: u.unitName, lessonName: l.lessonName, lessonTag: l.lessonTag, itemName: it.name, itemId: it.id, examId: it.examIds[0] });
      }
    }
  }
  return flat;
}

function isTextChoiceCompatible(questions) {
  if (!Array.isArray(questions) || questions.length < 3) return false;
  return questions.every((q) => {
    const nonEmptyAnswers = (q.answers ?? []).filter((a) => typeof a === "string" && a.trim().length > 0);
    return nonEmptyAnswers.length >= 2 && q.correctAnswer && nonEmptyAnswers.includes(q.correctAnswer);
  });
}

/** ===================== SCORING ENGINE - COPY NGUYÊN từ pro_lamlai_target_score.mjs ===================== */
function buildScoringPlan(questions) {
  const scaledPoints = questions.map((q) => Math.round((Number(q.metadata?.point) || 0) * POINT_SCALE));
  const scaledTotal = scaledPoints.reduce((a, b) => a + b, 0);
  if (scaledTotal <= 0) return null;

  const reachedByItem = new Array(scaledTotal + 1).fill(-1);
  const prevSum = new Array(scaledTotal + 1).fill(-1);
  reachedByItem[0] = -2;

  for (let i = 0; i < scaledPoints.length; i++) {
    const p = scaledPoints[i];
    if (p <= 0) continue;
    for (let s = scaledTotal; s >= p; s--) {
      if (reachedByItem[s] === -1 && reachedByItem[s - p] !== -1) {
        reachedByItem[s] = i;
        prevSum[s] = s - p;
      }
    }
  }

  const achievableScaledSums = [];
  for (let s = 0; s <= scaledTotal; s++) if (reachedByItem[s] !== -1) achievableScaledSums.push(s);

  function correctIndicesForScaledSum(targetScaledSum) {
    if (targetScaledSum < 0 || targetScaledSum > scaledTotal || reachedByItem[targetScaledSum] === -1) return null;
    const chosen = new Set();
    let s = targetScaledSum;
    while (s > 0) {
      const itemIdx = reachedByItem[s];
      chosen.add(itemIdx);
      s = prevSum[s];
    }
    return chosen;
  }

  return { scaledTotal, achievableScaledSums, correctIndicesForScaledSum };
}

function scaledSumForScore(scaledTotal, score) {
  const raw = (score * scaledTotal) / 10;
  const rounded = Math.round(raw);
  if (Math.abs(raw - rounded) > 1e-6) return null;
  return rounded;
}

function achievableScoresList(scaledTotal, achievableScaledSums) {
  const set = new Set();
  for (const s of achievableScaledSums) {
    set.add(Math.round(((s / scaledTotal) * 10) * 1e6) / 1e6);
  }
  return [...set].sort((a, b) => a - b);
}

function buildWeightedWantCorrectPlan(questions, correctIndices) {
  const map = new Map();
  questions.forEach((q, i) => {
    const pointRaw = Number(q.metadata?.point) || 0;
    map.set(q.id, pointRaw <= 0 || correctIndices.has(i));
  });
  return map;
}

function correctIndicesForExactScore(questions, targetScore) {
  const plan = buildScoringPlan(questions);
  if (!plan) throw new Error(`buildScoringPlan() trả null cho targetScore=${targetScore} (tổng point=0) - không nên xảy ra sau prescan.`);
  const scaledSum = scaledSumForScore(plan.scaledTotal, targetScore);
  if (scaledSum === null) throw new Error(`targetScore=${targetScore} không rơi đúng mốc điểm nguyên nào (scaledTotal=${plan.scaledTotal}) - không nên xảy ra sau prescan.`);
  const correctIndices = plan.correctIndicesForScaledSum(scaledSum);
  if (!correctIndices) throw new Error(`targetScore=${targetScore} không khả thi (scaledSum=${scaledSum}) - không nên xảy ra sau prescan.`);
  return correctIndices;
}

/** ===================== [ASSIGN-PRESCAN] chọn 1 candidate khả thi cho ĐÚNG 1 target score =====================
 * KHÁC bản gốc (pickCandidateAchievingBothScores): chỉ cần achievableScores chứa TARGET_SCORE -
 * không cần khả thi cho 1 target thứ 2 (không có lượt "Làm lại"). */
async function pickCandidateAchievingScore(pool, { maxAttempts }) {
  const distinctByName = [...new Map(pool.map((c) => [c.itemName, c])).values()];
  log(`  [DISCOVERY] distinct itemName sau dedupe: ${distinctByName.length}`);
  const order = shuffle(distinctByName);
  const attempts = [];
  for (let i = 0; i < order.length && attempts.length < maxAttempts; i++) {
    const cand = order[i];
    let questions = null;
    let reason = null;
    try {
      const examData = await parseQuestionsFromExamPage(cand.examId);
      questions = normalizeQuestions(examData);
    } catch (err) {
      reason = err.message;
    }
    if (!questions) {
      attempts.push({ itemName: cand.itemName, ok: false, reason: reason ?? "parseQuestionsFromExamPage lỗi." });
      log(`  [PRESCAN] "${cand.itemName}": loại (${attempts[attempts.length - 1].reason})`);
      continue;
    }
    if (!isTextChoiceCompatible(questions)) {
      attempts.push({ itemName: cand.itemName, ok: false, reason: "UNSUPPORTED_TYPE_OR_MISSING_CORRECT_ANSWER (SPEAK/CONNECT/DRAG_DROP/...)" });
      log(`  [PRESCAN] "${cand.itemName}": loại (${attempts[attempts.length - 1].reason})`);
      continue;
    }
    const plan = buildScoringPlan(questions);
    if (!plan) {
      attempts.push({ itemName: cand.itemName, ok: false, reason: "Tổng point CMS = 0." });
      log(`  [PRESCAN] "${cand.itemName}": loại (tổng point CMS = 0)`);
      continue;
    }
    const achievableScores = achievableScoresList(plan.scaledTotal, plan.achievableScaledSums);
    const scaledSum = scaledSumForScore(plan.scaledTotal, TARGET_SCORE);
    const hasTarget = scaledSum !== null && plan.correctIndicesForScaledSum(scaledSum) != null;
    if (!hasTarget) {
      attempts.push({ itemName: cand.itemName, ok: false, reason: `achievableScores=[${achievableScores.join(", ")}] thiếu ${TARGET_SCORE}` });
      log(`  [PRESCAN] "${cand.itemName}": loại (${attempts[attempts.length - 1].reason})`);
      continue;
    }
    attempts.push({ itemName: cand.itemName, ok: true, achievableScores, totalScoredItems: questions.length });
    log(`  [PRESCAN] "${cand.itemName}": PASS (achievableScores=[${achievableScores.join(", ")}], ${questions.length} scored items) - target ${TARGET_SCORE} khả thi.`);
    return { picked: cand, questions, attempts };
  }
  return { picked: null, questions: null, attempts };
}

function refreshExamSessionFromEnvCookie() {
  const examCookie = process.env.EXAM_COOKIE || ROOT_ENV.EXAM_COOKIE;
  if (!examCookie) {
    return { refreshed: false, reason: "EXAM_COOKIE không tồn tại trong .env - chạy get_tokens.sh trước." };
  }
  const session = { examOrigin: "https://exam.parrotedu.vn", cookieHeader: `Bearer=${examCookie}`, localStorage: {} };
  mkdirSync(dirname(EXAM_SESSION_PATH), { recursive: true });
  writeFileSync(EXAM_SESSION_PATH, JSON.stringify(session, null, 2), "utf8");
  return { refreshed: true };
}

/** ===================== PROFILE (KHÔNG switch - đúng ngữ nghĩa "profile hiện tại") ===================== */
async function verifyActiveProfileNoSwitch(bridge) {
  // FIX (2026-12-27, xác nhận thật qua hierarchy dump live): tab "Bài tập" đổi nhãn hiển thị thành
  // "Ôn tập" trên build app hiện tại (cùng chức năng - xem ghi chú đầy đủ trong
  // e2e-giaobai-profilehientai-diem3-lamlai-diem8.mjs#verifyActiveProfileNoSwitch). Chấp nhận cả 2
  // nhãn qua regex alternation.
  const login = await bridge.runSteps([
    { launchApp: { permissions: { all: "allow" } } },
    { extendedWaitUntil: { visible: { text: ".*(Đăng nhập|Vui học|Bài tập|Ôn tập|Báo cáo).*" }, timeout: 30000 } },
    {
      runFlow: {
        when: { visible: ".*(Chào mừng bạn đến với ParrotEdu!|Nhập số điện thoại).*" },
        commands: [
          { tapOn: { text: ".*(Nhập số điện thoại).*" } },
          { inputText: PHONE },
          "hideKeyboard",
          { tapOn: { text: "Đăng nhập" } },
          { extendedWaitUntil: { visible: { text: ".*(Xác thực OTP).*" }, timeout: 30000 } },
          { tapOn: { below: "Đổi số điện thoại", above: "Xác nhận" } },
          { inputText: OTP },
          "hideKeyboard",
          { runFlow: { when: { visible: ".*(Xác nhận).*" }, commands: [{ tapOn: { text: ".*(Xác nhận).*" } }] } },
          { extendedWaitUntil: { visible: { text: ".*(Vui học|Bài tập|Ôn tập|Báo cáo).*" }, timeout: 60000 } },
        ],
      },
    },
    { extendedWaitUntil: { visible: ".*(Vui học|Bài tập|Ôn tập|Báo cáo).*", timeout: 30000 } },
    { tapOn: { text: ".*(Bài tập|Ôn tập).*" } },
    { extendedWaitUntil: { visible: { text: ".*(Bài tập về nhà|Bài tập nâng cao|Ôn tập cơ bản|Ôn tập nâng cao|Bạn không có bài tập nào đang chờ|2 tuần gần nhất|1 tháng gần nhất).*" }, timeout: 30000 } },
  ]);
  if (!login.success) throw new Error(`Không mở được tab "Bài tập"/"Ôn tập": ${login.error}`);

  const tree = await bridge.hierarchy();
  function collectAllTexts(node, acc = []) {
    const t = node?.attributes?.text;
    if (typeof t === "string" && t.trim()) acc.push(t.trim());
    for (const c of node?.children ?? []) collectAllTexts(c, acc);
    return acc;
  }
  const texts = collectAllTexts(tree);
  const pattern = new RegExp(`.*(${PROFILE_NAME.replace(/[.*+?^()|[\]\\]/g, (m) => "\\" + m)}).*`);
  const active = texts.some((t) => pattern.test(t));
  return { active, texts };
}

function finish(result) {
  mkdirSync(dirname(OUTPUT_FILE), { recursive: true });
  writeFileSync(OUTPUT_FILE, JSON.stringify(result, null, 2), "utf8");
  return result;
}

function printReport(r) {
  const e = r.evidence ?? {};
  log(`\n[PROFILE]`);
  log(`profile=${PROFILE_NAME} (không switch - đúng "hồ sơ hiện tại")`);
  log(`profile_active_confirmed=${e.profileActive ? "YES" : "NO"}`);
  log(`\n[ASSIGN]`);
  log(`class=${TARGET_CLASS_NAME}`);
  log(`item=${e.picked?.itemName ?? "-"}`);
  log(`room_id=${e.roomId ?? "-"}`);
  log(`total_scored_items=${e.totalScoredItems ?? "-"}`);
  log(`\n[ATTEMPT] (1 lần duy nhất - không retake)`);
  log(`target_score=${TARGET_SCORE}`);
  log(`actual_score=${e.attempt?.actualScore ?? "-"}`);
  log(`correct=${e.attempt?.correct ?? "-"}`);
  log(`matched=${e.attempt?.matched ? "YES" : "NO"}`);
  log(`\n[CLOSE_RESULT]`);
  log(`landed_homework_screen=${e.closedToList ? "YES" : "NO"}`);
  log(`\n[PERFORMANCE]`);
  log(`duration=${e.totalDurationSeconds != null ? `${e.totalDurationSeconds.toFixed(1)}s` : "-"}`);
  log(`\n[OVERALL]`);
  log(r.status);
  log(`\n[ROOT_CAUSE]`);
  log(r.status === "PASS" ? "-" : (r.error ?? r.phase ?? "-"));
}

async function answerAllQuestions(bridge, exam, questions, correctIndices) {
  const wantCorrectMap = buildWeightedWantCorrectPlan(questions, correctIndices);
  const answeredIds = new Set();
  const answerLog = [];
  let carryTree = null;
  let lastOutcome = null;
  while (answeredIds.size < questions.length) {
    const questionIndex = answeredIds.size + 1;
    const pool = questions.filter((q) => !answeredIds.has(q.id));
    const matchResult = await findMatchingQuestion(bridge, pool, carryTree, questionIndex);
    if (matchResult.status !== "MATCHED") {
      const outcomeLabel = matchResult.status === "AMBIGUOUS" ? "AMBIGUOUS_MATCH" : "NO_MATCH";
      return {
        ok: false,
        reason:
          matchResult.status === "AMBIGUOUS"
            ? `AMBIGUOUS_MATCH ở câu ${questionIndex}: ${matchResult.diagnostic.contentEvidence?.candidates?.length ?? "?"} candidate CMS cùng khớp đủ answer-set - không tự chọn. (${matchResult.diagnostic.diagnosticReason ?? ""})`
            : `NO_MATCH ở câu ${questionIndex} (còn ${pool.length} câu): không có candidate CMS nào khớp đủ đáp án đang hiển thị.`,
        outcomeLabel,
        answerLog,
      };
    }
    const matched = matchResult.question;
    const isLast = answeredIds.size === questions.length - 1;
    const wantCorrect = wantCorrectMap.get(matched.id);
    const outcome = await exam.answerCurrentQuestionOneShot(matched, {
      wantCorrect,
      resultLabel: isLast ? "e2e_giaobai_profile_single_result_screen" : null,
      snapshot: matched._snapshot ?? null,
    });
    if (!outcome.supported) {
      return { ok: false, reason: `Handler không hỗ trợ câu "${matched.question}" (id=${matched.id}): ${outcome.reason}`, outcomeLabel: "BLOCKED_MISSING_EXERCISE_HANDLER", answerLog };
    }
    lastOutcome = outcome;
    carryTree = outcome.finalTree ?? null;
    answeredIds.add(matched.id);
    answerLog.push({ id: matched.id, question: matched.question, wantCorrect, isTargetCorrect: outcome.isTargetCorrect });
    log(`    Câu ${answeredIds.size}/${questions.length}: nhắm ${wantCorrect ? "ĐÚNG" : "SAI"}, isTargetCorrect=${outcome.isTargetCorrect}`);
  }
  return { ok: true, lastOutcome, answerLog };
}

async function main() {
  if (!APP_ID) throw new Error("Thiếu APP_ID - kiểm tra .env.");
  if (!PHONE || !OTP) throw new Error("Thiếu PHONE/OTP - kiểm tra test_data/accounts.env.");
  if (Number.isNaN(TARGET_SCORE) || TARGET_SCORE <= 2 || TARGET_SCORE > 10) {
    throw new Error(`TARGET_SCORE=${process.env.TARGET_SCORE} phải > 2 và <= 10 (yêu cầu "điểm >2").`);
  }

  const overallStart = Date.now();
  const evidence = {};

  log(`[0] Refresh EXAM_COOKIE session (automation/.cache/exam_session.json)...`);
  const examSessionResult = refreshExamSessionFromEnvCookie();
  if (!examSessionResult.refreshed) {
    return finish({ status: "BLOCKED", phase: "EXAM_SESSION_REFRESH", error: examSessionResult.reason, evidence });
  }
  log(`  [PASS] exam_session.json đã ghi.`);

  // ===== [1] ASSIGN (Web GV, Playwright) =====
  log(`[1] Quét cây assignment eligible thật của lớp "${TARGET_CLASS_NAME}" (kèm resolve class_id)...`);
  const { eligibleTree, classId, stats } = await fetchEligibleAssignmentTree(TARGET_CLASS_NAME);
  log(`  [PASS] class_id=${classId}`);
  log(`  [EXERCISE_DISCOVERY] total items: ${stats.totalItems} | items with exam: ${stats.itemsWithExam} | items without exam: ${stats.itemsWithoutExam}`);
  const pool = flattenNonSpeak(eligibleTree);
  if (pool.length === 0) {
    return finish({ status: "BLOCKED", phase: "ASSIGN_PRESCAN", error: `Lớp "${TARGET_CLASS_NAME}" không có item eligible non-SPEAK nào.`, evidence });
  }

  log(`[1] Prescan candidate mà target=${TARGET_SCORE} khả thi (budget ${MAX_CANDIDATE_PRESCAN_ATTEMPTS})...`);
  const { picked, questions: prescanQuestions, attempts } = await pickCandidateAchievingScore(pool, { maxAttempts: MAX_CANDIDATE_PRESCAN_ATTEMPTS });
  evidence.prescanAttempts = attempts.length;
  if (!picked) {
    return finish({
      status: "BLOCKED",
      phase: "ASSIGN_PRESCAN",
      error: `Đã thử ${attempts.length}/${pool.length} candidate - không candidate nào vừa text-choice-compatible vừa đạt được target score (${TARGET_SCORE}) trên room đó.`,
      evidence,
    });
  }
  evidence.picked = { itemName: picked.itemName, unitName: picked.unitName, lessonName: picked.lessonName };
  log(`  [PASS] Chọn "${picked.itemName}" (unit=${picked.unitName}, lesson=${picked.lessonName}).`);

  const dueDateDdMmYyyy = addDaysDdMmYyyy(ASSIGN_DUE_DATE_DAYS_AHEAD);
  log(`[1] Giao bài "${picked.itemName}" cho lớp "${TARGET_CLASS_NAME}", hạn nộp ${dueDateDdMmYyyy}...`);
  const assignResult = await assignHomeworkFlow({
    primaryClass: TARGET_CLASS_NAME,
    dueDate: dueDateDdMmYyyy,
    unitName: picked.unitName,
    lessonName: picked.lessonTag,
    homeworkItemId: picked.itemId,
    homeworkItemName: picked.itemName,
    headless: true,
  });
  evidence.assignResult = { status: assignResult.status, steps: assignResult.steps?.map((s) => ({ name: s.name, status: s.status })) };
  if (assignResult.status !== "PASS") {
    return finish({ status: "FAIL", phase: "ASSIGN", error: `assignHomeworkFlow() FAIL: ${assignResult.error}`, evidence });
  }
  log(`  [PASS] Đã giao bài qua Web GV.`);

  log(`[1] Resolve room_id thật của bài vừa giao (lessonItemId=${picked.itemId})...`);
  const room = await findRoomIdByLessonItem({ lessonItemId: picked.itemId, classId, endTimeDatePrefix: toIsoDatePrefix(dueDateDdMmYyyy) });
  evidence.roomId = room.id;
  log(`  [PASS] room_id=${room.id}`);

  log(`[1] Resolve câu hỏi/đáp án thật qua CMS cho room_id=${room.id} (xác nhận lại, không dùng thẳng prescan)...`);
  const resolved = await resolveHomeworkExamQuestionsForRoomId(room.id);
  if (resolved.status !== "RESOLVED") {
    return finish({ status: "BLOCKED", phase: "RESOLVE_QUESTIONS", error: `resolveHomeworkExamQuestionsForRoomId status=${resolved.status}: ${resolved.reason}`, evidence });
  }
  const swapAnswer = resolved.roomDetails?.room?.exams?.[0]?.is_swap_answer ?? null;
  const swapQuestion = resolved.roomDetails?.room?.exams?.[0]?.is_swap_question ?? null;
  if (swapAnswer || swapQuestion) {
    return finish({ status: "BLOCKED", phase: "RESOLVE_QUESTIONS", error: `is_swap_answer=${swapAnswer}/is_swap_question=${swapQuestion} - không tin tưởng đáp án.`, evidence });
  }
  const QUESTIONS = resolved.questions;
  evidence.totalScoredItems = QUESTIONS.length;
  log(`  [PASS] ${QUESTIONS.length} scored items resolved từ CMS.`);

  const correctIndices = correctIndicesForExactScore(QUESTIONS, TARGET_SCORE);
  log(`  [PASS] targetScore=${TARGET_SCORE} cần đúng ${correctIndices.size}/${QUESTIONS.length} item.`);

  // ===== [2] DEVICE (Maestro MCP bridge) =====
  const bridge = new MaestroMcpBridge({ appId: APP_ID, deviceId: MAESTRO_DEVICE });
  await bridge.start();
  const exam = new HomeworkExamEngine(bridge);
  let bridgeStopped = false;

  try {
    log(`[2] Xác nhận hồ sơ "${PROFILE_NAME}" đang active (KHÔNG switch)...`);
    const profileCheck = await verifyActiveProfileNoSwitch(bridge);
    evidence.profileActive = profileCheck.active;
    if (!profileCheck.active) {
      return finish({
        status: "BLOCKED",
        phase: "PROFILE_CHECK",
        error: `Hồ sơ đang active KHÔNG khớp "${PROFILE_NAME}" - script này KHÔNG tự chuyển hồ sơ (đúng ngữ nghĩa "profile hiện tại"). Texts đọc được: ${JSON.stringify(profileCheck.texts.slice(0, 10))}`,
        evidence,
      });
    }
    log(`  [PASS] Hồ sơ "${PROFILE_NAME}" xác nhận đang active.`);

    const dueDateDM = toDM(dueDateDdMmYyyy);
    log(`[2] Mở bài "${picked.itemName}" (hạn nộp ${dueDateDM}) qua locateOpenAndVerifyAssignment() (identity-based: content-fingerprint khớp room.id=${room.id})...`);
    const opened = await locateOpenAndVerifyAssignment(bridge, { title: picked.itemName, dueDateDM, questions: QUESTIONS });
    if (!opened.ok) {
      return finish({
        status: "FAIL",
        phase: "OPEN_ASSIGNMENT",
        error: `Mở bài vừa giao thất bại (status=${opened.status}): ${opened.diagnostics ?? ""}`,
        evidence: { ...evidence, openTriedLog: opened.triedLog },
      });
    }
    log(`  [PASS] Đã vào màn Doing - verified content-fingerprint khớp room.id=${room.id} (matchedQuestionId=${opened.matched?.id}).`);

    // ===== [3] LÀM BÀI DUY NHẤT MỘT LẦN - target TARGET_SCORE (KHÔNG retake) =====
    log(`[3] Trả lời ${QUESTIONS.length} câu, nhắm điểm ${TARGET_SCORE} (1 lần duy nhất)...`);
    const answer = await answerAllQuestions(bridge, exam, QUESTIONS, correctIndices);
    if (!answer.ok) {
      return finish({ status: answer.outcomeLabel === "BLOCKED_MISSING_EXERCISE_HANDLER" ? "BLOCKED" : "FAIL", phase: "ATTEMPT_ANSWER", error: answer.reason, evidence: { ...evidence, answerLog: answer.answerLog } });
    }
    const finalTree = answer.lastOutcome?.finalTree ?? null;
    if (!exam.isResultScreen(finalTree)) {
      return finish({ status: "FAIL", phase: "ATTEMPT_RESULT", error: "Không thấy màn Kết quả sau khi trả lời hết câu.", evidence });
    }
    const result = exam.readResult(finalTree);
    const actualScore = result.score === null ? null : Number(result.score);
    const matched = actualScore !== null && !Number.isNaN(actualScore) && Math.abs(actualScore - TARGET_SCORE) < 1e-6;
    evidence.attempt = { targetScore: TARGET_SCORE, actualScore, correct: result.correct, matched };
    log(`  TARGET=${TARGET_SCORE} ĐIỂM THẬT=${result.score} CHÍNH XÁC=${result.correct}`);
    if (!matched) {
      return finish({ status: "FAIL", phase: "ATTEMPT_SCORE_VERIFY", error: `Điểm thật ${actualScore} KHÁC target ${TARGET_SCORE}.`, evidence });
    }
    if (!(actualScore > 2)) {
      return finish({ status: "FAIL", phase: "ATTEMPT_SCORE_VERIFY", error: `Điểm thật ${actualScore} KHÔNG > 2.`, evidence });
    }

    // ===== [4] Đóng màn Kết quả - về danh sách Bài tập - DỪNG, KHÔNG retake =====
    log(`[4] Đóng màn Kết quả, về lại danh sách Bài tập (KHÔNG làm lại)...`);
    const closeResult = await bridge.runSteps([
      { runFlow: { when: { visible: "Hoàn thành" }, commands: [{ tapOn: { text: ".*(Hoàn thành).*" } }] } },
      { runFlow: { when: { visible: "Tiếp theo" }, commands: [{ tapOn: { id: "exercise_result_close_button" } }] } },
      { extendedWaitUntil: { visible: { id: "homework_screen" }, timeout: 30000 } },
    ]);
    evidence.closedToList = closeResult.success;
    if (!closeResult.success) {
      return finish({ status: "FAIL", phase: "CLOSE_RESULT", error: `Không quay lại homework_screen sau khi làm bài: ${closeResult.error}`, evidence });
    }
    log(`  [PASS] Đã đóng màn Kết quả, về lại danh sách Bài tập.`);

    evidence.totalDurationSeconds = (Date.now() - overallStart) / 1000;
    return finish({ status: "PASS", evidence });
  } catch (err) {
    return finish({ status: "ERROR", error: err.message, stack: err.stack, evidence });
  } finally {
    if (!bridgeStopped) {
      await bridge.stop();
      log("[MCP] Đã dừng tiến trình `maestro mcp`.");
    }
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main()
    .then((result) => {
      printReport(result);
      log(`\nĐã ghi report ra ${OUTPUT_FILE}`);
      process.exit(result.status === "PASS" ? 0 : result.status === "BLOCKED" ? 3 : 1);
    })
    .catch((err) => {
      console.error("\n[e2e-giaobai-profilehientai-diem-single] Dừng lại vì lỗi ngoài dự kiến:\n", err);
      finish({ status: "ERROR", error: err.message, stack: err.stack });
      process.exit(2);
    });
}
