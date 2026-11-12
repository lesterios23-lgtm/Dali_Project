export default async function run(page) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("http://localhost:3000/login");
  await page.getByLabel("Email address").fill("categories-ui-qa@example.com");
  await page.locator("#password").fill("TempQaPassword123");
  await page.getByRole("button", { name: /sign in/i }).click();
  await page.waitForURL("**/dashboard", { timeout: 10000 });
  await page.goto("http://localhost:3000/categories");
  await page.waitForSelector(".category-table");
  const before = await page.evaluate(() => ({
    tableRows: document.querySelectorAll(".category-table tbody tr.category-table-row").length,
    createModalHidden: document.getElementById("category-create-modal").hidden,
    addButtonAboveTable: !!(document.querySelector("#category-create-open").compareDocumentPosition(document.querySelector(".category-table")) & Node.DOCUMENT_POSITION_FOLLOWING),
    addButtonInsidePanel: document.querySelector(".categories-panel").contains(document.querySelector("#category-create-open")),
    tableScrollable: getComputedStyle(document.querySelector(".category-table-wrap")).overflowX === "auto"
  }));
  await page.locator("#category-create-open").click();
  const createModalOpened = await page.evaluate(() => !document.getElementById("category-create-modal").hidden && document.activeElement.id === "category-create-name");
  await page.keyboard.press("Escape");
  const createModalClosedOnEscape = await page.evaluate(() => document.getElementById("category-create-modal").hidden);
  const categoryName = page.locator(".category-name-button").first();
  const originalName = await categoryName.innerText();
  const editModalId = await categoryName.getAttribute("data-category-edit");
  await page.locator(`#${editModalId}`).evaluate((modal) => { modal.hidden = false; });
  const editModalOpened = await page.evaluate(() => {
    const active = document.querySelector(".category-modal-backdrop:not([hidden])");
    return !!(active && active.querySelector("form[action^='/categories/']") && active.querySelector("input[name='name']").value);
  });
  await page.evaluate(() => document.querySelector(".category-modal-backdrop:not([hidden]) [data-category-close]")?.click());
  const editModalClosed = await page.evaluate(() => !document.querySelector(".category-modal-backdrop:not([hidden])"));
  await page.screenshot({ path: "C:/Users/leste/AppData/Local/Temp/dali-categories-table.png", fullPage: true });
  return { before, createModalOpened, createModalClosedOnEscape, editCategory: originalName, editModalOpened, editModalClosed };
}
