-- Reviewed, manually applied migration. Never run automatically. No identity or
-- credentials are supplied here: the empty configuration and NOLOGIN role fail closed.
begin;
create role explore_alpha_study_service nologin noinherit nocreatedb nocreaterole noreplication nobypassrls;
-- Perform the visibility checks after granting the target schema's usage:
-- otherwise PUBLIC privileges on other relations in it can be missed.
grant usage on schema explore_study_private to explore_alpha_study_service;

-- Fail rather than silently weaken an existing table or alter any existing role.
do $$ begin
  if not exists (select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='explore_study_private' and c.relname='owned_studies'
      and c.relkind='r' and c.relrowsecurity) then
    raise exception 'Expected RLS-enabled Study Library table is absent';
  end if;
  if has_schema_privilege('explore_alpha_study_service','explore_study_private','CREATE')
     or has_table_privilege('explore_alpha_study_service','explore_study_private.owned_studies','DELETE')
     or has_table_privilege('explore_alpha_study_service','explore_study_private.owned_studies','TRUNCATE')
     or has_table_privilege('explore_alpha_study_service','explore_study_private.owned_studies','REFERENCES')
     or has_any_column_privilege('explore_alpha_study_service','explore_study_private.owned_studies','REFERENCES')
     or has_table_privilege('explore_alpha_study_service','explore_study_private.owned_studies','TRIGGER') then
    raise exception 'PUBLIC grants give the alpha role unexpected privileges';
  end if;
  -- NOINHERIT does not suppress PUBLIC grants. Fail closed if those grants
  -- already expose unrelated application relations or privileged functions.
  if exists (select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname not in ('pg_catalog','information_schema')
      and n.nspname not like 'pg\_%' escape '\'
      and c.relkind in ('r','p','v','m','f','S')
      and not (n.nspname='explore_study_private' and c.relname='owned_studies')
      and has_schema_privilege('explore_alpha_study_service',n.oid,'USAGE')
      and case when c.relkind='S' then
        has_sequence_privilege('explore_alpha_study_service',c.oid,'USAGE,SELECT,UPDATE')
      else has_table_privilege('explore_alpha_study_service',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
        or has_any_column_privilege('explore_alpha_study_service',c.oid,'SELECT,INSERT,UPDATE,REFERENCES') end) then
    raise exception 'PUBLIC grants expose unrelated relations to the alpha role';
  end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname not in ('pg_catalog','information_schema')
      and n.nspname not like 'pg\_%' escape '\'
      and p.prosecdef and has_schema_privilege('explore_alpha_study_service',n.oid,'USAGE')
      and has_function_privilege('explore_alpha_study_service',p.oid,'EXECUTE')) then
    raise exception 'PUBLIC grants expose privileged functions to the alpha role';
  end if;
  if exists (select 1 from pg_namespace n where n.nspname not in ('pg_catalog','information_schema')
      and n.nspname not like 'pg\_%' escape '\'
      and has_schema_privilege('explore_alpha_study_service',n.oid,'CREATE')) then
    raise exception 'PUBLIC grants allow the alpha role to create schema objects';
  end if;
end $$;

create schema explore_alpha_private;
revoke all on schema explore_alpha_private from public;
create table explore_alpha_private.approved_account (
  singleton boolean primary key default true check (singleton),
  issuer text not null check (issuer ~ '^https://[a-z]{20}[.]supabase[.]co/auth/v1$'),
  subject uuid not null
);
revoke all on explore_alpha_private.approved_account from public;
grant usage on schema explore_alpha_private to explore_alpha_study_service;
grant select on explore_alpha_private.approved_account to explore_alpha_study_service;
grant select, insert, update on explore_study_private.owned_studies to explore_alpha_study_service;

-- Restrictive policy is ANDed with all permissive policies, including any
-- future PUBLIC policy. Identity is administered in a separate read-only table,
-- never taken from a caller-set session variable.
create policy alpha_account_guard on explore_study_private.owned_studies
  as restrictive for all to explore_alpha_study_service
  using (exists (select 1 from explore_alpha_private.approved_account a
    where a.issuer=owned_studies.owner_issuer and a.subject::text=owned_studies.owner_subject))
  with check (exists (select 1 from explore_alpha_private.approved_account a
    where a.issuer=owned_studies.owner_issuer and a.subject::text=owned_studies.owner_subject));
create policy alpha_select on explore_study_private.owned_studies for select to explore_alpha_study_service using (true);
create policy alpha_insert on explore_study_private.owned_studies for insert to explore_alpha_study_service with check (true);
create policy alpha_update on explore_study_private.owned_studies for update to explore_alpha_study_service using (true) with check (true);
commit;
