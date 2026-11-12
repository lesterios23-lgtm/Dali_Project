export default async function run(page) {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("http://localhost:3000/register");
  const email = `evidence-qa-${Date.now()}@example.com`;
  await page.getByLabel("Your name").fill("Evidence QA");
  await page.getByLabel(/email/i).first().fill(email);
  await page.locator("#password").fill("testpassword123");
  await page.getByRole("button", { name: /create account/i }).click();
  await page.waitForURL("**/dashboard", { timeout: 10000 });
  await page.waitForSelector(".app-shell", { timeout: 10000 });
  await page.goto("http://localhost:3000/complaints/new");
  await page.waitForSelector("#camera-evidence", { state: "attached" });
  const evidence = await page.evaluate(() => ({
    viewportWidth: document.documentElement.clientWidth,
    documentWidth: document.documentElement.scrollWidth,
    takePhotoLabel: document.querySelector('label[for="camera-evidence"]')?.innerText,
    cameraCapture: document.getElementById("camera-evidence").getAttribute("capture"),
    cameraAcceptsImages: document.getElementById("camera-evidence").accept === "image/*",
    sidebarSvgIcons: document.querySelectorAll(".side-nav .nav-icon").length,
    cameraButtonWidth: Math.round(document.querySelector('label[for="camera-evidence"]').getBoundingClientRect().width),
    cameraButtonHeight: Math.round(document.querySelector('label[for="camera-evidence"]').getBoundingClientRect().height),
    cameraInputHidden: getComputedStyle(document.getElementById("camera-evidence")).position === "absolute"
  }));
  await page.locator("#camera-evidence").setInputFiles({ name: "sample-photo.png", mimeType: "image/png", buffer: Buffer.from("fake image") });
  const selectedFileText = await page.locator(".selected-files").innerText();
  await page.screenshot({ path: "C:/Users/leste/AppData/Local/Temp/dali-evidence-mobile.png", fullPage: true });
  return { evidence, selectedFileText };
}
