# HMP Hiring

The team's hiring site: candidates, interview scores and interview notes in one place.

**Site:** https://handymanmarketingpros.github.io/hiring/

## Who can see it

Sign in with a Handyman Marketing Pros Google account (`@handymanmarketingpros.com`). The rule is enforced in the HMP Brain database, not in this page, so any other account signs in to an empty "No access" screen.

This repository is public, and that is fine: it holds only the page's code. No candidate information lives here. Everything is read from the HMP Brain after sign-in. The key in `app.js` is a publishable key, which is meant to be shipped in web pages and grants nothing without a team sign-in.

## Pages

- **Candidates**: everyone who is interviewing or scored, then the full list with a stage filter and search.
- **A candidate**: scores from each interviewer with the notes behind them, the AI's separate assessment, interview notes, the transcript and resume, and a form to add or update your own scores and notes.
- **Board**: every candidate as a card in a column for their stage. Drag a card to another column, or use the Move menu on the card, to move someone. Each move asks for an optional note and is logged with the mover's name. Nothing is sent to the candidate.
- **Compare**: scored candidates side by side.

## How it works

- `index.html`, `styles.css`, `app.js`: the whole site. No build step.
- `vendor/supabase.js`: supabase-js 2.121.0, kept here so the site does not depend on a CDN.
- Data comes from a few functions in the HMP Brain (Supabase): `hiring_site_data()` reads everything the pages show, `save_hiring_scorecard()` adds a scorecard and notes under the signed-in person's name, `move_hiring_stage()` moves a candidate to another stage and logs it under their name, and `is_hmp_team()` is the access rule the hiring tables use.
- "Our score" is the average of every 1 to 5 score the team gave. The AI's score is always shown separately and never counts toward it. Both are worked out in the database.

## Changing it

Edit the files and push to `main`; GitHub Pages republishes in about a minute. The look follows the HMP client portal and brand guide (navy bar and hero, white cards, blue buttons, Poppins and Roboto). When `styles.css` or `app.js` changes, raise the `?v=` number on their links in `index.html` so browsers fetch the new files.

## One-time setup

1. GitHub: Settings → Pages → Deploy from a branch → `main`, `/ (root)`.
2. Google Cloud: an OAuth client (Web application) with redirect URI `https://ofrfuxsjaijetceldrmv.supabase.co/auth/v1/callback`.
3. Supabase: Authentication → Sign In / Providers → Google turned on with that client's ID and secret, and `https://handymanmarketingpros.github.io/hiring/` added under URL Configuration → Redirect URLs.
