-- Disposable PGlite test schema. This file is not a deployment migration.
create table explore_study_private.alpha_frequency_reports (
  owner_issuer text not null,
  owner_subject text not null,
  id uuid not null,
  study_id uuid not null references explore_study_private.owned_studies (id),
  field_index integer not null check (field_index between 0 and 4999),
  field_id text not null check (octet_length(field_id) between 1 and 256),
  source_revision text not null check (source_revision ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  primary key (owner_issuer, owner_subject, id)
);
alter table explore_study_private.alpha_frequency_reports enable row level security;
alter table explore_study_private.alpha_frequency_reports force row level security;
