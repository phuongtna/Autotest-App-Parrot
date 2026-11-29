import { chromium } from "playwright";
const base = "https://parrotedu.vn";
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();
await page.goto(`${base}/teacher/login`, { waitUntil: "networkidle", timeout: 30000 });
await page.locator("input").first().fill("84915981598");
await page.locator("input[type=password]").first().fill("123456789");
await page.getByRole("button", { name: /Đăng nhập/i }).click();
await page.waitForURL((u) => !u.pathname.includes("/login"), { timeout: 30000 });
await page.goto(`${base}/teacher/class`, { waitUntil: "networkidle", timeout: 30000 });
await page.waitForTimeout(1500);
const cards = await page.locator("text=QA-Auto-1127").all();
console.log("card count:", cards.length);
for (const c of cards) {
  await c.click();
  await page.waitForTimeout(1500);
  console.log("URL:", page.url());
  const bodyText = await page.innerText("body");
  console.log(bodyText.slice(0, 1500));
  console.log("-----");
  await page.goBack({ waitUntil: "networkidle" }).catch(()=>{});
  await page.waitForTimeout(800);
}
await browser.close();
