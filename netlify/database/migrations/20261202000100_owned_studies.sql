-- Legacy imported_datasets have no trustworthy owner and are deliberately not adopted.
create table if not exists owned_studies (
  id uuid primary key,
  owner_issuer text not null check (length(owner_issuer) > 0),
  owner_subject text not null check (length(owner_subject) > 0),
  title text not null,
  study jsonb not null,
  file_name text not null,
  file_bytes bytea not null check (octet_length(file_bytes) between 1 and 65536),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists owned_studies_owner_idx on owned_studies(owner_issuer, owner_subject, updated_at desc);
revoke all on owned_studies from public;
