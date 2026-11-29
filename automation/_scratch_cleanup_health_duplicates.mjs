#!/usr/bin/env node
// Don sach moi ban "Health" trung lap trong "Giao de luyen tap" (lop 5D, staging) gay nham lan
// tapOn trong LB-21_to_31 - xoa HET cac ban Health hien co, roi giao lai dung 1 ban moi sach.
import { loginTeacherPortal } from "./giao_bai_tap/navigation/teacherPortalSession.js";
import {
  gotoPracticeTestList,
  searchByItemName,
  realDataRows,
  openRowEdit,
  deleteFromEditPage,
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
  let deleted = 0;
  for (let i = 0; i < 20; i++) {
    // GAP THAT (2026-11-17): goi lai gotoPracticeTestList() ngay sau deleteFromEditPage() flaky -
    // click vao link mo /edit TIMEOUT (du bounding box/visible OK qua debug rieng), nghi do dieu
    // huong con dang on dinh sau khi dong dialog xoa. page.goto() thang URL list on dinh hon han.
    await page.goto(`${baseUrl}/teacher/exercise?tab=practice`, { waitUntil: "networkidle", timeout: 30000 });
    await searchByItemName(page, "Health");
    const rows = realDataRows(page);
    const n = await rows.count();
    if (n === 0) break;
    await openRowEdit(page, rows.first());
    await deleteFromEditPage(page);
    deleted++;
  }
  console.log(`Da xoa ${deleted} ban "Health" trung lap.`);

  await gotoPracticeTestList(page);
  await openCreatePracticeTest(page);
  await toggleClassCheckbox(page, "5D", { expectChecked: true });
  const types = await readExamTypes(page);
  let found = null;
  for (const t of types) {
    await selectOnlyExamType(page, t.name);
    const items = await listExerciseItems(page);
    const idx = items.findIndex((it) => /Health/i.test(it.title));
    if (idx >= 0) {
      found = { typeName: t.name, idx, title: items[idx].title };
      break;
    }
  }
  if (!found) throw new Error("Khong tim thay de Health sau khi don dep.");
  await toggleExerciseItemByIndex(page, found.idx, { expectChecked: true });
  await clickSubmitAndWaitSuccess(page);
  console.log(`OK - da giao lai dung 1 ban "${found.title}" cho lop 5D.`);
} finally {
  await browser.close();
}
