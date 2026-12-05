-- Disposable synthetic test fixture only; not a migration or deployment script.
begin;
create schema explore_study_private;
revoke all on schema explore_study_private from public;
create table explore_study_private.owned_studies (
  id uuid primary key,
  owner_issuer text not null check (length(owner_issuer) > 0),
  owner_subject text not null check (length(owner_subject) > 0),
  title text not null,
  study jsonb not null,
  file_name text not null,
  file_bytes bytea not null check (octet_length(file_bytes) between 1 and 65536),
  save_request_key uuid,
  save_request_hash text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index owned_studies_owner_idx on explore_study_private.owned_studies(owner_issuer, owner_subject, updated_at desc);
create unique index owned_studies_owner_save_request_idx on explore_study_private.owned_studies(owner_issuer, owner_subject, save_request_key) where save_request_key is not null;
alter table explore_study_private.owned_studies enable row level security;
revoke all on explore_study_private.owned_studies from public;
grant usage on schema explore_study_private to explore_study_service;
grant select, insert, update on explore_study_private.owned_studies to explore_study_service;
-- The synthetic service performs owner checks in application queries.
create policy study_service on explore_study_private.owned_studies for all to explore_study_service using (true) with check (true);
commit;
