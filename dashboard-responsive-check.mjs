import { readFileSync } from "node:fs";

const css = readFileSync("public/app.css", "utf8");
const dashboard = readFileSync("views/dashboard.xian", "utf8");
const header = readFileSync("views/partials/app-header.xian", "utf8");
const footer = readFileSync("views/partials/footer.xian", "utf8");
const sidebar = readFileSync("views/partials/app-sidebar.xian", "utf8");
const complaintForm = readFileSync("views/complaint-new.xian", "utf8");
const categories = readFileSync("views/categories.xian", "utf8");
const checks = {
  smallScreenTwoColumn: /@media \(max-width: 620px\)[\s\S]*?\.stat-grid \{ grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/.test(css),
  narrowScreenFallback: /@media \(max-width: 380px\)/.test(css),
  mobileSidebarHiddenByDefault: /@media \(max-width: 620px\)[\s\S]*?\.sidebar \{[\s\S]*?transform: translateX\(-100%\)/.test(css),
  mobileSidebarToggleAndBackdrop: header.includes('id="sidebar-toggle"') && sidebar.includes('id="sidebar-backdrop"') && footer.includes('sidebar-open'),
  mobileHeaderBrand: header.includes('class="header-brand"') && /\.header-brand \{ display: inline-flex/.test(css),
  sidebarUsesSvgIcons: (sidebar.match(/class="nav-icon"/g) || []).length >= 5 && !/[⌂▤▥♙◇♧]/.test(sidebar),
  mobileEvidenceCameraButton: complaintForm.includes('Take a photo') && complaintForm.includes('capture="environment"') && !complaintForm.includes('Upload photo or file'),
  mobileEvidenceButtonFullWidth: /\.form-stack \.evidence-actions \.evidence-button \{ width: 100%; min-height: 48px/.test(css),
  complaintActionIcon: dashboard.includes('class="button-icon"'),
  headerSvgIcons: (header.match(/class="header-icon"/g) || []).length === 3,
  categoryTableAndModals: categories.includes('class="category-table"') && categories.includes('id="category-create-modal"') && categories.includes('category-modal-backdrop'),
  categoryModalInteractions: footer.includes('category-create-open') && footer.includes('data-category-edit') && footer.includes('data-category-close')
};
console.log(JSON.stringify(checks, null, 2));
if (Object.values(checks).some((passed) => !passed)) process.exitCode = 1;
