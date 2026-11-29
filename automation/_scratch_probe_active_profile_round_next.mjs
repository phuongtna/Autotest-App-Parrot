#!/usr/bin/env node
/**
 * Probe (2026-11-28, GBT round-tiếp-theo): đọc profile đang active trên thiết bị + texts màn
 * "Bài tập" TRƯỚC khi chạy e2e-giaobai-range34-lamlai-range67.mjs - script đó VERIFY-ONLY (không tự
 * switch profile, [[feedback_keep_active_profile_for_giao_bai]]), nên cần biết đúng PROFILE_NAME
 * đang active để truyền vào, tránh BLOCK oan.
 */
import { parseEnvFile } from "./src/config.js";
import { MaestroMcpBridge } from "./bridge/maestroMcpBridge.js";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SELF_DIR = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = join(SELF_DIR, "..");
const ROOT_ENV = parseEnvFile(join(PROJECT_ROOT, ".env"));
const APP_ID = process.env.APP_ID || ROOT_ENV.APP_ID;

function collectAllTexts(node, acc = []) {
  const t = node?.attributes?.text;
  if (typeof t === "string" && t.trim()) acc.push(t.trim());
  for (const c of node?.children ?? []) collectAllTexts(c, acc);
  return acc;
}

async function main() {
  const bridge = new MaestroMcpBridge({ appId: APP_ID, deviceId: "" });
  await bridge.start();
  try {
    await bridge.runSteps([
      { launchApp: {} },
      { extendedWaitUntil: { visible: { text: ".*(Đăng nhập|Vui học|Bài tập|Báo cáo).*" }, timeout: 30000 } },
      { tapOn: { text: "Bài tập" } },
      { extendedWaitUntil: { visible: { text: ".*(Bài tập về nhà|Bài tập nâng cao|Bạn không có bài tập nào đang chờ|2 tuần gần nhất|1 tháng gần nhất).*" }, timeout: 30000 } },
    ]);
    const tree = await bridge.hierarchy();
    const texts = collectAllTexts(tree);
    console.log(JSON.stringify(texts, null, 2));
  } finally {
    await bridge.stop();
  }
}
main().catch((err) => {
  console.error(err);
  process.exit(1);
});
