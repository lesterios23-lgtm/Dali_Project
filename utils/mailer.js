import "dotenv/config";
import nodemailer from "nodemailer";

const GMAIL_USER = String(process.env.GMAIL_USER || "").trim();
const GMAIL_APP_PASSWORD = String(process.env.GMAIL_APP_PASSWORD || "").replace(/\s+/g, "");
const GMAIL_FROM_NAME = String(process.env.GMAIL_FROM_NAME || "DALIResolve").trim();

/*
 * Transport settings. Defaults are Gmail SMTP (smtp.gmail.com:465, TLS).
 * SMTP_HOST/SMTP_PORT/SMTP_SECURE exist only so the flow can be tested against
 * a local mail sink; production must keep the Gmail defaults.
 */
const SMTP_HOST = String(process.env.SMTP_HOST || "smtp.gmail.com").trim();
const SMTP_PORT = Number(process.env.SMTP_PORT) || 465;
const SMTP_SECURE = String(process.env.SMTP_SECURE ?? "true").toLowerCase() !== "false";

/*
 * Gmail SMTP transport. An App Password (not the normal account password) is
 * required, together with 2-Step Verification on the Google account.
 * Credentials live only in .env and are never rendered to a page or logged.
 */
const transporter = GMAIL_USER && GMAIL_APP_PASSWORD
  ? nodemailer.createTransport({
      host: SMTP_HOST,
      port: SMTP_PORT,
      secure: SMTP_SECURE,
      // Only relevant for the local plaintext test sink; Gmail uses TLS.
      allowInsecureAuth: !SMTP_SECURE,
      auth: { user: GMAIL_USER, pass: GMAIL_APP_PASSWORD }
    })
  : null;

export const isMailConfigured = () => Boolean(transporter);

const escapeHtml = (value) => String(value)
  .replace(/&/g, "&amp;")
  .replace(/</g, "&lt;")
  .replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;")
  .replace(/'/g, "&#39;");

const buildCodeEmail = ({ name, code, expiresMinutes, attemptsLeft }) => {
  const safeName = escapeHtml(name || "there");
  const spacedCode = String(code).split("").join(" ");

  const text = [
    `Hello ${name || "there"},`,
    "",
    "Here is your DALIResolve verification code:",
    "",
    `    ${code}`,
    "",
    `This code expires in ${expiresMinutes} minutes and can only be used once.`,
    `You have ${attemptsLeft} attempt(s) to enter it correctly.`,
    "",
    "If you did not request a password reset, do not share this code with anyone.",
    "Someone may have typed your email by mistake — you can safely ignore this message.",
    "",
    "DALIResolve · Customer Care"
  ].join("\n");

  const html = `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Your DALIResolve verification code</title>
  </head>
  <body style="margin:0;padding:0;background:#f6f2f5;font-family:Arial,Helvetica,sans-serif;color:#2b2430;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f6f2f5;padding:32px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border:1px solid #e8e1e7;border-radius:14px;overflow:hidden;">
            <tr>
              <td style="background:#a91680;padding:22px 28px;">
                <span style="color:#ffffff;font-size:19px;font-weight:bold;letter-spacing:-0.4px;">DALI<span style="font-weight:normal;">Resolve</span></span>
              </td>
            </tr>
            <tr>
              <td style="padding:30px 28px 8px;">
                <p style="margin:0 0 6px;font-size:10px;letter-spacing:1.6px;color:#a91680;font-weight:bold;">PASSWORD RESET</p>
                <h1 style="margin:0 0 14px;font-size:23px;line-height:1.3;color:#2b2430;">Hello ${safeName},</h1>
                <p style="margin:0 0 20px;font-size:14px;line-height:1.7;color:#5c5361;">
                  Use this verification code to confirm it is really you before choosing a new password.
                </p>
              </td>
            </tr>
            <tr>
              <td style="padding:0 28px;">
                <div style="background:#faf2f8;border:1px solid #f0d9e9;border-radius:12px;padding:22px;text-align:center;">
                  <div style="font-size:11px;letter-spacing:1.4px;color:#a91680;font-weight:bold;margin-bottom:8px;">YOUR CODE</div>
                  <div style="font-family:'Courier New',monospace;font-size:38px;font-weight:bold;letter-spacing:10px;color:#2b2430;">${escapeHtml(spacedCode)}</div>
                </div>
              </td>
            </tr>
            <tr>
              <td style="padding:18px 28px 4px;">
                <p style="margin:0 0 10px;font-size:13px;line-height:1.7;color:#5c5361;">
                  This code expires in <strong>${Number(expiresMinutes)} minutes</strong> and can only be used once.
                  You have ${Number(attemptsLeft)} attempt(s) to enter it correctly.
                </p>
              </td>
            </tr>
            <tr>
              <td style="padding:0 28px 24px;">
                <div style="border-top:1px solid #efe9ee;padding-top:16px;">
                  <p style="margin:0;font-size:12px;line-height:1.7;color:#8a8090;">
                    <strong>Never share this code.</strong> DALIResolve staff will never ask you for it.
                    If you did not request a password reset, you can safely ignore this email.
                  </p>
                </div>
              </td>
            </tr>
            <tr>
              <td style="background:#faf7f9;padding:16px 28px;">
                <p style="margin:0;font-size:11px;line-height:1.6;color:#9c939c;">
                  If you did not request this, someone may have typed your email by mistake. Your password will not change.
                </p>
              </td>
            </tr>
          </table>
          <p style="margin:16px 0 0;font-size:11px;color:#9c939c;">DALIResolve · Customer Care</p>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  return { subject: "Your DALIResolve verification code", text, html };
};

export const sendPasswordResetCode = async ({ to, name, code, expiresMinutes, attemptsLeft }) => {
  const { subject, text, html } = buildCodeEmail({ name, code, expiresMinutes, attemptsLeft });

  if (!transporter) {
    // Never fall back to printing the code. Without SMTP the customer must be
    // told delivery failed instead of leaking the OTP into logs or the UI.
    throw new Error("Gmail SMTP is not configured. Set GMAIL_USER and GMAIL_APP_PASSWORD in .env.");
  }

  await transporter.sendMail({
    from: `"${GMAIL_FROM_NAME}" <${GMAIL_USER}>`,
    to,
    subject,
    text,
    html
  });
};
