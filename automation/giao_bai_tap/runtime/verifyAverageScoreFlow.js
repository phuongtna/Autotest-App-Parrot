import { loginTeacherPortal } from "../navigation/teacherPortalSession.js";
import { findRetakeAverageScoreCandidate } from "../navigation/teacherAssignmentApiDiscovery.js";
import { gotoAssignedList, locateAssignedRowAcrossPages } from "../navigation/teacherAssignedListPageObjects.js";

export class NoRetakeCandidateError extends Error {}
export class AverageScoreAssertionError extends Error {}

/**
 * REGRESSION TEST cho cột "ĐIỂM TB" trên "Danh sách bài tập đã giao" khi 1 học sinh làm lại
 * (retake) ≥ 2 lần. Công thức ĐÚNG (xác nhận trực tiếp từ user 2026-11-28):
 *
 *     ĐIỂM TB hiển thị = MAX(điểm các lần làm) / SỐ LẦN làm
 *
 * SỬA 2026-11-28: bản ghi nhận trước đó (2026-08-27) coi công thức trên là 1 bug, dựa trên cách đọc
 * acceptance criteria gốc là "chỉ lấy điểm cao nhất, không chia cho số lần làm" - cách đọc đó SAI
 * (đã đối chiếu 11/11 room retake thật nên tưởng là bằng chứng bug, nhưng thực chất công thức
 * MAX/SỐ_LẦN_LÀM mới đúng spec). Test này verify ĐÚNG công thức MAX/SỐ_LẦN_LÀM, không còn kỳ vọng
 * FAIL.
 *
 * Ví dụ thật: HS làm 1 bài, các lần được [8, 10, 7] điểm (thang 10) -> ĐIỂM TB đúng = 10/3 ≈ 3.3.
 *
 * CHỈ ĐỌC - không tạo/sửa/xóa dữ liệu nào. Test tự tìm 1 assignment CÓ SẴN thật có đúng 1 HS hoàn
 * thành với ≥2 lần làm (không tự tạo được - retake phải làm qua app HS, ngoài phạm vi Playwright
 * Web GV) - an toàn vì hoàn toàn CHỈ ĐỌC.
 *
 * @param {{ headless?: boolean }} [params]
 * @returns {Promise<{status:"PASS"|"FAIL", steps, error?, candidate?, actualListValue?}>}
 */
export async function verifyAverageScoreFlow({ headless = true } = {}) {
  const steps = [];
  function step(name, fn) {
    return async () => {
      try {
        await fn();
        steps.push({ name, status: "PASS" });
      } catch (err) {
        steps.push({ name, status: "FAIL", error: err.message });
        throw err;
      }
    };
  }

  let candidate = null;
  let actualListValue = null;

  const { browser, page } = await loginTeacherPortal({ headless });
  try {
    await step("findRetakeCandidateViaApi", async () => {
      candidate = await findRetakeAverageScoreCandidate({});
      if (!candidate) {
        throw new NoRetakeCandidateError(
          "Không tìm thấy assignment thật nào có đúng 1 HS hoàn thành với ≥2 lần làm (retake) - cần dữ liệu này để test cột ĐIỂM TB.",
        );
      }
      if (!candidate.className) {
        throw new NoRetakeCandidateError(`Không resolve được tên lớp cho room "${candidate.roomId}" (class_ids không khớp class_names).`);
      }
    })();

    await step("gotoAssignedList", async () => {
      await gotoAssignedList(page);
    })();

    let row = null;
    await step("locateRowOnList", async () => {
      row = await locateAssignedRowAcrossPages(page, {
        className: candidate.className,
        itemName: candidate.itemName,
        dueDateLine: candidate.dueDateLine,
      });
    })();

    await step("readActualListValue", async () => {
      const cells = await row.evaluate((r) => Array.from(r.querySelectorAll("td")).map((c) => c.innerText.trim()));
      actualListValue = Number(cells[4]);
    })();

    await step("assertAverageMatchesMaxOverAttempts", async () => {
      if (actualListValue !== candidate.expectedCorrectAverage) {
        throw new AverageScoreAssertionError(
          `"ĐIỂM TB" trên danh sách hiển thị ${actualListValue}, nhưng đúng ra phải là ` +
            `${candidate.expectedCorrectAverage} (= MAX(${JSON.stringify(candidate.attemptScores)}) / ${candidate.attemptsCount} lần làm).`,
        );
      }
    })();

    return { status: "PASS", steps, candidate, actualListValue };
  } catch (err) {
    return { status: "FAIL", steps, error: err.message, candidate, actualListValue };
  } finally {
    await browser.close();
  }
}
