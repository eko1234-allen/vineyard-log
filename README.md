# Vineyard Log

A web app for keeping everything about the vineyard in one place: notes, voice memos, video,
photos, spreadsheets, lab results, sprays and harvests, all searchable and tied to a block and a date.
It also pulls live weather for the vineyard and explains what the forecast means for the vines,
adjusting to each block's growth stage and vine age as the vineyard matures.

Five sections:

- **Today**: weather and 10-day forecast, risks this week (disease, pests, frost, erosion), what the weather means for
  the vines, wines that need attention, photos to take and sheets to measure.
- **Vineyard**: the vineyard in 3D from the block outlines, and a close-up vine with its parts. A date slider plays the
  season using measured weather, the 16-day forecast, then typical or what-if weather. Below it: growth charts and key
  dates with a likely range, risks by block, *Try a practice* (pruning, water, cover crop, sprays, compost, tillage)
  against the current plan, sheep planning, and how it all works. *Block map* holds outlines and block facts.
- **Scout**: photo reports pinned where you stand and a problem heatmap; every photo in one gallery with zoom and a
  then-and-now slider; drone photos, video and 3D models.
- **Cellar**: bin-by-bin harvest weigh-in with season totals per block, and wine lots with readings, actions,
  ferment curves, alerts and calculators.
- **Records**: the searchable log, measurement sheets from viticulture coursework, and charts.

## Code map

`js/sim.js` is the growth, disease, pest, practice, sheep and ferment model (no page code; sources are linked beside each
rule). `js/season.js` builds the weather it runs on. `js/simulate.js` is its page. `js/field3d.js`, `js/vine3d.js` and
`js/kit3d.js` draw the 3D views (three.js), and `js/near.js` swaps in full-detail plants close to the camera. `js/vines.js` gives every vine in a measured block its own
number, card, history and place on the row map; `splat.html` shows phone scans of single vines. `js/cellar.js` and `js/gallery.js` are the Cellar and Photos pages.
`js/data.js` stores everything; named documents (block facts, the plan, wine lots) are hidden log entries of kind
`appdata`, so features don't need new database columns. The model gives direction and timing, not exact amounts.

A private *setup file* (JSON, `_file: "vineyard-profile"`) can fill in block nicknames, plant source, soil, cover crop,
trees, buildings and wines. Load it from Today or Vineyard settings. Never commit one.

For a release, change the version stamp everywhere it appears: every `?v=`, `CACHE` in `sw.js` and `version.json`.

## Sharper map imagery

Every map has a layers button (top right). Esri World Imagery and Esri Clarity work with no key. For sharper
imagery, add keys in **Blocks > Vineyard settings > Map imagery**: a free Mapbox public token (no card), a Google
Map Tiles API key, or later a drone map's XYZ tile URL. Keys are stored in Supabase behind the login.

## How it's built

Plain HTML/CSS/JavaScript, no build step. Hosted on GitHub Pages.
[Supabase](https://supabase.com) stores the database, files and sign-in. Weather comes from
[Open-Meteo](https://open-meteo.com) (free, no key). Map imagery is Esri World Imagery.

The code holds no private data. The vineyard's location, blocks and records live in Supabase,
visible only to signed-in people on the `members` list.

## Setup

1. Create a Supabase project. In **SQL Editor**, run `supabase/schema.sql`.
2. Copy the Project URL and the anon/publishable key into `js/config.js`.
3. Open the site and press **Create account**. The first account becomes the owner.
4. Optional: in **Authentication > URL Configuration**, set the Site URL to the GitHub Pages
   address so confirmation emails link back to the app.

Without keys in `js/config.js`, the app runs in demo mode (data stays in your browser).

## Adding people

`insert into members (email, role) values ('name@example.com', 'editor');` (or `'viewer'` for read-only).

## Free plan limits (Supabase)

About 500 MB database, 1 GB of files, 50 MB per file. The project pauses after a week without use;
restore it from the Supabase dashboard. Large video libraries will need the paid plan.

## Tuning the guidance

Thresholds (frost, heat, heavy rain, wind) are at the top of `js/guide.js`.

## Install as an app

The site is an installable web app (`manifest.webmanifest`, `sw.js`, `icons/`). The Today page shows an
"Use Vineyard Log as an app" card: Chrome and Edge get an Install button; on iPhone or iPad it's Share, then
Add to Home Screen; on a Mac in Safari it's File, then Add to Dock. The service worker always asks the network
first, so new releases show up right away; it only falls back to the saved copy when offline. When you add a
new file under `js/`, add it to `SHELL` in `sw.js` and bump `CACHE` there along with the `?v=` numbers.

## Releasing an update

Every release uses one stamp (e.g. `2026122102`): put it in every `?v=` (index.html and the imports in `js/`),
in `CACHE` in `sw.js`, and in `version.json`. Open copies of the app check `version.json` when they come back
into view (and every 30 minutes) and show an **Update now** bar when it is newer than the stamp they were loaded with.

New details on a log entry go in `records.extra` (jsonb) rather than new columns, so releases don't need SQL.

## Drone photos and video

The Drone tab imports files from a DJI drone (phone or SD card): `js/drone.js` reads GPS, date, height and camera
angle (EXIF + DJI XMP), flight paths from DJI `.SRT` files, shrinks videos over the 50 MB free-plan limit in the
browser (Mediabunny / WebCodecs), and lays straight-down photos onto the map. Raise `maxUploadMB` in
`js/config.js` after moving to a paid Supabase plan. Scout > Import findings reads a CSV/JSON of
`date, lat, lon, block, problem, severity, species, note, photo` and adds each row to the heatmap.
