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
