#!/usr/bin/env node
// Giao lại đề "Đề luyện tập Unit 2: Health..." cho lớp 5D (staging) qua automation "Giao đề luyện
// tập" (tái sử dụng page objects có sẵn) - đề đã bị tiêu thụ do lần chạy LB-21_to_31 bị kill giữa
// chừng để lại trạng thái dở, phá vỡ phép đếm COUNT-based của test.
import { loginTeacherPortal } from "./giao_bai_tap/navigation/teacherPortalSession.js";
import {
  gotoPracticeTestList,
  openCreatePracticeTest,
} from "./giao_bai_tap/giao_de_luyen_tap/navigation/practiceTestListPageObjects.js";
import {
  toggleClassCheckbox,
  readExamTypes,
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

  const types = await readExamTypes(page);
  let found = null;
  for (const t of types) {
    await selectOnlyExamType(page, t.name);
    const items = await listExerciseItems(page);
    const idx = items.findIndex((i) => /Health/i.test(i.title));
    if (idx >= 0) {
      found = { typeName: t.name, idx, title: items[idx].title };
      break;
    }
  }
  if (!found) {
    throw new Error(
      `Không tìm thấy đề "Health" ở bất kỳ loại kỳ thi nào. Danh sách loại kỳ thi đã thử: ${JSON.stringify(types.map((t) => t.name))}`,
    );
  }
  await toggleExerciseItemByIndex(page, found.idx, { expectChecked: true });
  await clickSubmitAndWaitSuccess(page);
  console.log(`OK - đã giao lại đề "${found.title}" (loại kỳ thi "${found.typeName}") cho lớp 5D.`);
} finally {
  await browser.close();
}
