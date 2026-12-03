-- ============================================================================
-- ROLLBACK of db/add_group_attempt_sharing.sql  (VewAI-prod)
-- Before it was applied (2026-12-03) none of these objects existed, so going back
-- means dropping them. WARNING: this deletes every join code and every
-- collaborator row (who joined which group attempt). Attempts, messages and
-- feedback themselves are not touched.
-- ============================================================================
begin;

do $$
begin
  if to_regclass('public.followups') is not null then
    execute 'drop policy if exists "Owners and collaborators can view followups" on public.followups';
  end if;
end $$;
drop policy if exists "Owners and collaborators can view attempt feedback" on public.attempt_feedback;
drop policy if exists "Owners and collaborators can view attempt messages" on public.attempt_messages;
drop policy if exists "Owners and collaborators can view attempts" on public.attempts;

drop table if exists public.attempt_collaborators;

drop function if exists public.is_attempt_collaborator(uuid);
drop function if exists public.is_attempt_owner(uuid);

drop trigger if exists set_attempt_join_code on public.attempts;
drop function if exists public.set_attempt_join_code();

alter table public.attempts drop constraint if exists attempts_join_code_format;
alter table public.attempts drop column if exists join_code;

commit;
