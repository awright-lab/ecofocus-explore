-- Disposable Postgres test fixture only. This file is not a hosted migration.
create schema if not exists explore_study_private;
create table explore_study_private.direct_csv_studies (
  owner_issuer text not null,
  owner_subject text not null,
  import_id uuid not null,
  title text not null check (char_length(title) between 1 and 200),
  file_size integer not null check (file_size between 1 and 10485760),
  created_at timestamptz not null default now(),
  published boolean not null default false,
  header jsonb, width integer, row_count integer, page_count integer, file_sha256 text,
  primary key (owner_issuer,owner_subject,import_id),
  check (not published or (coalesce(jsonb_typeof(header)='array',false) and
    coalesce(width between 1 and 5000,false) and coalesce(row_count between 1 and 100000,false)
    and coalesce(page_count between 1 and row_count,false)
    and coalesce(file_sha256 ~ '^[a-f0-9]{64}$',false)))
);
create table explore_study_private.direct_csv_batches (
  owner_issuer text not null,
  owner_subject text not null,
  import_id uuid not null,
  page integer not null check (page between 0 and 99999),
  rows jsonb not null check (jsonb_typeof(rows)='array' and jsonb_array_length(rows) between 1 and 100),
  primary key (owner_issuer,owner_subject,import_id,page),
  foreign key (owner_issuer,owner_subject,import_id)
    references explore_study_private.direct_csv_studies(owner_issuer,owner_subject,import_id)
);
alter table explore_study_private.direct_csv_studies enable row level security;
alter table explore_study_private.direct_csv_studies force row level security;
alter table explore_study_private.direct_csv_batches enable row level security;
alter table explore_study_private.direct_csv_batches force row level security;
