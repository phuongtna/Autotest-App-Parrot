#!/usr/bin/env node
// Giao lai "Đề thi chung 1 kỹ năng" (lop 5D, staging) - tao 1 ban giao moi, sach.
import { loginTeacherPortal } from "./giao_bai_tap/navigation/teacherPortalSession.js";
import { gotoPracticeTestList, openCreatePracticeTest } from "./giao_bai_tap/giao_de_luyen_tap/navigation/practiceTestListPageObjects.js";
import {
  toggleClassCheckbox,
  selectOnlyExamType,
  listExerciseItems,
  toggleExerciseItemByIndex,
  clickSubmitAndWaitSuccess,
  resolveTeacherPortalBaseUrl,
  config,
} from "./giao_bai_tap/giao_de_luyen_tap/navigation/practiceTestAssignFormPageObjects.js";

const baseUrl = resolveTeacherPortalBaseUrl("staging");
const { browser, page } = await loginTeacherPortal({
  headless: true,
  baseUrl,
  username: config.teacherUsername,
  password: config.teacherPassword,
});
try {
  await gotoPracticeTestList(page);
  await openCreatePracticeTest(page);
  await toggleClassCheckbox(page, "5D", { expectChecked: true });
  await selectOnlyExamType(page, "Kỳ thi đánh giá năng lực tiếng Anh");
  const items = await listExerciseItems(page);
  const idx = items.findIndex((it) => it.title === "Đề thi chung 1 kỹ năng");
  if (idx < 0) throw new Error(`Khong tim thay "Đề thi chung 1 kỹ năng". Danh sach: ${JSON.stringify(items.map((i) => i.title))}`);
  await toggleExerciseItemByIndex(page, idx, { expectChecked: true });
  await clickSubmitAndWaitSuccess(page);
  console.log('OK - da giao lai "Đề thi chung 1 kỹ năng" cho lop 5D.');
} finally {
  await browser.close();
}
