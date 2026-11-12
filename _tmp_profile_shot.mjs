export default async function run(page, ui) {
  const base = "http://localhost:3100";
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(base + "/login");
  await page.fill("#email", "shot.manager@example.com");
  await page.fill("#password", "password1");
  await Promise.all([
    page.waitForURL("**/dashboard"),
    page.click("button[type=submit]")
  ]);
  await page.goto(base + "/profile");
  await page.waitForSelector(".profile-grid");
  await page.screenshot({ path: "_tmp_profile_desktop.png", fullPage: true });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(base + "/profile");
  await page.waitForSelector(".profile-grid");
  await page.screenshot({ path: "_tmp_profile_mobile.png", fullPage: true });

  const report = await page.evaluate(() => ({
    title: document.title,
    sections: [...document.querySelectorAll(".profile-panel h2")].map((el) => el.textContent.trim()),
    avatars: [...document.querySelectorAll(".profile-avatar")].map((el) => el.tagName + ":" + (el.getAttribute("src") || "fallback")),
    overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    bodyWidth: document.documentElement.scrollWidth,
    viewport: document.documentElement.clientWidth,
    auditRows: document.querySelectorAll("#audit .profile-list-item").length
  }));
  return report;
}
