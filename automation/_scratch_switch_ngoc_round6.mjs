#!/usr/bin/env node
/**
 * Scratch helper (2026-11-14, GBT round 6 resume): device đang active profile "Gia Linh" (Pro,
 * 3B) nhưng room dc54498f-0df1-4405-9052-e05ac9c4bcc8 đã giao THẬT cho lớp "4D" (profile "Ngoc").
 * User yêu cầu "có code phần này thì tái sử dụng tự chuyển đi" - COPY NGUYÊN logic chuyển profile
 * (switch, KHÔNG phải verify-only) từ `automation/bai_tap/pro_lamlai_target_score.mjs`
 * #ensureProProfileActive() (dòng ~528-582), KHÔNG viết cơ chế switch mới - chỉ đổi
 * PROFILE_PRO_NAME -> "Ngoc" (tham số hoá qua CLI arg). Sau khi chạy xong, main script
 * `e2e-giaobai-range34-lamlai-range67.mjs` (verify-only) sẽ thấy "Ngoc" active và PASS bước
 * PROFILE_CHECK.
 *
 * CHẠY: node automation/_scratch_switch_ngoc_round6.mjs
 */
import { parseEnvFile } from "./src/config.js";
import { MaestroMcpBridge } from "./bridge/maestroMcpBridge.js";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SELF_DIR = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = join(SELF_DIR, "..");
const ROOT_ENV = parseEnvFile(join(PROJECT_ROOT, ".env"));

const APP_ID = process.env.APP_ID || ROOT_ENV.APP_ID;
const PHONE = process.env.PHONE || "0915151519";
const OTP = process.env.OTP || "888888";
const MAESTRO_DEVICE = process.env.MAESTRO_DEVICE || "";
const TARGET_PROFILE_NAME = process.env.TARGET_PROFILE_NAME || "Ngoc";

function log(...args) {
  console.log(...args);
}

function collectAllTexts(node, acc = []) {
  const t = node?.attributes?.text;
  if (typeof t === "string" && t.trim()) acc.push(t.trim());
  for (const c of node?.children ?? []) collectAllTexts(c, acc);
  return acc;
}

function isVisibleInTree(texts, pattern) {
  const re = new RegExp(pattern);
  return texts.some((t) => re.test(t));
}

/** ===================== COPY nguyên từ automation/bai_tap/pro_lamlai_target_score.mjs
 * #ensureProProfileActive() - chỉ đổi tên biến PROFILE_PRO_NAME -> TARGET_PROFILE_NAME, KHÔNG đổi
 * logic. ===================== */
async function ensureProfileActive(bridge) {
  const login = await bridge.runSteps([
    { launchApp: { permissions: { all: "allow" } } },
    { extendedWaitUntil: { visible: { text: ".*(Đăng nhập|Vui học|Bài tập|Báo cáo).*" }, timeout: 30000 } },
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
          { extendedWaitUntil: { visible: { text: ".*(Vui học|Bài tập|Báo cáo).*" }, timeout: 60000 } },
        ],
      },
    },
    { extendedWaitUntil: { visible: ".*(Vui học|Bài tập|Báo cáo).*", timeout: 30000 } },
    { tapOn: { text: "Bài tập" } },
    { extendedWaitUntil: { visible: { text: ".*(Bài tập về nhà|Bài tập nâng cao|Bạn không có bài tập nào đang chờ|2 tuần gần nhất|1 tháng gần nhất).*" }, timeout: 30000 } },
  ]);
  if (!login.success) throw new Error(`Không mở được tab "Bài tập" để kiểm tra hồ sơ hiện tại: ${login.error}`);

  const treeBefore = await bridge.hierarchy();
  const alreadyActive = isVisibleInTree(collectAllTexts(treeBefore), `.*(${TARGET_PROFILE_NAME}).*`);
  if (alreadyActive) {
    log(`  [PROFILE] Hồ sơ "${TARGET_PROFILE_NAME}" đã đang active - không cần chuyển.`);
    return { name: TARGET_PROFILE_NAME, alreadyActive: true, switched: false, verified: true };
  }

  log(`  [PROFILE] Hồ sơ hiện tại KHÔNG phải "${TARGET_PROFILE_NAME}" - chuyển hồ sơ...`);
  const switchResult = await bridge.runSteps([
    { tapOn: { text: ".*(Chuyển profile).*", index: 0 } },
    {
      runFlow: {
        when: { visible: ".*(Chuyển profile học tập).*" },
        commands: [
          { tapOn: { text: `.*(${TARGET_PROFILE_NAME}).*` } },
          { tapOn: { text: "Chuyển profile", index: 1 } },
        ],
      },
    },
    { extendedWaitUntil: { visible: `.*(${TARGET_PROFILE_NAME}).*`, timeout: 20000 } },
  ]);
  if (!switchResult.success) throw new Error(`Chuyển sang hồ sơ "${TARGET_PROFILE_NAME}" thất bại: ${switchResult.error}`);
  const verified = isVisibleInTree(collectAllTexts(await bridge.hierarchy()), `.*(${TARGET_PROFILE_NAME}).*`);
  if (!verified) throw new Error(`Đã tap chuyển hồ sơ nhưng KHÔNG xác nhận lại được "${TARGET_PROFILE_NAME}" hiển thị sau đó.`);
  log(`  [PROFILE] Đã chuyển + verify hồ sơ "${TARGET_PROFILE_NAME}" đang active.`);
  return { name: TARGET_PROFILE_NAME, alreadyActive: false, switched: true, verified: true };
}

async function main() {
  const bridge = new MaestroMcpBridge({ appId: APP_ID, deviceId: MAESTRO_DEVICE });
  await bridge.start();
  try {
    const result = await ensureProfileActive(bridge);
    log(`\n[RESULT] ${JSON.stringify(result)}`);
    process.exit(0);
  } catch (err) {
    console.error("\n[FAILED]", err.message);
    process.exit(1);
  } finally {
    await bridge.stop();
    log("[MCP] Đã dừng tiến trình `maestro mcp`.");
  }
}

main();
