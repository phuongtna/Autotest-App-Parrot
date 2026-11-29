#!/usr/bin/env node
import { writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { config } from "../src/config.js";
import { MaestroMcpBridge } from "../bridge/maestroMcpBridge.js";
import { NavigationEngine } from "../navigation/navigationEngine.js";
import { pickRandomExerciseWithRetry } from "../discovery/cli.js";
import { getEntityId, getEntityName } from "../discovery/entityId.js";
import { resetToVuiHocHome } from "./runVuiHocRandomExercise.mjs";
import { resolveVuiHocExamQuestions } from "./vuihocQuestionResolver.js";
import { captureScreenshotViaAdb } from "./vuiHocExamRunner.js";
import { runScenarioExam } from "./runVuiHocScenarioMatrix.mjs";
import { resolveSortTargetOrder } from "./vuiHocSortHandler.js";
import { buildWrongSortTargetOrder, buildWrongDragDropValues } from "./vuiHocWrongAnswers.js";
import { resolveDragDropCorrectValues } from "../bai_tap/navigation/homeworkExamEngine.js";
import { isSupportedQuestion } from "./vuiHocQuestionMatcher.js";

/**
 * "Random Vui học Exercise, điểm trong khoảng mục tiêu": TÁI SỬ DỤNG TOÀN BỘ 3 khối đã có sẵn,
 * KHÔNG viết lại bất kỳ state machine nào:
 *   - `discovery/cli.js#pickRandomExerciseWithRetry()` + `runVuiHocRandomExercise.mjs#resetToVuiHocHome()`
 *     - CHÍNH XÁC cơ chế random CMS (Book SELF_LEARN/Unit published/Lesson/Exercise, nhóm lồng
 *     nhau qua groupPath) + reset-về-tab-gốc-khi-navigate-fail đã verify nhiều vòng trong
 *     runVuiHocRandomExercise.mjs - export thêm (không đổi hành vi file đó).
 *   - `navigation/navigationEngine.js#NavigationEngine` - điều hướng trên thiết bị, dùng y nguyên.
 *   - `vui_hoc/runVuiHocScenarioMatrix.mjs#runScenarioExam()` - vòng lặp trả lời theo
 *     scenario A (đúng)/B (sai->đúng, 50% điểm câu)/C (sai->sai, 0% điểm câu) đã verify qua
 *     self-learning-answering-baseline*.md (xem file đó: max=10, trọng số câu=10/N theo
 *     `metadata.point`, Correct=100%, Wrong->Correct=50%, Wrong->Wrong=0%, CONNECT luôn full điểm
 *     khi xong - KHÔNG có đường "sai" cho CONNECT) - TÁCH RA từ `main()` của file đó riêng cho mục
 *     đích này, không viết lại.
 *
 * FILE NÀY CHỈ THÊM: `planScenarioMap()` - chọn ngẫu nhiên 1 điểm mục tiêu trong
 * [TARGET_SCORE_MIN, TARGET_SCORE_MAX] (mặc định 4-6, KHÔNG hardcode - random mỗi lần chạy, đúng
 * chuẩn "never hardcode score/exercise"), rồi gán Scenario cho từng câu (thứ tự ngẫu nhiên) để
 * tổng điểm hạ dần từ 10 (mọi câu Scenario A) xuống đúng trong khoảng mục tiêu:
 *   - CONNECT: luôn ép Scenario A (không có cơ chế "sai" - xem baseline).
 *   - SORT: ép A nếu <2 đoạn (buildWrongSortTargetOrder() không suy ra được hoán vị sai an toàn).
 *   - DRAG_DROP: ép A nếu không suy ra được giá trị sai an toàn (1 ô trống, CMS answers[] không có
 *     distractor nào khác đáp án đúng).
 *   - CHOICE/FILL_WORD: luôn coi là hỗ trợ cả B/C (buildWrongChoiceAction() cần tree live nên
 *     không tiền-kiểm được, nhưng theo baseline + mọi lần live-test, CHOICE luôn có sẵn >=1 lựa
 *     chọn sai; buildWrongFillWordValues() luôn trả về giá trị sai hợp lệ, không bao giờ null).
 * Nếu tập câu của 1 Exercise không đủ "linh hoạt" để hạ điểm vào đúng khoảng mục tiêu (vd toàn bộ
 * là CONNECT, hoặc quá ít câu trong khi trọng số/câu quá lớn) - COI LÀ NGÕ CỤT GIỐNG `NAVIGATE
 * FAIL`, random lại Exercise khác (tái sử dụng `resetToVuiHocHome()` + retry loop), KHÔNG cố
 * "ép" sai trên CONNECT (sẽ làm bài kẹt vô hạn - xem baseline).
 *
 * GIẢ ĐỊNH: thiết bị Android thật đang kết nối, app đã mở, ĐÃ đăng nhập sẵn (profile/lớp hiện tại
 * giữ nguyên, KHÔNG tự switch profile - xem memory feedback_keep_active_profile_for_giao_bai).
 *
 * Chạy (random): node automation/vui_hoc/runVuiHocRandomTargetScore.mjs --min-score 6 --max-score 8
 *       (tuỳ chọn: --max-navigate-attempts 8; vẫn hỗ trợ TARGET_SCORE_MIN/TARGET_SCORE_MAX/
 *       MAX_NAVIGATE_ATTEMPTS qua env var như cũ - CLI args được ưu tiên hơn nếu truyền cả 2.
 *       Không truyền gì cả -> mặc định đã thống nhất [4, 6], KHÔNG tự ý đặt range cố định khác)
 * Chạy (bài CỤ THỂ + target score): BOOK_NAME="Khối 9" UNIT_NAME="..." LESSON_NAME="..." \
 *       EXERCISE_NAME="..." node automation/vui_hoc/runVuiHocRandomTargetScore.mjs --min-score 8 --max-score 8
 *       (khi đủ cả 4 biến BOOK_NAME/UNIT_NAME/LESSON_NAME/EXERCISE_NAME - KHÔNG random, 1 lượt duy
 *       nhất, KHÔNG dùng groupPath - xem resolveSpecificVuiHocExercise())
 *
 * 2026-11-29 - thêm `--min-score`/`--max-score` (CLI args thật, đọc tại runtime - xem
 * parseArgs()/resolveTargetRange() bên dưới) - KHÔNG hardcode khoảng điểm ở BẤT KỲ đâu trong
 * engine/resolver/answer-strategy/random-runner (chỉ main() đọc 1 lần rồi truyền xuống). Validate
 * min<=max và nằm trong thang điểm thật của app (0-10, xác nhận qua E2E - xem
 * self-learning-answering-baseline*.md: max=10, trọng số câu=10/N theo metadata.point).
 */

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUTPUT_DIR = join(__dirname, "..", "output");
const RESULT_FILE = join(OUTPUT_DIR, "vuihoc_random_target_score_run_result.json");

function nowNs() {
  return process.hrtime.bigint();
}
function secondsSince(startNs) {
  return Number(nowNs() - startNs) / 1e9;
}
function log(...args) {
  console.log(...args);
}
function safeGetId(entity) {
  try {
    return getEntityId(entity);
  } catch {
    return undefined;
  }
}
function toRef(entity) {
  return { id: safeGetId(entity), name: getEntityName(entity) };
}
function randomInRange(min, max) {
  return min + Math.random() * (max - min);
}
function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Thang điểm THẬT của app (0-10) - KHÔNG phải số tuỳ đoán, xác nhận qua nhiều lượt E2E thật (vd
// BASELINE_vuihoc_20of20_20261129_161800.json: "ĐIỂM SỐ 10") + planScenarioMap() bên dưới (mọi
// Exercise luôn tính trên thang 10 điểm, bất kể số câu).
const VALID_SCORE_MIN = 0;
const VALID_SCORE_MAX = 10;

const USAGE = `Usage:
  node automation/vui_hoc/runVuiHocRandomTargetScore.mjs --min-score <N> --max-score <N> [options]

Options:
  --min-score <N>   Điểm thấp nhất chấp nhận được (${VALID_SCORE_MIN}-${VALID_SCORE_MAX}). Không truyền -> mặc định 4 (hoặc TARGET_SCORE_MIN).
  --max-score <N>   Điểm cao nhất chấp nhận được (${VALID_SCORE_MIN}-${VALID_SCORE_MAX}). Không truyền -> mặc định 6 (hoặc TARGET_SCORE_MAX).
  --max-navigate-attempts <N>   Số lần random+navigate thử lại tối đa (mặc định 8, hoặc MAX_NAVIGATE_ATTEMPTS).

Biến môi trường tương đương (vẫn được hỗ trợ - CLI args ưu tiên hơn nếu truyền cả 2):
  TARGET_SCORE_MIN, TARGET_SCORE_MAX, MAX_NAVIGATE_ATTEMPTS
  BOOK_NAME / UNIT_NAME / LESSON_NAME / EXERCISE_NAME  (chạy 1 bài CỤ THỂ thay vì random)

Ví dụ:
  node automation/vui_hoc/runVuiHocRandomTargetScore.mjs --min-score 6 --max-score 8
  node automation/vui_hoc/runVuiHocRandomTargetScore.mjs --min-score 8 --max-score 10
  node automation/vui_hoc/runVuiHocRandomTargetScore.mjs --min-score 10 --max-score 10`;

/** Parser CLI args tối giản (--flag=value hoặc --flag value) - KHÔNG thêm dependency cho vài dòng
 * này (repo chưa có lib parse argv nào). */
function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const m = /^--([a-zA-Z0-9-]+)(?:=(.*))?$/.exec(argv[i]);
    if (!m) continue;
    const [, key, inlineValue] = m;
    if (inlineValue !== undefined) {
      out[key] = inlineValue;
    } else if (argv[i + 1] !== undefined && !/^--/.test(argv[i + 1])) {
      out[key] = argv[i + 1];
      i++;
    } else {
      out[key] = "true";
    }
  }
  return out;
}

function printUsageAndExit(message) {
  console.error(`[runVuiHocRandomTargetScore] LỖI: ${message}\n`);
  console.error(USAGE);
  process.exit(1);
}

/**
 * Đọc khoảng điểm mục tiêu TẠI RUNTIME (CLI args > env var > default đã thống nhất) - ĐÂY LÀ NƠI
 * DUY NHẤT trong file này (và toàn bộ engine/resolver/answer-strategy phía dưới) biết tới
 * targetLow/targetHigh dạng SỐ CỤ THỂ; mọi hàm khác (planScenarioMap, runScenarioExam...) chỉ
 * nhận tham số, không tự đặt giá trị. Validate min<=max và nằm trong thang điểm thật
 * [VALID_SCORE_MIN, VALID_SCORE_MAX] - sai thì in usage + thoát (KHÔNG tự ý clamp/đoán).
 */
function resolveTargetRange(cliArgs) {
  const minRaw = cliArgs["min-score"] ?? process.env.TARGET_SCORE_MIN;
  const maxRaw = cliArgs["max-score"] ?? process.env.TARGET_SCORE_MAX;
  const source = cliArgs["min-score"] !== undefined || cliArgs["max-score"] !== undefined ? "CLI args" : minRaw !== undefined || maxRaw !== undefined ? "env var" : "mặc định project";

  if (minRaw === undefined && maxRaw === undefined) {
    log(`[TargetScore] Không truyền --min-score/--max-score (hoặc TARGET_SCORE_MIN/MAX) - dùng mặc định đã thống nhất trong project: [4, 6].`);
  }
  const targetLow = Number(minRaw ?? 4);
  const targetHigh = Number(maxRaw ?? 6);

  if (!Number.isFinite(targetLow) || !Number.isFinite(targetHigh)) {
    printUsageAndExit(`--min-score/--max-score phải là số hợp lệ (nhận được: min="${minRaw}", max="${maxRaw}").`);
  }
  if (targetLow > targetHigh) {
    printUsageAndExit(`--min-score (${targetLow}) phải <= --max-score (${targetHigh}).`);
  }
  if (targetLow < VALID_SCORE_MIN || targetHigh > VALID_SCORE_MAX) {
    printUsageAndExit(`Khoảng điểm phải nằm trong thang điểm hợp lệ [${VALID_SCORE_MIN}, ${VALID_SCORE_MAX}] (nhận được: [${targetLow}, ${targetHigh}]).`);
  }
  log(`[TargetScore] Khoảng điểm mục tiêu (nguồn: ${source}): [${targetLow}, ${targetHigh}]`);
  return { targetLow, targetHigh };
}

/** Type CMS KHÔNG có cơ chế trả lời SAI có kiểm soát (vd SPEAK - theo
 * project_exercise_types_scoring_capability.md: Speaking không đăng ký được điểm qua automation,
 * KHÔNG phải do engine thiếu handler UI type tương ứng) HOẶC type lạ/shape bất thường matcher chưa
 * hỗ trợ (vd "DRAG_DROP_V2" - BUG THẬT đã gặp 2026-10-20 live-test: answers[]=mảng object giống
 * CHOICE nhưng matcher không nhận diện type này ở bất kỳ đâu -> MATCH_ERROR giữa chừng bài) - coi
 * nguyên Exercise là ngõ cụt, random lại cái khác, KHÔNG cố trả lời/ép scenario cho dạng này.
 * Dùng chung ĐÚNG 1 registry với matcher thật (vuiHocQuestionMatcher.js#isSupportedQuestion) -
 * KHÔNG duy trì allowlist riêng ở đây (từng gây bug: allowlist cũ thiếu TRUE_FALSE dù matcher/engine
 * đã hỗ trợ qua đường CHOICE, xem comment tại registry). */
function hasUnsupportedQuestionType(questions) {
  return questions.some((q) => !isSupportedQuestion(q));
}

/**
 * Gán Scenario A/B/C cho từng câu để tổng điểm (giảm dần từ 10 = mọi câu A) hạ vào đúng
 * [targetLow, targetHigh]. Trả về `feasible: false` nếu KHÔNG đủ câu "sabotage được" để hạ điểm
 * vào khoảng (hoặc Exercise có type không hỗ trợ, vd SPEAK) - caller phải random Exercise khác,
 * không được chạy tiếp với kết quả ngoài khoảng/kẹt màn.
 */
function planScenarioMap(questions, targetLow, targetHigh) {
  if (hasUnsupportedQuestionType(questions)) {
    return { feasible: false, scenarioMap: {}, projectedScore: null, totalPoints: null, reason: "UNSUPPORTED_QUESTION_TYPE" };
  }
  const scenarioMap = {};
  const assignable = [];
  for (const q of questions) {
    const point = Number(q.metadata?.point) || 0;
    if (q.type === "CONNECT") {
      scenarioMap[q.id] = "A";
      continue;
    }
    if (q.type === "SORT") {
      const order = resolveSortTargetOrder(q);
      const wrongOrder = order ? buildWrongSortTargetOrder(q) : null;
      if (!wrongOrder) {
        scenarioMap[q.id] = "A";
        continue;
      }
    }
    if (q.type === "DRAG_DROP") {
      const correct = resolveDragDropCorrectValues(q);
      const wrong = correct ? buildWrongDragDropValues(q, correct) : null;
      if (!wrong) {
        scenarioMap[q.id] = "A";
        continue;
      }
    }
    assignable.push({ id: q.id, point });
  }

  const totalPoints = questions.reduce((s, q) => s + (Number(q.metadata?.point) || 0), 0);
  let remaining = totalPoints;
  for (const q of shuffle(assignable)) {
    if (remaining <= targetHigh) {
      scenarioMap[q.id] = "A";
      continue;
    }
    const ifC = remaining - q.point;
    if (ifC >= targetLow) {
      scenarioMap[q.id] = "C";
      remaining = ifC;
      continue;
    }
    const ifB = remaining - 0.5 * q.point;
    if (ifB >= targetLow && ifB <= targetHigh) {
      scenarioMap[q.id] = "B";
      remaining = ifB;
      continue;
    }
    scenarioMap[q.id] = "A";
  }

  if (remaining < targetLow - 1e-9 || remaining > targetHigh + 1e-9) {
    return { feasible: false, scenarioMap, projectedScore: remaining, totalPoints };
  }
  return { feasible: true, scenarioMap, projectedScore: remaining, totalPoints };
}

/**
 * Chọn bài CỤ THỂ (không random) + target score, giống interface BOOK_NAME/UNIT_NAME/LESSON_NAME/
 * EXERCISE_NAME đã dùng ở runVuiHocExercise.mjs/runVuiHocScenarioMatrix.mjs - trả về CÙNG shape
 * với `pickRandomExerciseWithRetry()` để tái sử dụng NGUYÊN vòng lặp bên dưới (không viết lại).
 * `groupPath` lấy THẬT từ resolveVuiHocExamQuestions() (xem fix gốc trong vuihocQuestionResolver.js)
 * - hỗ trợ ĐÚNG cả Exercise lồng trong nhóm (vd "Thử thách"/"Trạm khởi hành"), không chỉ Exercise
 * phẳng.
 */
async function resolveSpecificVuiHocExercise({ bookName, unitName, lessonName, exerciseName }) {
  const { examId, examName, questions, book, unit, lesson, exercise, groupPath } = await resolveVuiHocExamQuestions({
    bookName,
    unitName,
    lessonName,
    exerciseName,
  });
  return {
    book,
    unit,
    lesson,
    exerciseItem: exercise,
    groupPath,
    exercise,
    examData: { examId, examName },
    questions,
  };
}

async function main() {
  const cliArgs = parseArgs(process.argv.slice(2));
  if (cliArgs.help !== undefined || cliArgs.h !== undefined) {
    console.log(USAGE);
    process.exit(0);
  }
  const { targetLow, targetHigh } = resolveTargetRange(cliArgs);
  const bookName = process.env.BOOK_NAME;
  const unitName = process.env.UNIT_NAME;
  const lessonName = process.env.LESSON_NAME;
  const exerciseName = process.env.EXERCISE_NAME;
  const isSpecificExercise = Boolean(bookName && unitName && lessonName && exerciseName);
  // Bài CỤ THỂ không có khái niệm "random lại bài khác" - CHỈ 1 lượt (navigate fail/plan infeasible
  // là kết quả thật cần báo cáo, không phải lý do thử bài khác).
  const maxNavigateAttemptsRaw = cliArgs["max-navigate-attempts"] ?? process.env.MAX_NAVIGATE_ATTEMPTS;
  const maxNavigateAttempts = isSpecificExercise ? 1 : Number(maxNavigateAttemptsRaw || 8);
  const targetScore = randomInRange(targetLow, targetHigh);
  const overallStart = nowNs();

  log(`[TargetScore] Điểm mục tiêu random trong [${targetLow}, ${targetHigh}]: ${targetScore.toFixed(2)}`);
  if (isSpecificExercise) {
    log(`[TargetScore] Bài CỤ THỂ: "${bookName}" > "${unitName}" > "${lessonName}" > "${exerciseName}"`);
  }

  // PERF (xem _scratch_perf_pilot_mcp.mjs - đo thật 435s vs 647-890s của MaestroBridge CLI-per-call):
  // 1 tiến trình `maestro mcp` DUY NHẤT sống xuyên suốt (navigate + trả lời) thay vì spawn/kill CLI
  // riêng cho mỗi lượt.
  const bridge = new MaestroMcpBridge({ appId: config.appId, deviceId: config.deviceId || undefined });
  await bridge.start();
  try {
  const nav = new NavigationEngine(bridge);

  let discoverInfo = null;
  let questions = null;
  let scenarioMap = null;
  let planInfo = null;
  let navigateError = null;
  const attempts = [];
  // "Không random lại bài đã bị loại trong cùng 1 session nếu không có lý do" (HARDEN spec mục
  // VI) - dedup theo examId, CHỈ áp dụng nhánh random (bài CỤ THỂ không có khái niệm random lại).
  const triedExamIds = new Set();

  log(`\n[TargetScore] Đưa thiết bị về tab gốc "Vui học"...`);
  await resetToVuiHocHome(bridge);

  for (let attempt = 1; attempt <= maxNavigateAttempts; attempt++) {
    log(
      isSpecificExercise
        ? `\n[DISCOVER] Resolving bài cụ thể qua CMS...`
        : `\n[DISCOVER] (lượt ${attempt}/${maxNavigateAttempts}) Random Book(SELF_LEARN) -> Unit -> Lesson -> Exercise qua CMS...`,
    );
    const discoverStart = nowNs();
    const { book, unit, lesson, exerciseItem, groupPath, exercise, examData, questions: pickedQuestions } = isSpecificExercise
      ? await resolveSpecificVuiHocExercise({ bookName, unitName, lessonName, exerciseName })
      : await pickRandomExerciseWithRetry();
    const discoverSeconds = secondsSince(discoverStart);

    if (!isSpecificExercise && triedExamIds.has(examData.examId)) {
      attempts.push({ attempt, examId: examData.examId, skipped: "DUPLICATE_CANDIDATE" });
      log(`[DISCOVER] Exam "${examData.examName}" (${examData.examId}) đã thử ở lượt trước - random lại, không lặp lại candidate này.`);
      continue;
    }
    triedExamIds.add(examData.examId);

    const navTarget = {
      book: toRef(book),
      unit: toRef(unit),
      lesson: toRef(lesson),
      groups: groupPath.map(toRef),
      exercise: toRef(exercise),
    };
    discoverInfo = {
      book: navTarget.book,
      unit: navTarget.unit,
      lesson: navTarget.lesson,
      groupPath: navTarget.groups,
      exerciseItem: toRef(exerciseItem),
      exercise: navTarget.exercise,
      examId: examData.examId,
      examName: examData.examName,
      totalQuestions: pickedQuestions.length,
      types: pickedQuestions.map((q) => q.type),
    };
    log(`[DISCOVER] "${navTarget.book.name}" > "${navTarget.unit.name}" > "${navTarget.lesson.name}"` + (navTarget.groups.length ? ` > [${navTarget.groups.map((g) => g.name).join(" > ")}]` : "") + ` > "${navTarget.exercise.name}"`);
    log(`[DISCOVER] Exam "${examData.examName}" (${examData.examId}) - ${pickedQuestions.length} câu: ${discoverInfo.types.join(", ")} (${discoverSeconds.toFixed(2)}s)`);

    const plan = planScenarioMap(pickedQuestions, targetLow, targetHigh);
    log(
      `[PLAN] feasible=${plan.feasible}` +
        (plan.feasible || plan.reason !== "UNSUPPORTED_QUESTION_TYPE" ? ` projectedScore=${plan.projectedScore?.toFixed(2)}/${plan.totalPoints?.toFixed(2)}` : ` reason=${plan.reason}`) +
        ` scenarioMap=${JSON.stringify(plan.scenarioMap)}`,
    );

    if (!plan.feasible) {
      attempts.push({ attempt, discoverInfo, plan, skipped: plan.reason || "PLAN_INFEASIBLE" });
      log(
        `[PLAN] KHÔNG dùng được Exercise này (${plan.reason || "không hạ được điểm vào khoảng mục tiêu"})` +
          (isSpecificExercise ? " - bài cụ thể này KHÔNG đủ linh hoạt để đạt target score, KHÔNG điều hướng." : " - random Exercise khác, KHÔNG điều hướng."),
      );
      continue;
    }

    log("\n[NAVIGATE] Điều hướng trên thiết bị vào đúng bài...");
    const navigateStart = nowNs();
    navigateError = null;
    try {
      await nav.navigateTo(navTarget);
    } catch (err) {
      navigateError = err.message;
    }
    const navigateSeconds = secondsSince(navigateStart);
    attempts.push({ attempt, discoverInfo, plan, navigateError, navigateSeconds });

    if (!navigateError) {
      questions = pickedQuestions;
      scenarioMap = plan.scenarioMap;
      planInfo = plan;
      log(`[NAVIGATE] Đã vào đúng bài (${navigateSeconds.toFixed(2)}s).`);
      mkdirSync(OUTPUT_DIR, { recursive: true });
      captureScreenshotViaAdb(config.deviceId || undefined, join(OUTPUT_DIR, `vuihoc_target_score_nav_done_${Date.now()}.png`));
      break;
    }

    log(`[NAVIGATE] FAIL (lượt ${attempt}/${maxNavigateAttempts}): ${navigateError}`);
    if (attempt < maxNavigateAttempts) {
      log(`[NAVIGATE] Đưa app về tab gốc "Vui học" trước khi random lại...`);
      await resetToVuiHocHome(bridge);
    }
  }

  if (!questions) {
    const summary = {
      targetScore,
      targetLow,
      targetHigh,
      stoppedReason: navigateError ? "NAVIGATE_FAILED" : "PLAN_INFEASIBLE_ALL_ATTEMPTS",
      attempts,
      finalResult: null,
      timings: { totalSeconds: secondsSince(overallStart) },
    };
    mkdirSync(OUTPUT_DIR, { recursive: true });
    writeFileSync(RESULT_FILE, JSON.stringify(summary, null, 2), "utf8");
    log(`\n[TargetScore] Đã hết ${maxNavigateAttempts} lượt, đều thất bại (random/navigate/plan). Kết quả ghi tại ${RESULT_FILE}`);
    process.exitCode = 1;
    return;
  }

  log(`\n[ANSWER] Trả lời ${questions.length} câu theo scenarioMap đã tính (mục tiêu ${targetScore.toFixed(2)})...`);
  const answerStart = nowNs();
  const { stoppedReason, finalResult, perQuestionResults } = await runScenarioExam({ bridge, questions, scenarioMap });
  const answerSeconds = secondsSince(answerStart);

  let resultScreenshotPath = null;
  if (stoppedReason === "COMPLETED") {
    mkdirSync(OUTPUT_DIR, { recursive: true });
    resultScreenshotPath = join(OUTPUT_DIR, `vuihoc_target_score_result_${Date.now()}.png`);
    captureScreenshotViaAdb(config.deviceId || undefined, resultScreenshotPath);
  }

  const inRange =
    finalResult?.score != null && !Number.isNaN(Number(finalResult.score)) ? Number(finalResult.score) >= targetLow && Number(finalResult.score) <= targetHigh : null;

  const summary = {
    targetScore,
    targetLow,
    targetHigh,
    discoverInfo,
    scenarioMap,
    planInfo,
    maxNavigateAttempts,
    stoppedReason,
    attempts,
    finalResult,
    inRange,
    resultScreenshotPath,
    perQuestionResults,
    timings: { answerSeconds, totalSeconds: secondsSince(overallStart) },
  };

  mkdirSync(OUTPUT_DIR, { recursive: true });
  writeFileSync(RESULT_FILE, JSON.stringify(summary, null, 2), "utf8");
  // PERF PROFILING (2026-11-29, Phase A - THUẦN ĐO ĐẠC): `bridge.callLog` (MaestroMcpBridge) đã tự
  // ghi {phase, type, seconds, ts} cho MỌI lượt runSteps()/hierarchy() thật - dump riêng ra file
  // MỚI (timestamp riêng, KHÔNG đụng RESULT_FILE/evidence baseline 20/20 đã backup) để phân tích
  // bottleneck theo đúng yêu cầu profiling (Phase A).
  const profilingPath = join(OUTPUT_DIR, `vuihoc_target_score_profiling_${Date.now()}.json`);
  if (typeof bridge.callLog !== "undefined") {
    writeFileSync(profilingPath, JSON.stringify({ callLog: bridge.callLog, perQuestionResults }, null, 2), "utf8");
    log(`[TargetScore] Profiling log ghi tại ${profilingPath}`);
  }
  log(`\n[TargetScore] Kết quả ghi tại ${RESULT_FILE}`);
  log(`[TargetScore] stoppedReason=${stoppedReason} ĐIỂM SỐ=${JSON.stringify(finalResult)} inRange(${targetLow}-${targetHigh})=${inRange}`);
  log(`[TargetScore] Screenshot màn Kết quả: ${resultScreenshotPath}`);
  log(`[TargetScore] Thời gian làm bài: ${answerSeconds.toFixed(2)}s, tổng: ${secondsSince(overallStart).toFixed(2)}s`);
  if (stoppedReason !== "COMPLETED" || inRange === false) process.exitCode = 1;
  } finally {
    await bridge.stop();
  }
}

main().catch((err) => {
  console.error("[runVuiHocRandomTargetScore] LỖI:", err);
  process.exit(1);
});
