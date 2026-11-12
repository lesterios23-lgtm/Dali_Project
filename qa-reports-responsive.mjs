export default async function run(page) {
  await page.setViewportSize({ width: 1365, height: 900 });
  await page.goto("http://localhost:3000/login");
  await page.getByLabel("Email address").fill("categories-ui-qa@example.com");
  await page.locator("#password").fill("TempQaPassword123");
  await page.getByRole("button", { name: /sign in/i }).click();
  await page.waitForURL("**/dashboard", { timeout: 30000, waitUntil: "domcontentloaded" });
  await page.goto("http://localhost:3000/reports");
  await page.waitForSelector(".report-grid");
  const desktop = await page.evaluate(() => ({
    documentWidth: document.documentElement.scrollWidth,
    viewportWidth: document.documentElement.clientWidth,
    statCards: document.querySelectorAll(".report-stats .stat-card").length,
    charts: document.querySelectorAll(".report-panel").length,
    chartRows: document.querySelectorAll(".bar-row").length,
    dashboardTitle: document.querySelector("h1")?.innerText
  }));
  await page.screenshot({ path: "C:/Users/leste/AppData/Local/Temp/dali-reports-desktop.png", fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  const mobile = await page.evaluate(() => ({
    documentWidth: document.documentElement.scrollWidth,
    viewportWidth: document.documentElement.clientWidth,
    statColumns: getComputedStyle(document.querySelector(".report-stats")).gridTemplateColumns,
    gridColumns: getComputedStyle(document.querySelector(".report-grid")).gridTemplateColumns,
    buttonWidth: Math.round(document.querySelector(".report-title-row .button").getBoundingClientRect().width)
  }));
  await page.screenshot({ path: "C:/Users/leste/AppData/Local/Temp/dali-reports-mobile.png", fullPage: true });
  return { desktop, mobile };
}
s