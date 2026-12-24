-- What a person did by hand with a series (status, position, rewatch) plus a
-- disposable snapshot of its metadata. NULL status means automatic: the
-- in-progress state is derived from episode_progress at read time.
create table if not exists series_tracking (
  user_id uuid not null references users(id) on delete cascade,
  tmdb_id integer not null check (tmdb_id > 0),
  status text check (status in ('in_progress', 'cleared')),
  status_at timestamptz,
  position_season integer check (position_season >= 0),
  position_episode integer check (position_episode > 0),
  position_at timestamptz,
  rewatch boolean not null default false,
  rewatch_end_season integer check (rewatch_end_season > 0),
  rewatch_end_episode integer check (rewatch_end_episode > 0),
  series_snapshot jsonb,
  primary key (user_id, tmdb_id),
  check ((status is null) = (status_at is null)),
  check ((position_season is null) = (position_episode is null) and (position_season is null) = (position_at is null)),
  check ((rewatch_end_season is null) = (rewatch_end_episode is null))
);
-- Only the backend's database connection accesses this table, not browser roles.
alter table series_tracking enable row level security;
