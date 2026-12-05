-- Disposable local rehearsal only. Never apply as a hosted migration.
-- One immutable initial metadata record per completed batched study.
create table explore_study_private.batched_study_revisions (
 study_id uuid primary key references explore_study_private.resumable_studies(id),
 revision_id uuid not null unique,
 label text not null check (label = 'Initial revision'),
 row_count integer not null check (row_count between 1 and 1000000),
 created_at timestamptz not null default now()
);
alter table explore_study_private.batched_study_revisions enable row level security;
revoke all on explore_study_private.batched_study_revisions from public;
grant select, insert on explore_study_private.batched_study_revisions to explore_study_service;
create policy study_service_revision_read on explore_study_private.batched_study_revisions for select to explore_study_service using (true);
create policy study_service_revision_insert on explore_study_private.batched_study_revisions for insert to explore_study_service with check (true);
