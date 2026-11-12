export default async function run(page) {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("http://localhost:3000/login");
  await page.getByLabel("Email address").fill("categories-ui-qa@example.com");
  await page.locator("#password").fill("TempQaPassword123");
  await page.getByRole("button", { name: /sign in/i }).click();
  await page.waitForURL("**/dashboard", { timeout: 10000 });
  await page.goto("http://localhost:3000/categories");
  await page.waitForSelector(".category-table");
  const layout = await page.evaluate(() => ({
    viewportWidth: document.documentElement.clientWidth,
    pageWidth: document.documentElement.scrollWidth,
    ancestors: (() => { let element = document.querySelector(".category-table"); const result = []; while (element) { const rect = element.getBoundingClientRect(); result.push({tag: element.tagName, className: element.className, left: Math.round(rect.left), right: Math.round(rect.right), width: Math.round(rect.width), minWidth: getComputedStyle(element).minWidth, flex: getComputedStyle(element).flex}); element = element.parentElement; } return result; })(),
    tableScrollsWithinPanel: getComputedStyle(document.querySelector(".category-table-wrap")).overflowX === "auto",
    tableMetrics: {width: getComputedStyle(document.querySelector(".category-table")).width, client: document.querySelector(".category-table-wrap").clientWidth, scroll: document.querySelector(".category-table-wrap").scrollWidth, rootScroll: document.documentElement.scrollWidth},
    pageOverflowers: Array.from(document.body.children).map((element) => ({tag: element.tagName, className: element.className, width: Math.round(element.getBoundingClientRect().width), right: Math.round(element.getBoundingClientRect().right)})).filter((element) => element.right > document.documentElement.clientWidth + 1),
    createButtonWidth: Math.round(document.querySelector("#category-create-open").getBoundingClientRect().width),
    modalInputs: Array.from(document.querySelectorAll("#category-create-modal input")).map((element) => ({id: element.id, width: Math.round(element.getBoundingClientRect().width), right: Math.round(element.getBoundingClientRect().right), type: element.type}))
  }));
  await page.locator("#category-create-open").click();
  const modal = await page.evaluate(() => ({
    visible: !document.getElementById("category-create-modal").hidden,
    viewportWidth: window.innerWidth,
    modalWidth: Math.round(document.querySelector("#category-create-modal .category-modal-card").getBoundingClientRect().width),
    modalLeft: Math.round(document.querySelector("#category-create-modal .category-modal-card").getBoundingClientRect().left),
    formVisible: getComputedStyle(document.querySelector("#category-create-modal form")).display !== "none",
    nameInputWidth: Math.round(document.querySelector("#category-create-name").getBoundingClientRect().width)
  }));
  await page.screenshot({ path: "C:/Users/leste/AppData/Local/Temp/dali-categories-mobile.png", fullPage: true });
  return { layout, modal };
}
