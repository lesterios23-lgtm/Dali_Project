// Verifies the logout confirmation modal and mobile dashboard layout.
export default async function run(page, ui) {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("http://localhost:3000/register");
  const unique = `qa${Date.now()}@example.com`;
  await page.getByLabel("Your name").fill("QA Tester");
  await page.getByLabel(/email/i).first().fill(unique);
  await page.locator("#password").fill("testpassword123");
  await page.getByRole("button", { name: /create account/i }).click();
  await page.waitForURL("**/dashboard", { timeout: 10000 });
  await page.waitForSelector(".app-shell", { timeout: 10000 });
  const mobileLayout = await page.evaluate(() => ({
    viewportWidth: document.documentElement.clientWidth,
    documentWidth: document.documentElement.scrollWidth,
    sidebarWidth: Math.round(document.querySelector(".sidebar").getBoundingClientRect().width),
    sidebarHiddenByDefault: getComputedStyle(document.querySelector(".sidebar")).visibility === "hidden",
    mobileBrandVisible: getComputedStyle(document.querySelector(".header-brand")).display !== "none",
    statColumns: getComputedStyle(document.querySelector(".stat-grid")).gridTemplateColumns,
    complaintIcon: !!document.querySelector(".welcome-row .button-icon"),
    headerIcons: document.querySelectorAll(".topbar .icon-button svg").length,
    pageWidth: document.documentElement.scrollWidth,
    dashboardSideStackColumns: getComputedStyle(document.querySelector(".dashboard-side-stack")).gridTemplateColumns,
    focusPanelDisplay: getComputedStyle(document.querySelector(".focus-panel")).display
  }));
  await page.screenshot({ path: "C:/Users/leste/AppData/Local/Temp/dali-dashboard-mobile.png", fullPage: true });

  const hasModal = await page.evaluate(() => !!document.getElementById("logout-modal"));
  const hasOpenBtn = await page.evaluate(() => !!document.getElementById("logout-open-btn"));

  await page.locator("#sidebar-toggle").click();
  await page.waitForFunction(() => {
    const sidebar = document.querySelector(".sidebar");
    return document.querySelector(".app-shell").classList.contains("sidebar-open") && getComputedStyle(sidebar).visibility === "visible";
  });
  const sidebarOpened = await page.evaluate(() => ({
    visible: getComputedStyle(document.querySelector(".sidebar")).visibility === "visible",
    expanded: document.getElementById("sidebar-toggle").getAttribute("aria-expanded") === "true",
    brandHiddenInSidebar: getComputedStyle(document.querySelector(".sidebar-brand")).display === "none"
  }));
  await page.keyboard.press("Escape");
  const sidebarClosedOnEscape = await page.evaluate(() => !document.querySelector(".app-shell").classList.contains("sidebar-open"));

  // Open the modal via the header sign-out button
  await page.locator("#logout-open-btn").click();
  await page.waitForSelector("#logout-modal:not([hidden])", { timeout: 5000 });
  const visible = await page.evaluate(() => {
    const m = document.getElementById("logout-modal");
    return m && !m.hidden && getComputedStyle(m).display !== "none";
  });
  const dialogText = await page.evaluate(() => document.getElementById("logout-modal")?.innerText || "");
  const formOk = await page.evaluate(() => {
    const f = document.querySelector('#logout-modal form[action="/logout"]');
    return !!(f && f.querySelector('button[type="submit"]') && f.querySelector('input[name="_csrf"]'));
  });

  // Cancel closes it
  await page.locator("#logout-cancel-btn").click();
  const closedAfterCancel = await page.evaluate(() => document.getElementById("logout-modal")?.hidden === true);

  // Reopen, then Escape closes it
  await page.locator("#logout-open-btn").click();
  await page.waitForSelector("#logout-modal:not([hidden])", { timeout: 5000 });
  await page.keyboard.press("Escape");
  const closedAfterEsc = await page.evaluate(() => document.getElementById("logout-modal")?.hidden === true);

  return { mobileLayout, sidebarOpened, sidebarClosedOnEscape, hasModal, hasOpenBtn, visible, dialogText, formOk, closedAfterCancel, closedAfterEsc };
}
