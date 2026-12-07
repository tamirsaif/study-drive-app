-- Study Drive: the drives table. Run this once in Supabase → SQL Editor.
-- Each row is one finished drive. Row-level security means a signed-in person can
-- only read, add and delete their own rows, even though the browser holds the
-- public (anon) key.

create table if not exists public.drives (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  started_at timestamptz not null,
  planned_minutes integer not null check (planned_minutes between 1 and 600),
  studied_seconds integer not null check (studied_seconds >= 0),
  distance_km real not null check (distance_km >= 0),
  completed boolean not null,
  city text not null,
  time_of_day text not null,
  weather text not null,
  traffic text not null,
  route text not null,
  created_at timestamptz not null default now()
);

create index if not exists drives_user_started on public.drives (user_id, started_at desc);

alter table public.drives enable row level security;

create policy "Read own drives" on public.drives
  for select using (auth.uid() = user_id);
create policy "Add own drives" on public.drives
  for insert with check (auth.uid() = user_id);
create policy "Delete own drives" on public.drives
  for delete using (auth.uid() = user_id);
