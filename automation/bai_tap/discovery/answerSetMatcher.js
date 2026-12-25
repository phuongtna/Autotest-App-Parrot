/**
 * Answer-set + question-content matcher (SHARED, single source of truth).
 *
 * ===================== ROOT CAUSE (2026-08-28) =====================
 * `findMatchingQuestion()` tồn tại độc lập, copy-paste, trong 9 file khác nhau trong repo (grep
 * `function findMatchingQuestion` để xác nhận danh sách hiện tại). Bản "đã vá" (full answer-set
 * match, port từ `pro_lamlai_target_score.mjs` ngày 2026-08-25 - xem
 * project_teacher_materials_examid_order_mismatch.md) chỉ yêu cầu answer-set của 1 candidate KHỚP
 * ĐỦ với tập đáp án đang hiển thị trên màn hình - đây là điều kiện CẦN nhưng KHÔNG ĐỦ khi 1 exercise
 * có NHIỀU câu hỏi khác nhau dùng chung 1 bộ đáp án ("word-bank" style - vd 4 câu điền từ vào chỗ
 * trống cùng dùng 4 từ "cycling/flying a kite/playing badminton/playing volleyball", đã xác nhận
 * live 2 lần độc lập, xem project_teacher_materials_examid_order_mismatch.md) - answer-set không đủ
 * để biết ĐÚNG câu nào trong 4 câu đó đang hiển thị, nên bản vá cũ chỉ có thể trả AMBIGUOUS và dừng
 * (an toàn, nhưng chặn cả những case đáng lẽ PHÂN BIỆT ĐƯỢC nếu so thêm nội dung câu hỏi).
 *
 * FIX: khi có >1 candidate cùng khớp đủ answer-set, so thêm NỘI DUNG câu hỏi/đoạn văn dẫn đề
 * (`question.question` - đã strip HTML qua `questionModel.js`, gồm cả passage nếu câu hỏi loại
 * DRAG_DROP/fill-in-the-blank) với TOÀN BỘ text đang hiển thị trên màn hình (không neo theo 1 dòng
 * cụ thể - passage dài có thể trải nhiều text node). Answer-set vẫn là điều kiện CẦN (lọc trước,
 * không đổi); nội dung câu hỏi là tín hiệu để CHỌN ĐÚNG 1 trong số candidate đã qua vòng lọc đó.
 *
 * KHÔNG đoán khi không đủ tin cậy: nếu winner không đủ ngưỡng coverage tối thiểu, hoặc không bỏ xa
 * candidate đứng thứ 2 đủ margin, vẫn trả AMBIGUOUS - không first-fit, không hạ ngưỡng để "cho qua".
 */

import { decideAnswerAction } from "../navigation/homeworkExamEngine.js";
import { detectQuestionType } from "./questionTypeDetector.js";
import { collectByScrollingIfNeeded } from "../../bridge/scrollUntilVisible.js";

function stripHtmlLite(value) {
  return String(value ?? "").replace(/<[^>]*>/g, " ");
}

export function normalizeAnswerText(s) {
  return String(s ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

export function buildNormalizedVisibleSet(texts) {
  const set = new Set();
  for (const t of texts) set.add(normalizeAnswerText(t));
  return set;
}

/** Answer-set ĐẦY ĐỦ (không phải first-fit) - GIỮ NGUYÊN hành vi đã có từ bản vá 2026-08-25/26. */
export function findFullAnswerSetMatches(pool, normalizedVisibleSet) {
  const matches = [];
  let anyPartialTextVisible = false;
  for (const q of pool) {
    const answers = (q.answers ?? []).filter((a) => typeof a === "string" && a.trim().length > 0);
    if (answers.length < 2) continue;
    const visibleCount = answers.filter((a) => normalizedVisibleSet.has(normalizeAnswerText(a))).length;
    if (visibleCount >= 2) anyPartialTextVisible = true;
    if (visibleCount === answers.length) matches.push(q);
  }
  return { matches, anyPartialTextVisible };
}

// Stopword tối giản (tiếng Anh, đủ để lọc từ boilerplate hay lặp lại giữa các câu VD "choose the
// correct answer") - KHÔNG cần đầy đủ ngôn ngữ học, chỉ cần loại các từ không mang tính phân biệt
// giữa các câu hỏi trong CÙNG 1 exercise (đó là toàn bộ mục đích của bộ lọc này).
//
// FIX (2026-11-04, root cause thật của AMBIGUOUS_MATCH sai trên room 51b4451d-... lớp 4D, "Choose
// the best response..." Unit 20): 3 câu con dùng chung ĐÚNG 1 answer-set {"She's telling a
// story."/"He's taking a photo."/"They're playing card games."/"They're at the campsite."} có câu
// dẫn đề CHỈ khác nhau đúng 1 CHỦ NGỮ ("What's he doing?"/"What's she doing?"/"What are they
// doing?") - nhưng "he"/"she"/"they" nằm trong STOPWORDS cũ nên bị xoá mất, chỉ còn lại từ chung
// "doing" cho cả 3 -> winnerScore=runnerUpScore=1.0 -> AMBIGUOUS sai (CÙNG lớp bug với fix
// 2026-10-07 cho token số thứ tự "Number 1".."Number 9" - tín hiệu phân biệt DUY NHẤT bị tokenizer
// tự xoá, không phải thiếu dữ liệu thật). Bỏ "he"/"she"/"they"/"it" khỏi STOPWORDS - đây đúng là
// nhóm từ ngắn, thường vô nghĩa khi TRÙNG giữa winner/runner-up (vẫn bị coverage-tie như cũ nếu
// trùng), nhưng khi KHÁC nhau là tín hiệu phân biệt hợp lệ duy nhất còn lại.
const STOPWORDS = new Set([
  "the", "a", "an", "is", "are", "was", "were", "be", "been", "being", "to", "of", "in", "on", "at",
  "for", "and", "or", "but", "with", "as", "by", "from", "that", "this", "these", "those", "its",
  "you", "your", "i", "we", "do", "does", "did", "not", "no", "yes", "which",
  "what", "who", "whom", "choose", "complete", "correct", "answer", "answers", "sentence", "sentences",
  "question", "questions", "best", "fill", "blank", "each", "following", "word", "words", "read", "text",
]);

/**
 * Tokenize nội dung câu hỏi/đoạn văn để so khớp - loại placeholder chỗ trống ("___", chỉ tồn tại
 * trong text CMS, KHÔNG render literal trên màn hình nên không thể so trực tiếp), loại dấu câu, loại
 * token quá ngắn (<3 ký tự, thường là stopword/hạt nhân không mang nghĩa) và stopword. Giữ Unicode
 * chữ cái (an toàn cho tiếng Việt) qua `\p{L}`.
 *
 * FIX (2026-10-07, root cause thật của AMBIGUOUS_MATCH sai trên bài "Listen and choose" nhóm N câu
 * dùng chung 1 answer-set {"A","B","C"} - room 055cbc9f-...): câu dẫn đề của mỗi câu con CHỈ khác
 * nhau đúng 1 SỐ THỨ TỰ ("Number 1".."Number 5", hiển thị y hệt trên UI) - nhưng bộ lọc `length>=3`
 * cũ loại bỏ số 1 CHỮ SỐ này ("1".."9"), xoá mất tín hiệu phân biệt DUY NHẤT còn lại, khiến mọi câu
 * con trông "giống hệt nhau" (chỉ còn từ chung "number") -> winnerScore=runnerUpScore=1.0 ->
 * AMBIGUOUS sai (không phải thiếu dữ liệu, chỉ là tokenizer tự làm mất dữ liệu đã có sẵn). Giữ
 * NGUYÊN ngưỡng `length>=3` cho mọi token khác (không nới lỏng rộng rãi) - CHỈ thêm ngoại lệ cho
 * token THUẦN CHỮ SỐ (`\p{N}+`, không trộn chữ) vì số thứ tự ngắn vẫn mang đầy đủ ý nghĩa phân biệt
 * dù chỉ 1 ký tự (khác hẳn chữ cái ngắn như "a"/"to" thường là nhiễu) - xem answerSetMatcher.fixtureTest.mjs
 * case [M].
 */
// FIX (2026-11-04, cùng lớp bug với exception số thứ tự bên trên, phát hiện khi sửa room
// 51b4451d-... lớp 4D): chủ ngữ "he"/"it" chỉ có 2 ký tự nên bị ngưỡng `length>=3` xoá mất y hệt
// cách "Number 1".."Number 9" từng bị xoá - khi 1 nhóm câu con dùng chung answer-set chỉ khác nhau
// đúng chủ ngữ ("What's he doing?" vs "What's she doing?" vs "What are they doing?"), mất "he" khiến
// 2 candidate còn lại cùng tie ở coverage dựa trên mỗi "doing" dùng chung. "she"/"they" đã đủ dài
// (>=3) nên không cần exception riêng - CHỈ "he"/"it" (2 ký tự) cần liệt kê tường minh, KHÔNG hạ
// ngưỡng chung xuống 2 (sẽ cho lọt lại nhiễu 2 ký tự khác như "to"/"of"/"is" vốn đã nằm trong
// STOPWORDS).
const SHORT_MEANINGFUL_WORDS = new Set(["he", "it"]);

export function normalizeQuestionTokens(text) {
  const cleaned = stripHtmlLite(text)
    .toLowerCase()
    .replace(/_+/g, " ")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return [];
  return cleaned
    .split(" ")
    .filter((w) => !STOPWORDS.has(w) && (w.length >= 3 || /^\p{N}+$/u.test(w) || SHORT_MEANINGFUL_WORDS.has(w)));
}

// (2026-10-02, fix real AMBIGUOUS_MATCH 2 lần sống - room 80b88e7a-.../3f119f63-...): HẠ từ 3
// xuống 1 - câu ngắn tự nhiên (vd rút gọn "'s"/"'re") thường CHỈ còn 1-2 token riêng sau khi loại
// stopword/placeholder, dù nội dung đó HOÀN TOÀN đủ phân biệt khi thật sự hiển thị trên màn hình
// (đã xác minh bằng CMS data thật - xem answerSetMatcher.fixtureTest.mjs case [J]/[K]). KHÔNG đổi
// MIN_MATCH_COVERAGE/MIN_MARGIN_OVER_RUNNER_UP - winner vẫn phải đạt coverage>=0.6 VÀ bỏ xa runner-up
// >=0.25 y hệt trước, chỉ không còn bị ép coverage=0 một cách tuỳ tiện chỉ vì ít hơn 3 token.
const MIN_CONTENT_TOKENS = 1;
const MIN_MATCH_COVERAGE = 0.6;
const MIN_MARGIN_OVER_RUNNER_UP = 0.25;

/**
 * (2026-10-02, cùng fix trên) Token của CHÍNH các đáp án dùng chung trong nhóm candidate đang so
 * (answer-set đã khớp đủ nên LUÔN hiển thị cho MỌI candidate trong nhóm, bất kể câu nào đang thật sự
 * hiển thị) - loại các token này KHỎI nội dung câu hỏi trước khi tính coverage, để tránh 1 candidate
 * có câu dẫn đề chỉ 1-2 token (giờ không còn bị chặn bởi MIN_CONTENT_TOKENS) vô tình "ăn điểm" chỉ vì
 * trùng ĐÚNG 1 từ với chính đáp án (không phải bằng chứng câu đó đang hiển thị). Derive từ dữ liệu
 * thật của nhóm candidate, không hard-code từ cụ thể nào.
 */
export function buildSharedAnswerTokenSet(candidates) {
  const set = new Set();
  for (const c of candidates) {
    for (const a of c.answers ?? []) {
      if (typeof a !== "string") continue;
      for (const tok of normalizeQuestionTokens(a)) set.add(tok);
    }
  }
  return set;
}

/**
 * Disambiguate giữa các candidate ĐÃ cùng khớp đủ answer-set, bằng nội dung câu hỏi/đoạn văn thay vì
 * answer-set (answer-set lúc này giống hệt nhau giữa các candidate nên không còn phân biệt được).
 * CHỈ gọi khi `candidates.length > 1` (answer-set đã đủ cho trường hợp unique, giữ nguyên fast path
 * ở `findMatchingQuestion()`).
 *
 * Thuật toán: coverage(candidate) = tỉ lệ token nội dung (đã normalize, loại placeholder/stopword)
 * của CHÍNH candidate đó xuất hiện trong tập token của TOÀN BỘ text đang hiển thị trên màn hình
 * (không neo 1 dòng cụ thể - đoạn văn dài có thể trải nhiều text node). Winner phải đạt
 * `coverage >= MIN_MATCH_COVERAGE` VÀ bỏ xa candidate đứng thứ 2 (runner-up) ít nhất
 * `MIN_MARGIN_OVER_RUNNER_UP` - không đủ 1 trong 2 điều kiện => AMBIGUOUS, không đoán.
 *
 * (2026-09-14, yêu cầu review): mỗi entry trong `scores` giờ CÓ THÊM `tier` ("EXACT" khi coverage=1,
 * "PARTIAL" khi 0<coverage<1, "NONE" khi coverage=0 hoặc dưới MIN_CONTENT_TOKENS) và kết quả AMBIGUOUS
 * CÓ THÊM `reasonCode` phân biệt rõ 2 nguyên nhân khác hẳn nhau ("NO_CANDIDATE_MEETS_THRESHOLD" - không
 * candidate nào đủ coverage tối thiểu, KHÁC hẳn "INSUFFICIENT_MARGIN_OVER_RUNNER_UP" - có winner đạt
 * ngưỡng nhưng không bỏ xa đối thủ đủ margin) cùng `winnerScore`/`runnerUpScore` tường minh - CHỈ để
 * debug/report rõ hơn (đúng field đã có sẵn, KHÔNG đổi ngưỡng/công thức/quyết định MATCHED/AMBIGUOUS
 * hiện tại - xem answerSetMatcher.fixtureTest.mjs case [B]/[C]/[F] vẫn phải PASS y hệt).
 * @param {Array<{id:string, question:string}>} candidates - fullMatches (đã qua findFullAnswerSetMatches)
 * @param {string[]} visibleTexts - toàn bộ text đang hiển thị (collectAllTexts(tree))
 * @param {{applySharedTokenFilter?: boolean}} [opts] - xem FIX 2026-11-04 trong
 *   `disambiguateByQuestionText()` (lý do tắt filter này cho các lượt so khớp theo CỬA SỔ hẹp).
 * @returns {{status:"MATCHED", winner:object, scores:Array<{question:object, coverage:number, tokenCount:number, tier:string}>}
 *         | {status:"AMBIGUOUS", scores:Array<{question:object, coverage:number, tokenCount:number, tier:string}>, reasonCode:string, winnerScore:number, runnerUpScore:?number}}
 */
function scoreAgainstTexts(candidates, sourceTexts, { applySharedTokenFilter = true } = {}) {
  const visibleTokenSet = new Set();
  for (const t of sourceTexts) {
    for (const tok of normalizeQuestionTokens(t)) visibleTokenSet.add(tok);
  }
  const sharedAnswerTokens = applySharedTokenFilter ? buildSharedAnswerTokenSet(candidates) : new Set();
  const scored = candidates.map((question) => {
    const tokens = [...new Set(normalizeQuestionTokens(question.question))].filter((tok) => !sharedAnswerTokens.has(tok));
    if (tokens.length < MIN_CONTENT_TOKENS) {
      return { question, coverage: 0, tokenCount: tokens.length, tier: "NONE" };
    }
    const hit = tokens.filter((tok) => visibleTokenSet.has(tok)).length;
    const coverage = hit / tokens.length;
    return { question, coverage, tokenCount: tokens.length, tier: coverage === 0 ? "NONE" : coverage === 1 ? "EXACT" : "PARTIAL" };
  });
  const ranked = [...scored].sort((a, b) => b.coverage - a.coverage);
  const [top, runnerUp] = ranked;
  const marginOk = runnerUp ? top.coverage - runnerUp.coverage >= MIN_MARGIN_OVER_RUNNER_UP : true;
  // FIX (2026-11-05, room 578e1589-... lớp 4D, "You hear: ...Go straight and turn right/left..."):
  // 2 câu con dùng chung đúng 1 answer-set {"left"/"right"/"straight only"/"back"}, câu dẫn đề dài
  // (6 token nội dung), CHỈ khác nhau đúng 1 từ DUY NHẤT ("right" vs "left" - trùng NGUYÊN VĂN 1
  // trong các đáp án) - winner đạt coverage=1.0 TUYỆT ĐỐI (EXACT, mọi token của CHÍNH nó đều khớp,
  // tức có bằng chứng ĐẦY ĐỦ) trong khi runner-up chỉ PARTIAL (thiếu ĐÚNG 1 token - "right"/"left"
  // của chính nó KHÔNG xuất hiện, bằng chứng PHỦ ĐỊNH rõ ràng, không phải "ít trùng hơn" ngẫu
  // nhiên) - nhưng margin số học (1.0-0.833=0.167) < MIN_MARGIN_OVER_RUNNER_UP vì 5/6 token còn lại
  // là boilerplate dùng chung giữa 2 câu, pha loãng margin. Khi winner EXACT (coverage=1.0, tất cả
  // bằng chứng nó cần đều có) VÀ runner-up KHÔNG EXACT (thiếu ít nhất 1 bằng chứng CỦA CHÍNH NÓ) ->
  // đủ tin cậy để chọn dù margin số học mỏng, vì đây là bằng chứng PHỦ ĐỊNH thật (not "trùng ngẫu
  // nhiên ít hơn") - khác hẳn case cả 2 cùng PARTIAL/cùng EXACT (fixture [C3]/[G], vẫn đúng AMBIGUOUS
  // vì KHÔNG có bên nào đạt bằng chứng đầy đủ hơn bên kia).
  const strongExactWinner = top.tier === "EXACT" && (!runnerUp || runnerUp.tier !== "EXACT");
  if (top.tokenCount >= MIN_CONTENT_TOKENS && top.coverage >= MIN_MATCH_COVERAGE && (marginOk || strongExactWinner)) {
    return { status: "MATCHED", winner: top.question, scores: ranked };
  }
  const reasonCode = top.coverage < MIN_MATCH_COVERAGE ? "NO_CANDIDATE_MEETS_THRESHOLD" : "INSUFFICIENT_MARGIN_OVER_RUNNER_UP";
  return { status: "AMBIGUOUS", scores: ranked, reasonCode, winnerScore: top.coverage, runnerUpScore: runnerUp ? runnerUp.coverage : null };
}

export function disambiguateByQuestionText(candidates, visibleTexts) {
  // FIX (2026-09-01, live "Read and tick True or False" group-passage: 5 câu con dùng chung ĐÚNG 1
  // đoạn văn dẫn đề hiển thị NGUYÊN VẸN cho MỌI câu con, cộng 1 dòng phát biểu ("Today is Club
  // Day.") ngắn, đứng RIÊNG ngay trước 2 nút True/False - đoạn văn chung liệt kê từ vựng của TẤT CẢ
  // câu con (vd nhắc tới "Music Club"/"Art Club"/"Sports Club"/"Reading Club" trong 1 đoạn), nên
  // coverage-toàn-trang cũ cho MỌI candidate điểm cao gần bằng nhau -> luôn thiếu margin -> AMBIGUOUS
  // dù dòng phát biểu riêng NGAY TRƯỚC nút trả lời thừa sức phân biệt rạch ròi. SỬA: thử thêm coverage
  // trên các "cửa sổ" dòng text ngay TRƯỚC block đáp án (1 dòng, 2 dòng, ... tới hết phần trước đáp
  // án) TRƯỚC KHI tính coverage-toàn-trang - cửa sổ hẹp nhất cho kết quả đủ tin cậy (đạt CÙNG ngưỡng
  // MIN_MATCH_COVERAGE/MIN_MARGIN_OVER_RUNNER_UP, không hạ chuẩn) thắng ngay. Không tìm được cửa sổ
  // nào đủ tin cậy -> fallback NGUYÊN VẸN coverage-toàn-trang cũ (identical kết quả case [B]/[E] đã
  // có fixture - đoạn dẫn đề của các case đó vốn đã nằm liền trước block đáp án, không có nội dung gây
  // nhiễu đứng trước, nên cửa sổ hẹp hoặc toàn trang cho ra CÙNG 1 winner, chỉ khác điểm dừng).
  const optionTexts = new Set();
  for (const c of candidates) {
    for (const a of c.answers ?? []) {
      if (typeof a === "string" && a.trim()) optionTexts.add(normalizeAnswerText(a));
    }
  }
  let optionsStartIdx = -1;
  for (let i = 0; i < visibleTexts.length; i++) {
    if (optionTexts.has(normalizeAnswerText(visibleTexts[i]))) {
      optionsStartIdx = i;
      break;
    }
  }
  if (optionsStartIdx > 0) {
    // FIX (2026-11-04, root cause thật room 51b4451d-... lớp 4D, "Choose the best response..." Unit
    // 20): 3 câu con dùng chung ĐÚNG 1 answer-set {"She's telling a story."/"He's taking a
    // photo."/"They're playing card games."/"They're at the campsite."} chỉ khác nhau đúng 1 CHỦ
    // NGỮ trong câu dẫn đề ("What's he/she doing?"/"What are they doing?") - nhưng buildSharedAnswerTokenSet()
    // coi "he"/"she"/"they" là "answer token dùng chung" (vì MỌI đáp án trong nhóm này đều MỞ ĐẦU
    // bằng 1 trong 3 chủ ngữ đó) nên xoá mất đúng tín hiệu phân biệt duy nhất còn lại khỏi NỘI DUNG
    // câu dẫn đề của MỌI candidate -> winnerScore=runnerUpScore=1.0 (chỉ còn từ chung "doing") dù cửa
    // sổ hẹp NHẤT (đúng 1 dòng dẫn đề, KHÔNG chứa text đáp án nào - slice luôn DỪNG TRƯỚC
    // optionsStartIdx) đã đủ sức phân biệt thật. Lý do loại "answer token dùng chung" (tránh 1
    // candidate "ăn điểm" giả chỉ vì trùng 1 từ LUÔN hiển thị qua chính các nút đáp án, xem fixture
    // [L]) CHỈ áp dụng khi corpus đang so (`sourceTexts`) CÓ THỂ chứa chính các text đáp án đó (full-
    // page fallback bên dưới) - trong 1 CỬA SỔ đã loại hẳn các dòng đáp án ra khỏi slice, rủi ro đó
    // không tồn tại, nên tắt filter này CHỈ cho scoring theo cửa sổ (fixture [L1] vẫn PASS y hệt vì
    // "garden" vốn dĩ không nằm trong window của chính fixture đó - xem answerSetMatcher.fixtureTest.mjs).
    for (let windowSize = 1; windowSize <= optionsStartIdx; windowSize++) {
      const windowTexts = visibleTexts.slice(Math.max(0, optionsStartIdx - windowSize), optionsStartIdx);
      const windowResult = scoreAgainstTexts(candidates, windowTexts, { applySharedTokenFilter: false });
      if (windowResult.status === "MATCHED") return windowResult;
    }
  }
  return scoreAgainstTexts(candidates, visibleTexts);
}

function collectAllTexts(node, acc = []) {
  const t = node?.attributes?.text;
  if (typeof t === "string" && t.trim()) acc.push(t.trim());
  for (const c of node?.children ?? []) collectAllTexts(c, acc);
  return acc;
}

function isVisibleInTree(texts, textPattern) {
  const pattern = new RegExp(`^${textPattern}$`);
  return texts.some((t) => pattern.test(t));
}

/** Flat walk thu resource-id thật trong tree (giống collectAllTexts nhưng đọc attributes["resource-id"])
 * - MỚI (PHASE 4), dùng cho diagnostic payload khi không MATCH (xem PHASE 3B mục G/H). */
function collectResourceIds(node, acc = []) {
  const id = node?.attributes?.["resource-id"];
  if (typeof id === "string" && id.trim()) acc.push(id.trim());
  for (const c of node?.children ?? []) collectResourceIds(c, acc);
  return acc;
}

/** Forensic evidence cho từng candidate lộ MỘT PHẦN đáp án (PHASE 3B mục 4 - Phase 3B Revision):
 * matchedTexts (đáp án của CHÍNH candidate này đang hiển thị) / missingExpectedTexts (đáp án của
 * candidate này KHÔNG thấy) / unexpectedVisibleTexts (đáp án CỦA CANDIDATE KHÁC trong pool đang
 * hiển thị nhưng KHÔNG thuộc candidate này - tín hiệu "màn hình có thể đang là 1 câu khác"). CHỈ
 * tính trên dữ liệu đã có sẵn (pool/normalizedVisibleSet) - không suy đoán field nào không tính
 * được (để [] theo đúng yêu cầu, không bịa). */
function buildPartialMatchForensics(pool, normalizedVisibleSet) {
  const allKnownAnswerTexts = new Set();
  for (const q of pool) {
    for (const a of q.answers ?? []) {
      if (typeof a === "string" && a.trim()) allKnownAnswerTexts.add(a);
    }
  }
  const results = [];
  for (const q of pool) {
    const answers = (q.answers ?? []).filter((a) => typeof a === "string" && a.trim());
    if (answers.length < 2) continue;
    const matchedTexts = answers.filter((a) => normalizedVisibleSet.has(normalizeAnswerText(a)));
    if (matchedTexts.length === 0 || matchedTexts.length === answers.length) continue; // 0 = không partial; full = đã xử lý ở nhánh khác
    const missingExpectedTexts = answers.filter((a) => !matchedTexts.includes(a));
    const unexpectedVisibleTexts = [...allKnownAnswerTexts].filter(
      (a) => normalizedVisibleSet.has(normalizeAnswerText(a)) && !answers.includes(a),
    );
    results.push({ id: q.id, overlapCount: matchedTexts.length, totalCount: answers.length, matchedTexts, missingExpectedTexts, unexpectedVisibleTexts });
  }
  return results;
}

/** contentMatch/answerable -> nhãn failure classification cuối cùng (PHASE 3B mục F/H - Phase 3B
 * Revision mục 5: CONTENT_MISMATCH KHÔNG BAO GIỜ được diễn giải thành WRONG_ASSIGNMENT/WRONG_ROOM/
 * EXERCISE_IDENTITY_MISMATCH - chỉ có nghĩa "actual UI content != expected CMS content", không hơn).
 * QUESTION_MISMATCH KHÔNG được tính ở đây - đó là quyết định CẤP CALLER (cần biết lịch sử phiên làm
 * bài: các câu TRƯỚC đó trong CÙNG session đã MATCH sạch hay chưa - diagnoseCurrentQuestion() thuần/
 * không trạng thái nên không tự biết điều này, xem docblock diagnoseCurrentQuestion()). */
function classify(answerable, questionType, contentMatch) {
  if (!answerable) {
    // UNKNOWN (không detector nào nổ - "chưa đủ bằng chứng") KHÁC hẳn 1 type ĐÃ nhận diện được
    // nhưng pipeline chưa hỗ trợ answer (SPEAK/SORT_OR_SENTENCE_BUILDER - DRAG_DROP đã hỗ trợ từ
    // 2026-09-09, xem questionTypeDetector.js) - không được gộp chung, đúng PHASE 3B §H.
    if (questionType === "UNKNOWN") return "IDENTITY_UNVERIFIABLE";
    if (questionType === "SORT_OR_SENTENCE_BUILDER") return "AMBIGUOUS_QUESTION_TYPE";
    return "UNSUPPORTED_QUESTION_TYPE";
  }
  switch (contentMatch) {
    case "MATCH":
      return null; // thành công, không cần classification lỗi
    case "AMBIGUOUS":
      return "AMBIGUOUS_QUESTION_TYPE"; // nhiều candidate cùng khớp full answer-set, không phân biệt được - dùng chung nhãn AMBIGUOUS như trạng thái status hiện có
    case "PARTIAL_MATCH":
      return "PARTIAL_CONTENT_MATCH";
    case "NO_CONTENT_MATCH":
      return "CONTENT_MISMATCH";
    case "NOT_ENOUGH_CONTENT":
    default:
      return "IDENTITY_UNVERIFIABLE";
  }
}

/**
 * diagnoseCurrentQuestion() - THUẦN/ĐỒNG BỘ/CHỈ ĐỌC (PHASE 4, theo thiết kế PHASE 3B đã duyệt).
 * KHÔNG gọi bridge, KHÔNG tap/type/submit/điều hướng - chỉ nhận `tree` đã fetch sẵn.
 *
 * Tách 2 bước TUẦN TỰ, bước 1 KHÔNG phụ thuộc bước 2 (khác `decideAnswerAction()` cũ vốn gộp chung
 * detect+match+quyết định answer):
 *   1. detectQuestionType() - loại câu hỏi trên màn là gì, có `answerable` không (questionTypeDetector.js).
 *   2. Nếu answerable: so nội dung với `expectedPool` (TÁI SỬ DỤNG NGUYÊN `findFullAnswerSetMatches()`/
 *      `disambiguateByQuestionText()` đã có, KHÔNG viết lại thuật toán answer-set/disambiguate) ->
 *      1 trong 6 trạng thái `contentMatch`: MATCH/AMBIGUOUS/PARTIAL_MATCH/NO_CONTENT_MATCH/
 *      NOT_ENOUGH_CONTENT/NOT_ATTEMPTED.
 *
 * `identityStatus` CHỈ nhận "UNVERIFIED" hoặc "MISMATCH_SUSPECTED" - KHÔNG BAO GIỜ "VERIFIED" (đúng
 * khoá cứng PHASE 3B Revision mục 5/6: app không expose immutable room/exam/lesson-item ID nào trên
 * UI - content khớp/không khớp KHÔNG chứng minh được identity, xem "What this design can prove /
 * cannot prove" trong PHASE 3B).
 *
 * @param {Object} tree - bridge.hierarchy() ĐÃ fetch sẵn
 * @param {import("../model/questionModel.js").QuestionModel[]} expectedPool
 * @param {{questionIndex?: number|string, examIdContext?: {roomExamId?:string, candidateExamId?:string}}} [ctx]
 */
export function diagnoseCurrentQuestion(tree, expectedPool, { questionIndex, examIdContext } = {}) {
  const texts = collectAllTexts(tree);
  const isVisible = (t) => isVisibleInTree(texts, t);
  const normalizedVisibleSet = buildNormalizedVisibleSet(texts);
  const resourceIds = collectResourceIds(tree);
  const typeResult = detectQuestionType(tree, texts, expectedPool);

  const base = {
    questionIndex: questionIndex ?? null,
    poolSize: expectedPool.length,
    examIdContext: examIdContext ?? null,
    questionType: typeResult.questionType,
    typeConfidence: typeResult.typeConfidence,
    typeEvidence: typeResult.typeEvidence,
    matchedDetectors: typeResult.matchedDetectors,
    detectorConflict: typeResult.detectorConflict,
    answerable: typeResult.answerable,
    knownCorrectnessRisk: typeResult.knownCorrectnessRisk,
    visibleTexts: texts,
    resourceIds,
    expectedPoolSummary: { size: expectedPool.length, ids: expectedPool.map((q) => q.id) },
    tree,
  };

  const finalize = (contentMatch, extra, diagnosticReason, identityStatus) => ({
    ...base,
    contentMatch,
    contentEvidence: extra.contentEvidence ?? null,
    matchedQuestion: extra.matchedQuestion ?? null,
    identityStatus,
    diagnosticReason,
    classification: classify(base.answerable, base.questionType, contentMatch),
  });

  if (!typeResult.answerable) {
    return finalize(
      "NOT_ATTEMPTED",
      {},
      `Loại câu "${typeResult.questionType}" chưa được pipeline này hỗ trợ answer - không thử content matching (xem matchedDetectors/typeEvidence để biết bằng chứng).`,
      "UNVERIFIED",
    );
  }

  // IMAGE_CHOICE_GRID: answers[] không có chữ (không thể answer-set match qua text) - tín hiệu nội
  // dung DUY NHẤT khả dụng là SỐ LƯỢNG đáp án khớp số box. Khác bản cũ (chọn candidate ĐẦU TIÊN khớp
  // box count không cần biết có >1 candidate cùng khớp hay không) - giờ phân biệt rõ:
  // đúng-1-khớp -> MATCH thật; >1 cùng khớp -> AMBIGUOUS (không đoán); 0 khớp -> NOT_ENOUGH_CONTENT.
  if (typeResult.questionType === "IMAGE_CHOICE_GRID") {
    const boxCount = typeResult.gridBoxCount;
    const boxCountMatches = expectedPool.filter((q) => (q.answers ?? []).length === boxCount);
    if (boxCountMatches.length === 1) {
      const winner = boxCountMatches[0];
      const action = decideAnswerAction(tree, isVisible, winner, true);
      if (action) {
        return finalize(
          "MATCH",
          { matchedQuestion: winner, contentEvidence: { fullMatchIds: [winner.id], partialMatches: [] } },
          `IMAGE_CHOICE_GRID: đúng 1 candidate có số đáp án (${boxCount}) khớp số box.`,
          "UNVERIFIED",
        );
      }
      return finalize(
        "NOT_ENOUGH_CONTENT",
        { contentEvidence: { fullMatchIds: [winner.id], partialMatches: [] } },
        `IMAGE_CHOICE_GRID: candidate id=${winner.id} khớp số box nhưng decideAnswerAction() từ chối - bất thường, cần điều tra riêng.`,
        "UNVERIFIED",
      );
    }
    if (boxCountMatches.length > 1) {
      return finalize(
        "AMBIGUOUS",
        { contentEvidence: { fullMatchIds: boxCountMatches.map((q) => q.id), partialMatches: [] } },
        `IMAGE_CHOICE_GRID: ${boxCountMatches.length} candidate cùng có ${boxCount} đáp án - không phân biệt được chỉ bằng số box.`,
        "MISMATCH_SUSPECTED",
      );
    }
    return finalize(
      "NOT_ENOUGH_CONTENT",
      { contentEvidence: { fullMatchIds: [], partialMatches: [] } },
      `IMAGE_CHOICE_GRID: không candidate nào trong pool có ${boxCount} đáp án - không đủ dữ liệu so khớp.`,
      "UNVERIFIED",
    );
  }

  // Mọi type answerable còn lại (TEXT_CHOICE/CONNECT/FILL_WORD) - TÁI SỬ DỤNG NGUYÊN answer-set
  // matching/disambiguation đã có, KHÔNG viết lại thuật toán.
  const { matches: fullMatches, anyPartialTextVisible } = findFullAnswerSetMatches(expectedPool, normalizedVisibleSet);

  if (fullMatches.length === 1) {
    const winner = fullMatches[0];
    const action = decideAnswerAction(tree, isVisible, winner, true);
    if (action) {
      return finalize(
        "MATCH",
        { matchedQuestion: winner, contentEvidence: { fullMatchIds: [winner.id], partialMatches: [] } },
        "Unique full answer-set match.",
        "UNVERIFIED",
      );
    }
    return finalize(
      "NOT_ENOUGH_CONTENT",
      { contentEvidence: { fullMatchIds: [winner.id], partialMatches: [] } },
      `Full answer-set match id=${winner.id} nhưng decideAnswerAction() từ chối - bất thường cần điều tra riêng, KHÔNG phải content mismatch thông thường (xem PHASE 3A §I).`,
      "UNVERIFIED",
    );
  }

  if (fullMatches.length > 1) {
    const disambig = disambiguateByQuestionText(fullMatches, texts);
    if (disambig.status === "MATCHED") {
      const action = decideAnswerAction(tree, isVisible, disambig.winner, true);
      if (action) {
        return finalize(
          "MATCH",
          { matchedQuestion: disambig.winner, contentEvidence: { fullMatchIds: fullMatches.map((m) => m.id), partialMatches: [] } },
          "Answer-set + question-text disambiguation.",
          "UNVERIFIED",
        );
      }
      return finalize(
        "NOT_ENOUGH_CONTENT",
        { contentEvidence: { fullMatchIds: fullMatches.map((m) => m.id), partialMatches: [] } },
        `Disambiguated winner id=${disambig.winner.id} nhưng decideAnswerAction() từ chối - bất thường.`,
        "UNVERIFIED",
      );
    }
    {
      // (2026-09-14, yêu cầu review): reasonCode/winnerScore/runnerUpScore lấy THẲNG từ
      // scoreAgainstTexts() (qua disambiguateByQuestionText()) - KHÔNG tính lại, KHÔNG suy đoán field
      // mới. 2 nguyên nhân AMBIGUOUS hoàn toàn khác nhau về bản chất, tách message rõ để debug:
      //   - NO_CANDIDATE_MEETS_THRESHOLD: không candidate nào đủ coverage tối thiểu (thường vì màn
      //     hình không hiển thị đoạn dẫn đề nào phân biệt được, hoặc mọi candidate dùng chung ĐÚNG 1
      //     câu dẫn đề y hệt - xem case thật room bd376b39-... 2026-09-14, 10 câu single-choice dùng
      //     chung 1 câu dẫn đề "Choose the word that has a different stress pattern from the others."
      //     - answer-set + question-text ĐỀU giống hệt nhau giữa 2 candidate, không có tín hiệu nào
      //     trong CMS data lẫn UI để phân biệt - AMBIGUOUS ở đây là ĐÚNG, không phải bug matcher).
      //   - INSUFFICIENT_MARGIN_OVER_RUNNER_UP: có candidate đạt ngưỡng coverage nhưng KHÔNG bỏ xa
      //     candidate đứng thứ 2 đủ margin - rủi ro chọn nhầm nếu ép match.
      const scoreDetail =
        disambig.reasonCode === "INSUFFICIENT_MARGIN_OVER_RUNNER_UP"
          ? ` (winnerScore=${disambig.winnerScore.toFixed(2)}, runnerUpScore=${disambig.runnerUpScore.toFixed(2)}, cách nhau chưa đủ ${MIN_MARGIN_OVER_RUNNER_UP} - không đủ tin cậy để chọn).`
          : ` (mọi candidate đều dưới ngưỡng coverage tối thiểu ${MIN_MATCH_COVERAGE} - không đủ nội dung phân biệt được hiển thị trên màn hình).`;
      return finalize(
        "AMBIGUOUS",
        {
          contentEvidence: {
            fullMatchIds: fullMatches.map((m) => m.id),
            partialMatches: [],
            normalizedVisibleAnswers: [...normalizedVisibleSet],
            reasonCode: disambig.reasonCode,
            winnerScore: disambig.winnerScore,
            runnerUpScore: disambig.runnerUpScore,
            candidates: fullMatches.map((m) => {
              const s = disambig.scores.find((entry) => entry.question.id === m.id);
              return {
                id: m.id,
                answers: m.answers,
                question: m.question,
                answerSetMatch: true,
                questionTextCoverage: s?.coverage ?? null,
                tier: s?.tier ?? null,
              };
            }),
            questionTextScores: disambig.scores.map((s) => ({ id: s.question.id, coverage: s.coverage, tokenCount: s.tokenCount, tier: s.tier })),
          },
        },
        `${fullMatches.length} candidate cùng khớp ĐỦ answer-set đang hiển thị, nội dung câu hỏi KHÔNG đủ phân biệt (${disambig.reasonCode}).${scoreDetail}`,
        "MISMATCH_SUSPECTED",
      );
    }
  }

  if (anyPartialTextVisible) {
    return finalize(
      "PARTIAL_MATCH",
      { contentEvidence: { fullMatchIds: [], partialMatches: buildPartialMatchForensics(expectedPool, normalizedVisibleSet) } },
      "Một số candidate lộ MỘT PHẦN đáp án nhưng không candidate nào đủ HẾT answer-set - nghi ngờ catalog content khác served content (H1/H2, KHÔNG phân biệt được - xem identityStatus).",
      "MISMATCH_SUSPECTED",
    );
  }

  return finalize(
    "NO_CONTENT_MATCH",
    { contentEvidence: { fullMatchIds: [], partialMatches: [] } },
    `Type answerable (${typeResult.questionType}) nhưng KHÔNG candidate nào trong pool lộ dù 1 phần đáp án - CONTENT_MISMATCH khả nghi (mở nhầm room HOẶC đúng room nhưng served content khác catalog - 2 khả năng này KHÔNG phân biệt được từ automation, xem identityStatus).`,
    "MISMATCH_SUSPECTED",
  );
}

/**
 * Orchestrator DUY NHẤT (thay 9 bản copy-paste rải rác) - matching thật cho 1 câu hỏi đang hiển
 * thị trên app, gọi bởi vòng lặp trả lời VÀ bởi content-fingerprint verify lúc mở/resume assignment.
 *
 * PHASE 4 (2026-08-31): giờ chỉ là 1 lớp orchestration MỎNG quanh `diagnoseCurrentQuestion()` (tách
 * biệt DETECTION/CONTENT MATCHING khỏi ANSWER EXECUTION, xem PHASE 3B Revision mục 1) - KHÔNG còn tự
 * chứa heuristic rời rạc. Nhánh fallback first-fit CŨ ("không có đáp án dạng text nào hiển thị -> tap
 * candidate ĐẦU TIÊN decideAnswerAction() không trả null") ĐÃ BỊ XOÁ HẲN theo yêu cầu khoá cứng PHASE
 * 3B Revision mục 7 - KHÔNG giữ lại dưới tên khác, KHÔNG có "first candidate/random/partial/closest/
 * shape-only candidate" nào trong pipeline này nữa. `contentMatch !== "MATCH"` -> LUÔN dừng, LUÔN trả
 * diagnostic đầy đủ (`status: "NO_MATCH"` giữ nguyên tên field cũ để KHÔNG phá vỡ caller hiện có kiểm
 * tra `result.status !== "MATCHED"`, nhưng `diagnostic` giờ là CHÍNH object `diagnoseCurrentQuestion()`
 * trả về - giàu hơn hẳn field cũ `{questionIndex, poolSize, reason}` - kèm `diagnostic.classification`
 * mang đúng 1 trong: UNSUPPORTED_QUESTION_TYPE/AMBIGUOUS_QUESTION_TYPE/CONTENT_MISMATCH/
 * PARTIAL_CONTENT_MATCH/IDENTITY_UNVERIFIABLE - `QUESTION_MISMATCH` KHÔNG được gán ở đây (cần lịch sử
 * phiên làm bài mà hàm THUẦN này không có - caller tự nâng cấp CONTENT_MISMATCH thành QUESTION_MISMATCH
 * khi biết CÁC CÂU TRƯỚC trong CÙNG session đã MATCH sạch, xem comment classify()).
 *
 * @param {{hierarchy: () => Promise<object>}} bridge
 * @param {Array<object>} pool - QuestionModel[] còn lại chưa dùng
 * @param {?object} priorTree - cây hierarchy đã đọc sẵn (tránh gọi lại bridge.hierarchy())
 * @param {number|string} questionIndex - dùng cho log VÀ đưa vào diagnostic
 * @param {?{roomExamId?:string, candidateExamId?:string}} examIdContext - dùng cho log
 */
export async function findMatchingQuestion(bridge, pool, priorTree, questionIndex, examIdContext) {
  const roomExamId = examIdContext?.roomExamId ?? "-";
  const candidateExamId = examIdContext?.candidateExamId ?? "-";
  const initialTree = priorTree ?? (await bridge.hierarchy());
  const logPrefix = `[answer-match] roomExamId=${roomExamId} candidateExamId=${candidateExamId}`;

  // FIX (2026-12-11, root cause thật room 839437fb-... lớp 3B, "G3-U2-Lesson 1: Listen and choose"):
  // câu hỏi có 4 đáp án (Linh/Bill/Mary/Nam) nhưng "Nam" nằm NGOÀI khung nhìn (chưa cuộn) -> tree ban
  // đầu chỉ có 3/4 đáp án -> findFullAnswerSetMatches() loại NHẦM đúng candidate thật (cần đủ 4) ra
  // khỏi danh sách full-match (visibleCount=3 != answers.length=4), để lại các candidate chỉ cần 3
  // đáp án trùng tên (khớp giả) -> AMBIGUOUS SAI, không phải nội dung pool trùng lặp thật. Đây là
  // đúng lỗ hổng Phase A ([[project_ui_visibility_safety_patch]]) chưa từng được vá cho pipeline
  // answerSetMatcher.js này (khác hẳn homeworkExamEngine.js đã có ensureAllAnswersVisible() riêng,
  // nhưng hàm đó cần biết TRƯỚC câu hỏi nào đang hiển thị - ở đây ta đang cố XÁC ĐỊNH câu nào, nên
  // không thể dùng lại y nguyên). SỬA: nếu lần đọc đầu KHÔNG MATCH ngay, cuộn xuống (bounded, dừng
  // sớm khi hết nội dung mới - plateau) rồi chẩn đoán lại trên tree mới, lặp tới khi MATCH hoặc hết
  // lượt cuộn. Giữ nguyên chi phí 0 (không cuộn gì) cho câu đã khớp/vừa màn hình ngay từ đầu - đúng
  // nguyên tắc "no cost khi đã đủ" của collectByScrollingIfNeeded() toàn repo.
  const { acc: diag } = await collectByScrollingIfNeeded(
    bridge,
    initialTree,
    {
      collect: (tree) => diagnoseCurrentQuestion(tree, pool, { questionIndex, examIdContext }),
      isDone: (d) => d.contentMatch === "MATCH",
      sizeOf: (d) => d.visibleTexts.length,
    },
    { maxScrolls: 6 },
  );

  if (diag.contentMatch === "MATCH") {
    console.log(`  [MATCH] UI question ${questionIndex} -> CMS question id=${diag.matchedQuestion.id} | ${diag.diagnosticReason}`);
    console.log(`${logPrefix} fullAnswerSetMatch=true`);
    return { status: "MATCHED", question: { ...diag.matchedQuestion, _snapshot: { tree: diag.tree, texts: diag.visibleTexts } } };
  }

  if (diag.contentMatch === "AMBIGUOUS" && diag.answerable) {
    console.log(`  [MATCH][AMBIGUOUS] question_index=${questionIndex} pool_size=${pool.length} - ${diag.diagnosticReason}`);
    console.log(`${logPrefix} fullAnswerSetMatch=false`);
    return { status: "AMBIGUOUS", diagnostic: diag };
  }

  console.log(
    `  [MATCH][NO_MATCH] question_index=${questionIndex} pool_size=${pool.length} - classification=${diag.classification} - ${diag.diagnosticReason}`,
  );
  console.log(`${logPrefix} fullAnswerSetMatch=false`);
  return { status: "NO_MATCH", diagnostic: diag };
}
