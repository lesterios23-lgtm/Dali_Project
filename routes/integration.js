import express from "express";
import {
  getFindingLink, ping, receiveFindingLink
} from "../controllers/integrationController.js";
import { requireIntegrationAuth } from "../middleware/integrationAuth.js";

const router = express.Router();

router.get("/ping", ping);

router.use("/v1", requireIntegrationAuth);
router.post("/v1/quality-finding-links", receiveFindingLink);
router.get("/v1/quality-finding-links/:eventId", getFindingLink);

// Integration routes always answer JSON; they are mounted before the browser
// session/CSRF middleware and must not fall through to the HTML error page.
router.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  console.error("Integration request failed:", error);
  res.status(500).json({
    error: "internal_error",
    message: "The integration request could not be completed."
  });
});

export default router;
