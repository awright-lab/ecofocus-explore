-- Disposable local rehearsal only. Never apply as a hosted migration.
create table explore_study_private.batched_copy_receipts (
 owner_issuer text not null, owner_subject text not null, operation_key uuid not null,
 source_id uuid not null references explore_study_private.resumable_studies(id),
 copy_id uuid not null unique references explore_study_private.resumable_studies(id),
 title text not null, source_bytes integer not null check (source_bytes between 1 and 524288),
 created_at timestamptz not null default now(), primary key (owner_issuer, owner_subject, operation_key)
);
alter table explore_study_private.batched_copy_receipts enable row level security;
grant select,insert on explore_study_private.batched_copy_receipts to explore_study_service;
create policy study_service on explore_study_private.batched_copy_receipts for all to explore_study_service using (true) with check (true);
