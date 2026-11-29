#!/usr/bin/env node
/**
 * REGRESSION TEST — cột "ĐIỂM TB" trên "Danh sách bài tập đã giao" (Web GV) khi học sinh retake.
 *
 * Công thức ĐÚNG (xác nhận trực tiếp từ user 2026-11-28): MAX(điểm các lần làm) / SỐ LẦN LÀM. Bản
 * ghi nhận trước đó (2026-08-27) coi công thức này là bug - đó là hiểu SAI acceptance criteria gốc,
 * không phải lỗi backend - xem docblock automation/giao_bai_tap/runtime/verifyAverageScoreFlow.js.
 *
 * CHỈ ĐỌC - không tạo/sửa/xóa dữ liệu nào.
 *
 * Chạy:
 *   cd automation && npm run verify-average-score
 *
 * ENV: ASSIGN_HEADLESS=false (mặc định true)
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { verifyAverageScoreFlow } from "../../../automation/giao_bai_tap/runtime/verifyAverageScoreFlow.js";

const SELF_DIR = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = join(SELF_DIR, "..", "..", "..");
const OUTPUT_FILE = join(PROJECT_ROOT, "automation", "output", "e2e_verify_average_score_report.json");

async function main() {
  const params = { headless: process.env.ASSIGN_HEADLESS !== "false" };

  console.log("Đang chạy REGRESSION TEST - Điểm TB khi học sinh retake...");
  const result = await verifyAverageScoreFlow(params);

  for (const s of result.steps) {
    console.log(`  [${s.status}] ${s.name}${s.error ? ` - ${s.error}` : ""}`);
  }
  console.log(`\nKết quả: ${result.status}`);
  if (result.candidate) {
    console.log(`  Assignment: "${result.candidate.itemName}" (lớp ${result.candidate.className}, hạn nộp ${result.candidate.dueDateLine})`);
    console.log(`  Điểm các lần làm: ${JSON.stringify(result.candidate.attemptScores)} -> ĐIỂM TB đúng = ${result.candidate.expectedCorrectAverage}`);
    console.log(`  ĐIỂM TB thực tế trên danh sách: ${result.actualListValue}`);
  }

  mkdirSync(dirname(OUTPUT_FILE), { recursive: true });
  writeFileSync(OUTPUT_FILE, JSON.stringify(result, null, 2), "utf8");
  console.log(`Đã ghi kết quả ra ${OUTPUT_FILE}`);

  process.exitCode = result.status === "PASS" ? 0 : 1;
}

if (fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((err) => {
    console.error("\n[e2e-verify-average-score] Dừng lại vì lỗi ngoài dự kiến:\n");
    console.error(err);
    process.exitCode = 1;
  });
}
