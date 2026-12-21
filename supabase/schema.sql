-- Vineyard Log: database setup for Supabase.
-- Paste this whole file into Supabase > SQL Editor > New query, then Run.
-- Safe to run again: it only creates what is missing.

-- Who may use the app. Add each person's email here (see bottom of file).
create table if not exists public.members (
  email text primary key,
  role text not null default 'editor' check (role in ('editor','viewer')),
  added_at timestamptz not null default now()
);

create or replace function public.is_member() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.members where lower(email) = lower(auth.jwt()->>'email'));
$$;

create or replace function public.is_editor() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.members
                 where lower(email) = lower(auth.jwt()->>'email') and role = 'editor');
$$;

-- The very first person to sign in becomes the owner (editor) automatically.
create or replace function public.claim_first_member() returns text
language plpgsql security definer set search_path = public as $$
declare e text := lower(auth.jwt()->>'email');
begin
  if e is null then return null; end if;
  if not exists (select 1 from public.members) then
    insert into public.members (email, role) values (e, 'editor');
  end if;
  return (select role from public.members where lower(email) = e);
end $$;
grant execute on function public.claim_first_member() to authenticated;

-- Vineyard-wide settings (location stays here, behind login, not in the public code)
create table if not exists public.settings (
  id int primary key default 1 check (id = 1),
  vineyard_name text not null default 'Family Vineyard',
  lat double precision,
  lon double precision,
  timezone text not null default 'America/Los_Angeles'
);

create table if not exists public.blocks (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  variety text,
  clone text,
  rootstock text,
  planted_year int,
  status text not null default 'active' check (status in ('active','fallow','removed')),
  stage_override text,          -- observed growth stage; null = use the calendar
  area_acres numeric,
  row_spacing_ft numeric,
  vine_spacing_ft numeric,
  polygon jsonb,                -- [[lat,lon], ...]
  color text,
  notes text,
  created_at timestamptz not null default now()
);

create or replace function public.tags_text(text[]) returns text
language sql immutable as $$ select coalesce(array_to_string($1, ' '), '') $$;

-- Everything you log: notes, recordings, photos, spreadsheets, documents, tasks
create table if not exists public.records (
  id uuid primary key default gen_random_uuid(),
  record_date date not null default current_date,
  kind text not null default 'note',
  title text not null,
  body text,
  tags text[] not null default '{}',
  block_id uuid references public.blocks(id) on delete set null,
  file_path text,
  file_name text,
  file_type text,
  file_size bigint,
  extracted_text text,          -- e.g. spreadsheet contents, so search finds them
  created_by text default (auth.jwt()->>'email'),
  created_at timestamptz not null default now(),
  search tsvector generated always as (
    setweight(to_tsvector('english', coalesce(title,'')), 'A') ||
    setweight(to_tsvector('english', public.tags_text(tags)), 'A') ||
    setweight(to_tsvector('english', coalesce(body,'')), 'B') ||
    setweight(to_tsvector('english', coalesce(file_name,'')), 'C') ||
    setweight(to_tsvector('english', left(coalesce(extracted_text,''), 200000)), 'D')
  ) stored
);
create index if not exists records_search_idx on public.records using gin (search);
create index if not exists records_date_idx on public.records (record_date desc);

-- Numbers that get charted over the years: brix, pH, TA, yield, pruning weight...
create table if not exists public.measurements (
  id uuid primary key default gen_random_uuid(),
  record_id uuid references public.records(id) on delete cascade,
  block_id uuid references public.blocks(id) on delete set null,
  measured_on date not null default current_date,
  metric text not null,
  value numeric not null,
  unit text,
  created_at timestamptz not null default now()
);
create index if not exists measurements_metric_idx on public.measurements (metric, measured_on);
-- Measurement sheets (Measure page): spread of repeated readings and the sheet's category
alter table public.measurements add column if not exists n int;            -- how many readings were averaged
alter table public.measurements add column if not exists sd numeric;       -- standard deviation of those readings
alter table public.measurements add column if not exists category text;    -- soil, nutrition, water, canopy, fruit...
alter table public.measurements add column if not exists note text;        -- raw readings, or 'calculated'
-- Map imagery keys (Mapbox token, Google key, drone tile URL), kept behind the login
alter table public.settings add column if not exists map jsonb;
-- Map spot for a log entry (disease scouting heatmap, photo locations)
alter table public.records add column if not exists lat double precision;
alter table public.records add column if not exists lon double precision;
-- Drone flight path for a log entry, from DJI's .SRT file: [[lat,lon], ...]
alter table public.records add column if not exists track jsonb;
-- Drone camera details for a photo: height above takeoff (m), camera pitch and heading (degrees)
alter table public.records add column if not exists drone jsonb;
create index if not exists measurements_block_idx on public.measurements (block_id, metric, measured_on);

-- Daily weather saved by the app each time it loads, so history builds up over the years
create table if not exists public.weather_daily (
  day date primary key,
  tmax_f numeric, tmin_f numeric, precip_in numeric, et0_in numeric, wind_mph numeric,
  updated_at timestamptz not null default now()
);

-- Row level security: only members can read, only editors can write
do $$
declare t text;
begin
  foreach t in array array['settings','blocks','records','measurements','weather_daily'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "members read" on public.%I', t);
    execute format('drop policy if exists "editors write" on public.%I', t);
    execute format('create policy "members read" on public.%I for select to authenticated using (public.is_member())', t);
    execute format('create policy "editors write" on public.%I for all to authenticated using (public.is_editor()) with check (public.is_editor())', t);
  end loop;
end $$;
alter table public.members enable row level security;
drop policy if exists "members see members" on public.members;
create policy "members see members" on public.members for select to authenticated using (public.is_member());

-- Private file storage
insert into storage.buckets (id, name, public) values ('vineyard-files', 'vineyard-files', false)
on conflict (id) do nothing;
drop policy if exists "vineyard members read files" on storage.objects;
drop policy if exists "vineyard editors add files" on storage.objects;
drop policy if exists "vineyard editors delete files" on storage.objects;
create policy "vineyard members read files" on storage.objects for select to authenticated
  using (bucket_id = 'vineyard-files' and public.is_member());
create policy "vineyard editors add files" on storage.objects for insert to authenticated
  with check (bucket_id = 'vineyard-files' and public.is_editor());
create policy "vineyard editors delete files" on storage.objects for delete to authenticated
  using (bucket_id = 'vineyard-files' and public.is_editor());

-- The first person to sign in becomes the owner. To add more people later:
--   insert into public.members (email, role) values ('name@example.com', 'editor');  -- or 'viewer'
