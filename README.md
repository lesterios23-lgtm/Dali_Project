# DALIResolve

DALIResolve is a role-based customer complaint and resolution tracker based on the provided system diagrams. It uses Node.js, Express, Handlebars (`.xian` views), Sequelize, and MySQL.

## Requirements

- Node.js 20 or newer
- MySQL 8

## First-time setup

1. Install packages with `npm install`.
2. Create a `.env` file in the project root:

   ```env
   DB_HOST=localhost
   DB_PORT=3306
   DB_NAME=DaliResolve
   DB_USER=root
   DB_PASSWORD=
   SESSION_SECRET=replace-with-a-long-random-secret
   PORT=3000
   ```

3. Run `npm run migrate` and confirm database creation when prompted (or use `npm run migrate -- --yes`). The setup creates missing tables and default complaint categories without dropping existing records.
4. Create the first manager with `npm run create:manager` (passwords must be at least 8 characters and no more than 72 UTF-8 bytes).
5. Start the app with `npm run xian-start` and visit `http://localhost:3000`.
6. Customers can register from the sign-in page. Managers create staff accounts from **Team**.

Set `SESSION_SECRET` to a unique, long random value before production deployment. In production, set `NODE_ENV=production` and serve the app behind HTTPS. Evidence uploads are stored in the local `uploads` directory and should be included in the deployment's backup plan.

The default Express session store is intended for local development and a single-process demo. Configure a persistent session store before running multiple production instances.

## Included workflows

- Customer registration, sign-in, complaint submission, evidence upload, status tracking, messages, notifications, and resolution feedback/reopen.
- Manager review, rejection with a reason, staff assignment, team and category administration, SLA monitoring, and reports.
- Staff assigned-ticket queues, internal or customer-visible notes, investigation status updates, and resolution.
- Ticket status history, category-based SLA due times, and role-based ticket visibility.

Evidence is limited to five JPG, PNG, or PDF files per upload, with a 5 MB maximum per file. Customers can reset their password with a 6-digit Gmail OTP (5-minute expiry, 60-second resend cooldown, 5 attempts); staff contact the manager. SMS delivery is not configured; notifications are in-app.

## Local DALICheck integration (prototype)

DALIResolve can refer a complaint to a locally running DALICheck and accept the resulting finding link. The connection is configured entirely through `.env`:

```env
DALI_INTEGRATION_ENABLED=true
DALICHECK_BASE_URL=http://127.0.0.1:3002
DALICHECK_API_TOKEN=<token DALIResolve sends to DALICheck>
DALI_RESOLVE_API_TOKEN=<token DALICheck sends to DALIResolve>
DALICHECK_TIMEOUT_MS=5000
DALI_CATEGORY_CODE_MAP={"Product quality":"PRODUCT_QUALITY"}
```

`DALICHECK_API_TOKEN` and `DALI_RESOLVE_API_TOKEN` are different secrets. Share each one out-of-band with the other module; never commit `.env`. `DALI_CATEGORY_CODE_MAP` is optional. Unmapped category names omit `categoryCode`.

### What this adds

- A manager-only **Quality referral** panel on the ticket page. A referral requires an explicit branch code and SKU; it never triggers on ticket status, reopening, comments, or page views.
- A preserved UUID `complaintRef` per complaint. Existing tickets are mapped lazily on first referral or by `npm run integration:backfill`.
- `complaint_referrals` (outbound intent and result) and `quality_finding_links` (inbound acknowledgements). `sequelize.sync()` creates both tables; existing tables are not altered.
- Server-to-server routes under `/api/integration`, mounted before browser session and CSRF middleware:

  | Route | Authentication | Purpose |
  | --- | --- | --- |
  | `GET /api/integration/ping` | none | Liveness probe; exposes no ticket data |
  | `POST /api/integration/v1/quality-finding-links` | `DALI_RESOLVE_API_TOKEN` | Idempotent finding link from DALICheck |
  | `GET /api/integration/v1/quality-finding-links/{eventId}` | `DALI_RESOLVE_API_TOKEN` | Retry/reconciliation lookup |

- Inbound links deduplicate on `eventId`. An identical replay returns `200 duplicate`; the same `eventId` with different content returns `409 duplicate_changed_payload`. Unknown `complaintRef` returns `404`.
- Referral delivery happens after the local commit. A timeout or network failure leaves the referral `pending` with the same `eventId` and payload, and the manager can retry it without creating a second finding. A second click while a referral is active is refused by a row lock plus an active-referral check.

### Try it locally

```bash
npm run migrate          # if the database is new
npm run xian-start       # DALIResolve on the port in .env (default 3000)
npm run integration:mock # mock DALICheck on 3002, separate terminal
npm run integration:test # contract checks against the running app
```

If DALIResolve is on a non-default port, set `DALI_RESOLVE_BASE_URL` for the test:

```powershell
$env:PORT=3001; npm run xian-start
$env:DALI_RESOLVE_BASE_URL="http://127.0.0.1:3001"; npm run integration:test
```

The test covers authentication, unknown references, link creation, replay, changed-payload conflict, read-back, and outbound referral deduplication. It uses an existing complaint when one exists; otherwise those persistence checks are skipped.

### Deliberate limits

- Only the referral and the inbound link are implemented. Complaint read/history endpoints for DALICheck or DALIInsight are not implemented.
- No outbox worker: retries are manual from the ticket page. There is no scheduled reconciliation job.
- The mock server and the test are development tools. They are not a substitute for a real DALICheck approval workflow.
- A complaint is not a quality finding and never changes stock. Findings and stock movements remain DALICheck/DALIStock decisions.
- The local prototype records customer-free summaries only. Do not put customer names, contact details, evidence, or internal notes in `summary`.
