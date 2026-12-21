# Vineyard Log

A web app for keeping everything about the vineyard in one place: notes, voice memos, video,
photos, spreadsheets, lab results, sprays and harvests, all searchable and tied to a block and a date.
It also pulls live weather for the vineyard and explains what the forecast means for the vines,
adjusting to each block's growth stage and vine age as the vineyard matures.

- **Today**: current weather, 10-day forecast, vine guidance (frost, heat, rain and disease,
  powdery mildew risk, water deficit, wind), season growing degree days and rainfall, block status.
- **Log**: add anything with a file, block, date, tags and measurements; full-text search (including
  the contents of spreadsheets); filter by type, block and date; play audio and video, preview spreadsheets.
- **Measure**: measurement sheets from viticulture coursework (soil tests, petiole nutrients, stem water
  potential, phenology, young-vine growth, canopy and point quadrat, pruning weights and Ravaz, bud dissection,
  crop estimates, brix/pH/TA, disease and pest scouting, cover crop). Several readings in one box are averaged and
  their spread kept. Today suggests the sheets that fit each block's growth stage and vine age. Sheets live in
  `js/protocols.js`; add a line there to add a measurement.
- **Scout map**: in the field, *Report what I see* takes a photo, records what it is and how bad, and pins it
  where you stand (phone location). The map turns those reports, plus scouting sheets, into a disease and pest
  pressure heatmap, filterable by problem and time.
- **Photos to take** (Today): a checklist of photos that keep the record complete for each block's stage and
  vine age; it checks itself off when the photo is saved. The list lives in `js/photos.js`.
- **Blocks**: satellite map; draw a block's outline and its acreage is calculated; variety, clone,
  rootstock, planting year, spacing (vine count estimate), status, observed growth stage.
- **Data**: GDD, temperature, monthly rainfall, any logged measurement by block over time, yield per acre.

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
