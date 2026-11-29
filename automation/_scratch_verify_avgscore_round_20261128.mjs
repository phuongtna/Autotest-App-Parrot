#!/usr/bin/env node
/**
 * Check "ĐIỂM TB" (Danh sách bài tập đã giao, Web GV) cho đúng 2 room vừa giao hôm nay (2026-11-28,
 * class "QA-Auto-1128-0729") - mỗi room có 2 lần làm (first + "Làm lại"). TÁI DÙNG NGUYÊN VẸN
 * loginTeacherPortal()/gotoAssignedList()/locateAssignedRowAcrossPages() từ
 * giao_bai_tap/runtime/verifyAverageScoreFlow.js (KHÔNG viết lại logic đọc list), chỉ nhắm ĐÚNG 2
 * room đã biết trước (thay vì để findRetakeAverageScoreCandidate() tự tìm 1 room BẤT KỲ).
 * CHỈ ĐỌC - không tạo/sửa/xóa gì.
 */
import { loginTeacherPortal } from "./giao_bai_tap/navigation/teacherPortalSession.js";
import { gotoAssignedList, locateAssignedRowAcrossPages } from "./giao_bai_tap/navigation/teacherAssignedListPageObjects.js";
import { fetchRoomDetails } from "./bai_tap/discovery/homeworks.js";

function isoToDdMmYyyy(iso) {
  const d = new Date(iso);
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
}

const CLASS_NAME = "QA-Auto-1128-0729";
const ROOMS = [
  { roomId: "ffa295b7-9bd3-4c6b-826f-2fef969cb83f", itemName: "Read the sentences and choose the correct word or phrase (A, B, C or D).", endTime: "2026-12-05T16:59:59.999Z" },
  { roomId: "c3c82646-9c07-41ad-9cf6-945e3d022e79", itemName: "Read and complete each sentence with the correct word (A, B, C or D).", endTime: "2026-12-05T16:59:59.999Z" },
];

async function main() {
  const results = [];
  for (const r of ROOMS) {
    const data = await fetchRoomDetails(r.roomId);
    const room = data?.room ?? data;
    const doneAnswers = (room?.answers || []).filter((a) => a.status === "done");
    const attemptScores = doneAnswers.map((a) => a.total_point);
    // Spec ĐÚNG (xác nhận từ user 2026-11-28): MAX/SỐ_LẦN_LÀM, không phải chỉ MAX.
    results.push({ ...r, attemptScores, expectedCorrectAverage: Math.max(...attemptScores) / attemptScores.length });
  }

  const { browser, page } = await loginTeacherPortal({ headless: true });
  try {
    await gotoAssignedList(page);
    for (const r of results) {
      const dueDateLine = isoToDdMmYyyy(r.endTime);
      const row = await locateAssignedRowAcrossPages(page, { className: CLASS_NAME, itemName: r.itemName, dueDateLine });
      const cells = await row.evaluate((el) => Array.from(el.querySelectorAll("td")).map((c) => c.innerText.trim()));
      r.actualListValue = Number(cells[4]);
      r.cells = cells;
      r.matchesCorrectSpec = r.actualListValue === r.expectedCorrectAverage;
    }
  } finally {
    await browser.close();
  }

  for (const r of results) {
    console.log(`\nitem="${r.itemName}"`);
    console.log(`  room_id=${r.roomId}`);
    console.log(`  attemptScores=${JSON.stringify(r.attemptScores)}  (số lần làm=${r.attemptScores.length})`);
    console.log(`  điểm TB ĐÚNG theo spec (MAX / số lần làm) = ${r.expectedCorrectAverage}`);
    console.log(`  điểm TB ĐANG HIỂN THỊ trên "Danh sách bài tập đã giao" = ${r.actualListValue}`);
    console.log(`  => ${r.matchesCorrectSpec ? "ĐÚNG (khớp spec)" : "SAI (không khớp spec - cần xem lại thủ công)"}`);
  }
  const allCorrect = results.every((r) => r.matchesCorrectSpec);
  console.log(`\n[OVERALL] ${allCorrect ? "PASS - cả 2 room hiển thị ĐÚNG" : "FAIL - có room hiển thị SAI"}`);
  process.exit(allCorrect ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(2);
});
