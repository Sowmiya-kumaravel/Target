# Targets 2027

A private, single-user website for 24 goals in 2027. React and Vite handle the interface, Node.js and Express serve a JSON API, and PostgreSQL stores goals and checked steps. There is no login; both servers listen only on `127.0.0.1`. Do not expose the app publicly or through a tunnel without authentication.

## Run locally

1. Install Node.js 24 and PostgreSQL, and make sure PostgreSQL is running.
2. From this directory, create a database and copy the environment template:

   ```sh
   createdb targets_2027
   cp .env.example .env
   ```

   Set `DATABASE_URL` in the local `.env` to match your PostgreSQL user and server. The URL in the template assumes a local PostgreSQL role matching your OS user. Use a dedicated database.

3. Install dependencies and start both servers:

   ```sh
   npm ci
   npm run dev
   ```

   Open `http://127.0.0.1:5173`. The API creates its tables and inserts the 24 starter goals on first startup. Restarting does not duplicate goals or clear progress.

To run the production build locally, use `npm run build && npm start`, then open `http://127.0.0.1:3001`.

## Online copy (Vercel + Neon)

The hosted site is https://targets-2027.vercel.app. It runs the same Express API as a Vercel function (`api/index.js`) and stores data in the Neon project `targets-2027` (Singapore).

- **Private access link:** Open the URL in the gitignored `.env.access-link` file on a new browser, or when your 30-day session expires. There is no login screen. Treat the full link like a password; only bookmark the plain site URL. Rotating `APP_PASSWORD` invalidates the link and existing sessions. Local use does not require a link; without `APP_PASSWORD`, the API only answers on `localhost`.
- **Environment variables on Vercel (Production):** `DATABASE_URL` (the Neon *pooled* connection string) and `APP_PASSWORD`.
- **Deploy changes:** `npx vercel deploy --prod --scope sk-9e44`.
- **Schema changes:** run `DATABASE_URL="<Neon direct connection string>" npm run db:setup` before deploying.
- **Uploads:** Vercel limits a request to 4.5 MB, so proof files must be 4 MB or smaller.

## App flow

- **Home:** See achieved and missed goal totals in progress circles, plus completion dates, reasons, and the saved progress of unfinished goals on spotlighted cards.
- **Tracker:** All goals are equal-sized cards in a full-width, four-column grid (fewer columns on smaller screens). Cards lift and show a deeper shadow on hover. Open a card, tick any finished steps, and select **Submit progress** once to save them together and update the percentage. The 24 starter goals come with preset steps, such as resume skills, passport stages, and ₹50,000 savings milestones. You can add goals and steps throughout the year, and remove a step from an open goal with its ✕ button. Each step counts equally; adding a step to an open goal can lower its percentage. You can submit step progress before January 1, but adding proof and recording achievements opens on that date.
- **Proof:** Some goals need proof before they count as achieved: the driving licence, the checkup result certificate, the financial plan, both offer letters, a desktop setup photo, a hair makeover photo or video, a marathon photo, and the name of the book. Proof counts as one more step. Files (photos, videos, or PDFs up to 4 MB; large JPEG, PNG, or WebP photos are shrunk in the browser first) are stored in PostgreSQL, so `pg_dump` backs them up too.
- **Prize:** Each achieved goal earns a virtual gold link. Earning the 24th link opens the Prize tab and unlocks the bracelet celebration, with a gold glow that stays visible whenever you revisit. The app does not prescribe when to buy or claim the physical chain.

Achievements can be recorded from **1 January 2027 (Asia/Kolkata)**. If a goal reaches 100% before then, its steps stay saved. Starting January 1, reopen the card and select **Record completion** without rechecking the steps. Unfinished and missed goals are red; achieved cards turn green on both Home and Tracker. Achieved goals get a happy emoji and missed goals get a sad one. An unfinished goal becomes missed after **31 December 2027 (Asia/Kolkata)**. You can also mark it missed with a reason during or after the year. Reopen a manually closed goal to correct it; reopening an achievement clears the completion date and unchecks its final step. After the year, you can still record a finish that actually happened in 2027 by checking all steps and entering its completion date.

The React interface loads and saves through `/api/goals`. The API applies the calendar and progress rules and writes transitions in PostgreSQL transactions. There are no separate due dates to edit. Reminders and year-end export are not part of this version.
