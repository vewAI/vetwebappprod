-- ============================================================================
-- BACKUP / ROLLBACK of db/fix_data_exposure_2026-12-03.sql  (VewAI-prod)
-- Captured from project fbqgvasmojoczpmeulqv on 2026-12-03, before any change.
--
-- Running this file restores EXACTLY the previous state of every object the fix
-- touches, including the insecure parts (marked "INSECURE"). Only run it if the
-- fix breaks something and you need to go back while a better fix is prepared.
-- ============================================================================
begin;

-- ---------------------------------------------------------------------------
-- 1. attempt_messages / attempt_feedback
-- Before: policy "Authenticated users can view all" (SELECT, authenticated, USING true)
--         on both tables. INSECURE: any signed-in user reads every transcript.
-- ---------------------------------------------------------------------------
drop policy if exists attempt_messages_select_visible_attempt on public.attempt_messages;
drop policy if exists attempt_feedback_select_visible_attempt on public.attempt_feedback;

create policy "Authenticated users can view all" on public.attempt_messages
  as permissive for select to authenticated using (true);
create policy "Authenticated users can view all" on public.attempt_feedback
  as permissive for select to authenticated using (true);

-- ---------------------------------------------------------------------------
-- 2. is_service_context()
-- Before: SECURITY DEFINER. INSECURE: inside a SECURITY DEFINER function
--         current_user is the owner (postgres), so it returned TRUE for everyone,
--         including anon.
-- ACL before: {=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}
-- (CREATE OR REPLACE keeps the ACL, so no grants need restoring.)
-- ---------------------------------------------------------------------------
create or replace function public.is_service_context()
 returns boolean
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  SELECT
    current_user IN (
      'service_role',
      'supabase_auth_admin',
      'supabase_admin',
      'postgres',
      'authenticator'
    )
    OR coalesce(auth.jwt() ->> 'role', '') = 'service_role';
$function$;

-- ---------------------------------------------------------------------------
-- 3. profiles: new guard trigger + professor read policy (did not exist before)
-- ---------------------------------------------------------------------------
drop trigger if exists profiles_guard_privileged_columns on public.profiles;
drop function if exists public.profiles_guard_privileged_columns();
drop policy if exists profiles_select_professor_students on public.profiles;
drop function if exists public.is_professor_of(uuid);

-- ---------------------------------------------------------------------------
-- 4. professor_students: new restrictive write policies (did not exist before)
-- ---------------------------------------------------------------------------
drop policy if exists professor_students_insert_requires_staff on public.professor_students;
drop policy if exists professor_students_update_requires_staff on public.professor_students;

-- ---------------------------------------------------------------------------
-- 5. claim_live_attempt(text, text)
-- Before: no caller check. INSECURE: creates/claims an attempt for any user id.
-- ACL before: {postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}
-- ---------------------------------------------------------------------------
create or replace function public.claim_live_attempt(p_case_id text, p_user_id text)
 returns table(attempt_id uuid, last_stage_index integer, time_spent_seconds integer, resumed boolean)
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
DECLARE
  v_existing uuid;
  v_stage int;
  v_time int;
  v_new uuid;
BEGIN
  SELECT a.id, a.last_stage_index, a.time_spent_seconds
    INTO v_existing, v_stage, v_time
  FROM attempts a
  WHERE a.case_id = p_case_id
    AND a.user_id = p_user_id::uuid
    AND a.completion_status = 'in_progress'
  ORDER BY a.created_at DESC
  LIMIT 1
  FOR UPDATE;

  IF v_existing IS NOT NULL THEN
    RETURN QUERY SELECT v_existing, v_stage, COALESCE(v_time, 0), true;
    RETURN;
  END IF;

  INSERT INTO attempts (case_id, user_id, title, last_stage_index, completion_status, time_spent_seconds)
  VALUES (
    p_case_id,
    p_user_id::uuid,
    'Live — ' || to_char(now(), 'YYYY-MM-DD HH24:MI:SS'),
    0,
    'in_progress',
    0
  )
  RETURNING attempts.id INTO v_new;

  RETURN QUERY SELECT v_new, 0, 0, false;
END;
$function$;
grant execute on function public.claim_live_attempt(text, text) to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 6. claim_pending_job(text)
-- Before: callable by anon/authenticated. INSECURE: anyone can pull jobs off the queue.
-- ACL before: {postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}
-- (function body is not changed by the fix, only its grants)
-- ---------------------------------------------------------------------------
grant execute on function public.claim_pending_job(text) to anon, authenticated, service_role;

commit;
