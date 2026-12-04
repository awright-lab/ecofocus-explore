-- Proposed preview-only InsightCanvas schema. Apply only after review; do not
-- put this file in the automatic Netlify migrations directory.
begin;

-- No login or role membership is created by this migration.
create role explore_frequency_report_source_reader nologin nosuperuser nobypassrls nocreatedb nocreaterole noinherit;
create role explore_frequency_report_service nologin nosuperuser nobypassrls nocreatedb nocreaterole noinherit;
do $$begin
  if not exists (select 1 from pg_class where oid='explore_study_private.owned_studies'::regclass and relrowsecurity)
  then raise exception 'Owned studies must already have row level security'; end if;
end$$;
grant usage on schema explore_study_private to explore_frequency_report_source_reader, explore_frequency_report_service;
grant select (id,owner_issuer,owner_subject,study,file_name,file_bytes)
  on explore_study_private.owned_studies to explore_frequency_report_source_reader;
create policy frequency_report_source_read on explore_study_private.owned_studies
  for select to explore_frequency_report_source_reader using (
    owner_issuer = current_setting('explore.report_issuer',true)
    and owner_subject = current_setting('explore.report_subject',true)
  );

-- The view owner is not the table owner and has no RLS bypass. The service
-- is granted only the bounded view, never the original file or base table.
create view explore_study_private.frequency_report_sources with (security_barrier=true) as
  select id,owner_issuer,owner_subject,study,file_name,octet_length(file_bytes) as file_size
  from explore_study_private.owned_studies
  where owner_issuer = current_setting('explore.report_issuer',true)
    and owner_subject = current_setting('explore.report_subject',true)
    and lower(file_name) like '%.csv' and octet_length(file_bytes) between 1 and 65536
    and octet_length(study::text)<=262144;
grant create on schema explore_study_private to explore_frequency_report_source_reader;
alter view explore_study_private.frequency_report_sources owner to explore_frequency_report_source_reader;
revoke create on schema explore_study_private from explore_frequency_report_source_reader;
revoke all on explore_study_private.frequency_report_sources from public;
grant select on explore_study_private.frequency_report_sources to explore_frequency_report_service;

create table explore_study_private.alpha_frequency_reports (
  owner_issuer text not null, owner_subject text not null,
  id uuid not null, study_id uuid not null references explore_study_private.owned_studies (id),
  field_index integer not null check (field_index between 0 and 4999),
  field_id text not null check (octet_length(field_id) between 1 and 256),
  source_revision text not null check (source_revision ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  primary key (owner_issuer,owner_subject,id)
);
create index frequency_reports_by_study on explore_study_private.alpha_frequency_reports
  (owner_issuer,owner_subject,study_id,created_at desc,id);
revoke all on explore_study_private.alpha_frequency_reports from public;
alter table explore_study_private.alpha_frequency_reports enable row level security;
alter table explore_study_private.alpha_frequency_reports force row level security;
create policy frequency_reports_read on explore_study_private.alpha_frequency_reports for select
  to explore_frequency_report_service using (
    owner_issuer = current_setting('explore.report_issuer',true) and
    owner_subject = current_setting('explore.report_subject',true)
  );
create policy frequency_reports_insert on explore_study_private.alpha_frequency_reports for insert
  to explore_frequency_report_service with check (
    owner_issuer = current_setting('explore.report_issuer',true) and
    owner_subject = current_setting('explore.report_subject',true) and exists (
      select 1 from explore_study_private.frequency_report_sources s
      where (s.id,s.owner_issuer,s.owner_subject) =
        (alpha_frequency_reports.study_id,alpha_frequency_reports.owner_issuer,alpha_frequency_reports.owner_subject)
    )
  );
grant select,insert on explore_study_private.alpha_frequency_reports to explore_frequency_report_service;
commit;
