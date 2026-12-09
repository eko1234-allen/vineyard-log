# Vineyard Log

A web app for keeping everything about the vineyard in one place: notes, voice memos, video,
photos, spreadsheets, lab results, sprays and harvests, all searchable and tied to a block and a date.
It also pulls live weather for the vineyard and explains what the forecast means for the vines,
adjusting to each block's growth stage and vine age as the vineyard matures.

- **Today**: current weather, 10-day forecast, vine guidance (frost, heat, rain and disease,
  powdery mildew risk, water deficit, wind), season growing degree days and rainfall, block status.
- **Log**: add anything with a file, block, date, tags and measurements; full-text search (including
  the contents of spreadsheets); filter by type, block and date; play audio and video, preview spreadsheets.
- **Blocks**: satellite map; draw a block's outline and its acreage is calculated; variety, clone,
  rootstock, planting year, spacing (vine count estimate), status, observed growth stage.
- **Data**: GDD, temperature, monthly rainfall, any logged measurement by block over time, yield per acre.

## How it's built

Plain HTML/CSS/JavaScript, no build step. Hosted on GitHub Pages.
[Supabase](https://supabase.com) stores the database, files and sign-in. Weather comes from
[Open-Meteo](https://open-meteo.com) (free, no key). Map imagery is Esri World Imagery.

The code holds no private data. The vineyard's location, blocks and records live in Supabase,
visible only to signed-in people on the `members` list.

## Setup

1. Create a Supabase project. In **SQL Editor**, run `supabase/schema.sql`, then add yourself:
   `insert into members (email) values ('you@example.com');`
2. In **Authentication > URL Configuration**, set the Site URL to the GitHub Pages address.
3. Copy the Project URL and the anon/publishable key into `js/config.js`.
4. Open the site, enter your email, click the link you receive.

Without keys in `js/config.js`, the app runs in demo mode (data stays in your browser).

## Adding people

`insert into members (email, role) values ('name@example.com', 'editor');` (or `'viewer'` for read-only).

## Free plan limits (Supabase)

About 500 MB database, 1 GB of files, 50 MB per file. The project pauses after a week without use;
restore it from the Supabase dashboard. Large video libraries will need the paid plan.

## Tuning the guidance

Thresholds (frost, heat, heavy rain, wind) are at the top of `js/guide.js`.
