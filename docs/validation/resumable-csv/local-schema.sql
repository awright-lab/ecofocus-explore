-- Disposable local rehearsal only. Never run as a hosted migration.
create table explore_study_private.resumable_uploads (
 id uuid primary key, owner_issuer text not null, owner_subject text not null,
 file_name text not null, file_size integer not null check (file_size between 1 and 524288), manifest jsonb not null,
 received integer not null default 0, study_id uuid, created_at timestamptz not null default now()
);
create table explore_study_private.resumable_chunks (
 upload_id uuid not null references explore_study_private.resumable_uploads(id) on delete cascade,
 position integer not null, bytes bytea not null, sha256 text not null, primary key(upload_id,position)
);
create table explore_study_private.resumable_studies (
 id uuid primary key, owner_issuer text not null, owner_subject text not null,
 title text not null, study jsonb not null, file_name text not null, updated_at timestamptz not null default now()
);
create table explore_study_private.resumable_study_batches (
 study_id uuid not null references explore_study_private.resumable_studies(id) on delete cascade,
 batch_number integer not null, rows jsonb not null, primary key(study_id,batch_number)
);
alter table explore_study_private.resumable_uploads enable row level security;
alter table explore_study_private.resumable_chunks enable row level security;
alter table explore_study_private.resumable_studies enable row level security;
alter table explore_study_private.resumable_study_batches enable row level security;
grant select,insert,update,delete on explore_study_private.resumable_uploads, explore_study_private.resumable_chunks, explore_study_private.resumable_studies, explore_study_private.resumable_study_batches to explore_study_service;
create policy study_service on explore_study_private.resumable_uploads for all to explore_study_service using (true) with check (true);
create policy study_service on explore_study_private.resumable_chunks for all to explore_study_service using (true) with check (true);
create policy study_service on explore_study_private.resumable_studies for all to explore_study_service using (true) with check (true);
create policy study_service on explore_study_private.resumable_study_batches for all to explore_study_service using (true) with check (true);
