# Infinitica Secret Santa 2026

[Open the live site](https://infixorasecrectsanta.netlify.app/)

This repository contains the project source, assets, test suite, and deployment configuration. It has an empty starter roster and a blank environment template. Use the live site to join the existing exchange. To run an independent exchange, configure your own credentials and import your roster privately.


A private employee gift exchange with passwordless sign-in, an animated match reveal, wishlists, anonymous questions and an organizer dashboard.

## Run the landing page

Install Node.js 24.12 or newer. Open a terminal in this folder and run:

```sh
npm install
npm start
```

Open [localhost:3000](http://localhost:3000). The server creates a local database with an empty roster. Add sample participants in the organizer dashboard for local testing. The draft does not create any assignments. The default mail mode is disabled, so starting the app sends no email.

## Test the whole flow locally

1. Copy `.env.example` to `.env`.
2. Choose a new database path such as `./data/sandbox.sqlite`, set `SEED_PARTICIPANTS=false` and `MAIL_MODE=file`, and set `ADMIN_EMAIL=secret-santa-test-organizer@gmail.com`. Keep the host and origin on loopback.
3. Run `npm start` and sign in at [localhost:3000/login](http://localhost:3000/login). Read the eight-digit code in the most recent matching entry in `data/local-mail.ndjson`. Keep this local outbox private.
4. Add at least two synthetic participant profiles in the admin dashboard, then launch the exchange. Sign in as a participant using their roster email, or choose **Set up or change email** to choose a different address. Read setup keys and verification codes in the local outbox.

## Configure a real exchange

Set an HTTPS `APP_ORIGIN`, `NODE_ENV=production`, and the organizer's registered `ADMIN_EMAIL`. Choose Gmail SMTP or Resend for delivery. Keep `.env` out of source control. Run the service behind an HTTPS reverse proxy. Bind to a private interface or set `HOST=0.0.0.0` inside an isolated container. Use one service instance with a private persistent volume for `DB_PATH` and maintain protected SQLite backups. Forward the original Origin header. Apply IP-rate limiting at the proxy when it fronts many users, since the app also limits by inbox and the connection address visible to Node.

### Enable Gmail delivery

Use a Gmail account with 2-Step Verification and create a dedicated [Google App Password](https://myaccount.google.com/apppasswords). Set `GMAIL_USER` to the sending Gmail address and `GMAIL_APP_PASSWORD` to the generated app password in the private `.env`. Set `MAIL_MODE=gmail` and restart. The sender is the authenticated Gmail address. Employees can receive codes at their roster address or another address they link through self-service setup. Recipient addresses can use Gmail, Outlook, company domains, or other mail providers.

Gmail uses account-based sending limits. Keep email delivery to the exchange roster and use a low-volume test first. See [Google App Password requirements](https://support.google.com/accounts/answer/185833?hl=en) and [Gmail sending limits](https://support.google.com/mail/answer/22839?hl=en).
### Enable Resend delivery

Verify a sending domain you control in [Resend Domains](https://resend.com/domains). For a new exchange, a dedicated sending subdomain is suitable. Create a **Sending access** key scoped to that domain in [Resend API Keys](https://resend.com/api-keys). In your server environment or private local `.env`, set `MAIL_MODE=resend`, `MAIL_FROM` to an address on that verified domain, and `RESEND_API_KEY` to the key. Resend's demo sender is restricted to the address associated with your Resend account.

After restarting, send one test code from a personal invitation link and inspect the message in [Resend Emails](https://resend.com/emails). Provider acceptance means the send was queued. Verify inbox delivery separately. If an invitation code fails to send, the app reports the provider error on the email form without generating a session. If mail is disabled, the request is rejected before rate-limit counters are changed.

The initial exchange is set for **24 December 2026 at 5:00 pm IST** with a **₹1,000** gift budget. The organizer can change these values and the rules before inviting employees. Participant contact emails are optional for the draw. You can share a personal invitation link with anyone who does not have a contact email on file. CSV import accepts a `name,email` header, quoted values and either Windows or Unix line endings. Import is atomic. An exclusion is directional. Use two rules to exclude a pair in both directions.

Launch draws and locks the active roster. The organizer can still email a personal invitation link or create one to share privately. A link expires after 14 days, after redemption, or when a new link replaces it. Closing freezes employee writes and lets employees revisit gifts they already opened. Reset requires typing `RESET DRAW`, removes the current assignments, reveals, questions and gift progress, and unlocks the roster. Wishlists remain available for the next draw.

## Database and privacy

SQL migrations run automatically in a transaction using SQLite's user_version. For a fresh real-event database, use `SEED_PARTICIPANTS=true` before first start. Changing that variable has no effect on an existing roster. Back up the database with a SQLite-aware backup method before future schema upgrades or a draw reset.

SQLite stores the event, accounts, sessions, one-time-code digests, participants, exclusions, assignments, wishlists, questions, progress, invitations and audit events. Its constraints reject self-assignments and duplicate recipients. A transaction makes launch and reset atomic. Draws without exclusions use cryptographic Fisher–Yates shuffling with rejection of fixed points. With exclusions, a randomized augmenting-path matcher finds a complete assignment or rejects the launch. The randomized constrained matcher does not promise a uniform distribution across all feasible matchings.

Browsers have no database connection. API authorization derives identity from an opaque, hashed server-side session and scopes assignment and anonymous-message queries to that identity. The employee response only exposes a recipient after that employee reveals it. The organizer receives roster and aggregate progress without any assignment mapping. Anonymous messages omit sender identity and timestamps. Small groups can still infer relationships from the rules, and message contents can reveal the author if they include identifying details.

This implementation uses a single Node service and SQLite rather than the recommended Next.js, Supabase and Vercel stack. SQLite does not provide PostgreSQL row-level security policies. Keep the database and backups accessible only to the service and authorized infrastructure operators. A serverless filesystem is unsuitable for the persistent database.


## Deploy on Netlify

This project serves its static files from `public` and runs the private API at `/api/*` through a Netlify Function. Local development can continue using SQLite. The deployed API uses PostgreSQL and initializes its schema in a transaction. With a new database and the default `SEED_PARTICIPANTS=true`, it initializes a draft event. This share copy starts with an empty roster. It does not copy any local test accounts, sessions, messages, or state by itself.

1. Sign in to Netlify and create or link a project. Use the directory containing this README as the project root. Set the Functions runtime to Node 24 if the project uses a different runtime.
2. Use Netlify Database on an eligible plan, or set a pooled PostgreSQL `DATABASE_URL` with TLS enabled. With no custom connection string the function uses Netlify’s database integration.
3. Add `APP_ORIGIN` with the project's canonical HTTPS URL, `ADMIN_EMAIL` with the organizer’s Gmail address, and `OTP_SECRET` with 32 cryptographically random bytes encoded as 64 hexadecimal characters. Keep the same OTP secret across deploys. To generate one run `node -p "require('node:crypto').randomBytes(32).toString('hex')"` and store its result in the Functions environment.
4. Set `MAIL_MODE=gmail`, `GMAIL_USER`, and `GMAIL_APP_PASSWORD` in the Functions environment. Keep the Gmail app password out of Git and the publish directory. A Netlify deploy must never include the private local `.env` file in its public files.
5. Use production-context environment variables. Select the Functions-only scope where the Netlify plan supports granular scopes, and mark the Gmail app password and OTP secret as secrets.
6. Deploy from the linked project using `netlify deploy --prod --context production`. In Project visibility, allow production visitors to reach the app’s sign-in page. Verify `/api/event`, then request a code for an authorized test recipient and check inbox placement before sharing the site with employees.

See the [Netlify Database setup guide](https://docs.netlify.com/build/data-and-storage/netlify-database/getting-started/) and [Netlify Functions environment variables](https://docs.netlify.com/build/functions/environment-variables/).

## Vercel frontend

Deploy `vercel.json` and `public/` to Vercel. The API rewrite uses the production Netlify service, which continues to own authentication, Gmail delivery, and PostgreSQL. Set `ADDITIONAL_APP_ORIGIN` in Netlify to the exact HTTPS production URL on Vercel and redeploy Netlify after changing it. Both sites use the same roster and draw, with separate sign-in cookies for each hostname.

## Employee email setup

Participants can use **Sign up for gifts** to enter a name and email. The server saves the signup and adds it to the roster after the participant verifies the emailed code. Signup closes when the organizer launches the draw. Organizers sign in at **/admin**. After the draw, each participant can open their private match and see a short suggestion based on the wishlist.

Employees can request a sign-in code from **Find my match** using their roster email. To use another inbox, select **Set up or change email**. The site sends a one-time setup key to the email already on their roster entry. After entering the key on the same page, they choose an email address and verify the sign-in code sent there. They can use their linked address for future sign-ins. For a roster entry without an email, the organizer can select **Create setup key** and share the key privately with that employee.

## Verify

```sh
npm install
npm test
npm run test:browser
```

The backend tests create isolated SQLite databases and synthetic accounts. The browser tests use installed Chrome or Edge on Windows, or Playwright Chromium on other hosts. Run `npx playwright install chromium` if needed, or set `CHROMIUM_PATH`. The tests do not use the employee roster or send real email. Use `SCREENSHOT_DIR` to save local browser screenshots.

## Research and design

- The exchange flow follows standard Secret Santa mechanics: one gift per giver, one recipient per draw, a shared budget, and a private reveal. [Elfster exchange workflow](https://www.elfster.com/how-elfster-works/) · [DrawNames self-assignment rules](https://www.drawnames.com/features/never-draw-your-own-name)
- The holiday poster direction uses original flat illustrations, a red panel framed by pine green, and a sealed-envelope reveal. The supplied Libre Baskerville and Petit Formal Script fonts are served locally with their OFL licenses in the licenses directory.
- The hero snowfall is an adaptation of the [Bundui snowfall example](https://shadcn-explorer.inaridiy.com/c/bundui/snowfall-animation) for this plain JavaScript site. You can pause it, and it stops when the poster is off-screen or the browser requests reduced motion.
- [Node SQLite documentation](https://nodejs.org/api/sqlite.html) · [Resend Email API](https://resend.com/features/email-api)
