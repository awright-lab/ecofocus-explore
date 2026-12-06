-- First disable the alpha at Netlify and revoke sessions. Stop all alpha DB
-- connections; NOLOGIN alone does not terminate already active sessions.
begin;
alter role explore_alpha_study_service nologin;
drop policy alpha_update on explore_study_private.owned_studies;
drop policy alpha_insert on explore_study_private.owned_studies;
drop policy alpha_select on explore_study_private.owned_studies;
drop policy alpha_account_guard on explore_study_private.owned_studies;
revoke select, insert, update on explore_study_private.owned_studies from explore_alpha_study_service;
revoke usage on schema explore_study_private from explore_alpha_study_service;
revoke select on explore_alpha_private.approved_account from explore_alpha_study_service;
revoke usage on schema explore_alpha_private from explore_alpha_study_service;
drop table explore_alpha_private.approved_account;
drop schema explore_alpha_private;
drop role explore_alpha_study_service;
commit;
