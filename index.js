/*
    MIT License
    
    Copyright (c) 2025 Christian I. Cabrera || XianFire Framework
    Mindoro State University - Philippines

    Permission is hereby granted, free of charge, to any person obtaining a copy
    of this software and associated documentation files (the "Software"), to deal
    in the Software without restriction, including without limitation the rights
    to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
    copies of the Software, and to permit persons to whom the Software is
    furnished to do so, subject to the following conditions:

    The above copyright notice and this permission notice shall be included in all
    copies or substantial portions of the Software.

    THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
    IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
    FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
    AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
    LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
    OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
    SOFTWARE.
    */
    
import "dotenv/config";
import express from "express";
import path from "path";
import session from "express-session";
import router from "./routes/index.js";
import integrationRouter from "./routes/integration.js";
import fs from 'fs';
import hbs from "hbs";
import { fileURLToPath } from "url";
import { dirname } from "path";
import { Category, sequelize } from "./models/daliModels.js";
import { csrfToken } from "./middleware/auth.js";
import { ensureSchema } from "./utils/ensureSchema.js";
import { actorNameFor, customerNameFor, statusCategoryFor } from "./utils/statusHelper.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3000;
const sessionSecret = process.env.SESSION_SECRET;

if (process.env.NODE_ENV === "production" && !sessionSecret) {
  throw new Error("SESSION_SECRET must be set in production.");
}

app.set("trust proxy", process.env.NODE_ENV === "production" ? 1 : false);
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true, limit: "1mb" }));
app.use(express.static(path.join(__dirname, "public")));

// Server-to-server routes authenticate with a bearer token, not a browser
// session, so they are mounted before session and CSRF middleware.
app.use("/api/integration", integrationRouter);

app.use(session({
  name: "dali.sid",
  secret: sessionSecret || "dali-resolve-local-development-only",
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 1000 * 60 * 60 * 8
  }
}));
app.use(csrfToken);

app.engine("xian", async (filePath, options, callback) => {
  try {
     const originalPartialsDir = hbs.partialsDir;
    hbs.partialsDir = path.join(__dirname, 'views');

    const result = await new Promise((resolve, reject) => {
      hbs.__express(filePath, options, (err, html) => {
        if (err) return reject(err);
        resolve(html);
      });
    });

    hbs.partialsDir = originalPartialsDir;
    callback(null, result);
  } catch (err) {
    callback(err);
  }
});

hbs.registerHelper("eq", (left, right) => left === right);
hbs.registerHelper("lowercase", (value) => String(value || "").toLowerCase());
hbs.registerHelper("slug", (value) => String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""));
hbs.registerHelper("initials", (value) => String(value || "")
  .trim()
  .split(/\s+/)
  .slice(0, 2)
  .map((part) => part.charAt(0))
  .join("")
  .toUpperCase());
hbs.registerHelper("formatDate", (value) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ""
    : new Intl.DateTimeFormat("en-PH", { dateStyle: "medium", timeStyle: "short" }).format(date);
});
hbs.registerHelper("statusGroup", (status) => statusCategoryFor(status));
hbs.registerHelper("statusGroupSlug", (status) => statusCategoryFor(status).toLowerCase());
hbs.registerHelper("customerDisplay", (complaint) => customerNameFor(complaint));
hbs.registerHelper("actorDisplay", (log) => actorNameFor(log));
hbs.registerHelper("isPendingStatus", (status) => statusCategoryFor(status) === "Pending");
hbs.registerHelper("isResolvedStatus", (status) => statusCategoryFor(status) === "Resolved");

app.set("views", path.join(__dirname, "views"));
app.set("view engine", "xian");
const partialsDir = path.join(__dirname, "views/partials");
for (const file of fs.readdirSync(partialsDir).filter((entry) => entry.endsWith(".xian"))) {
  hbs.registerPartial(file.replace(/\.xian$/, ""), fs.readFileSync(path.join(partialsDir, file), "utf8"));
}

app.use("/", router);

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  console.error("Request failed:", error);
  const signedIn = Boolean(req.session?.userId);
  res.status(500).render("error", {
    title: "Something went wrong",
    message: "We could not complete that request. Please try again.",
    backUrl: signedIn ? "/dashboard" : "/",
    backLabel: signedIn ? "Back to dashboard" : "Back to home"
  });
});

export default app;

if (!process.env.ELECTRON) {
  try {
    await sequelize.authenticate();
    await sequelize.sync();
    await ensureSchema();
    await Category.bulkCreate([
      { name: "Product quality", description: "Products, freshness, or product safety", slaHours: 24 },
      { name: "Staff service", description: "Help and service in store", slaHours: 24 },
      { name: "Billing and payments", description: "Receipts, pricing, and payment issues", slaHours: 12 },
      { name: "Other", description: "Other store concerns", slaHours: 48 }
    ], { ignoreDuplicates: true });
    app.listen(PORT, () => console.log(`DALIResolve running at http://localhost:${PORT}`));
  } catch (error) {
    console.error("DALIResolve could not start:", error);
    process.exitCode = 1;
  }
}
