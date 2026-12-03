-- ============================================================================
-- Close data exposure and privilege escalation in VewAI-prod (2026-12-03)
-- Rollback: db/rollback_fix_data_exposure_2026-12-03.sql
--
-- Problems closed:
--  1. Any signed-in user could read every transcript (attempt_messages) and every
--     feedback (attempt_feedback): policy "Authenticated users can view all" USING (true).
--  2. is_service_context() returned TRUE for every caller (it is SECURITY DEFINER,
--     so current_user was always 'postgres'). Effect on profiles:
--       - anon (public key, no login) could read every profile: name, email, role;
--       - any signed-in user could update or create any profile.
--  3. Any signed-in user could change their own profiles.role to 'admin'
--     (profiles_update_self has no column restriction), which unlocks every admin policy.
--  4. Any signed-in user could insert into professor_students naming themselves as
--     professor of any student, which unlocks that student's attempts.
--  5. claim_live_attempt() created/claimed attempts for any user id, and was callable by anon.
--  6. claim_pending_job() (worker-only) was callable by anon/authenticated.
--
-- Not changed here (to review separately): attempts INSERT policy "Write" WITH CHECK (true),
-- case_personas / global_personas ALL USING (true), cases UPDATE for any signed-in user,
-- courses / course_students writable by any signed-in user.
-- ============================================================================
begin;

-- 1. Transcripts and feedback: readable only by whoever can see the parent attempt.
--    The subquery runs under the caller's RLS on attempts (owner, their professors
--    via professor_students, admins, and later group collaborators).
drop policy if exists "Authenticated users can view all" on public.attempt_messages;
drop policy if exists "Authenticated users can view all" on public.attempt_feedback;

create policy attempt_messages_select_visible_attempt on public.attempt_messages
  for select to authenticated
  using (exists (select 1 from public.attempts a where a.id = attempt_messages.attempt_id));

create policy attempt_feedback_select_visible_attempt on public.attempt_feedback
  for select to authenticated
  using (exists (select 1 from public.attempts a where a.id = attempt_feedback.attempt_id));

-- 2. is_service_context(): evaluate the CALLER, not the function owner.
--    'authenticator' dropped: PostgREST always switches to anon/authenticated/service_role.
create or replace function public.is_service_context()
 returns boolean
 language sql
 stable security invoker
 set search_path to 'public'
as $function$
  select
    current_user in ('service_role', 'supabase_auth_admin', 'supabase_admin', 'postgres')
    or coalesce(auth.jwt() ->> 'role', '') = 'service_role';
$function$;

-- 3a. Only admins / server code may set or change role, institution or owner of a profile.
create or replace function public.profiles_guard_privileged_columns()
 returns trigger
 language plpgsql
 security invoker
 set search_path to 'public'
as $function$
begin
  if public.is_service_context() or public.current_user_has_role('admin') then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if new.role is not null and lower(trim(new.role)) <> 'student' then
      raise exception 'Only admins can assign the role %', new.role using errcode = '42501';
    end if;
  elsif new.role is distinct from old.role
     or new.institution_id is distinct from old.institution_id
     or new.user_id is distinct from old.user_id then
    raise exception 'Only admins can change the role, institution or owner of a profile'
      using errcode = '42501';
  end if;

  return new;
end;
$function$;
revoke execute on function public.profiles_guard_privileged_columns() from public, anon, authenticated;

drop trigger if exists profiles_guard_privileged_columns on public.profiles;
create trigger profiles_guard_privileged_columns
  before insert or update on public.profiles
  for each row execute function public.profiles_guard_privileged_columns();

-- 3b. Keep professors able to read their students' profiles from the browser
--     (useProfessor -> getProfessorStudents, courseService -> getCourseStudents),
--     which until now only worked because of bug 2. SECURITY DEFINER avoids RLS
--     recursion between courses and course_students; it only answers about auth.uid().
create or replace function public.is_professor_of(p_student uuid)
 returns boolean
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select auth.uid() is not null
    and public.current_user_has_role('professor')
    and (
      exists (select 1 from public.professor_students ps
              where ps.professor_id = auth.uid() and ps.student_id = p_student)
      or exists (select 1 from public.course_students cs
                 join public.courses c on c.id = cs.course_id
                 where c.professor_id = auth.uid() and cs.student_id = p_student)
    );
$function$;
revoke execute on function public.is_professor_of(uuid) from public, anon;
grant execute on function public.is_professor_of(uuid) to authenticated, service_role;

drop policy if exists profiles_select_professor_students on public.profiles;
create policy profiles_select_professor_students on public.profiles
  for select to authenticated
  using (public.is_professor_of(user_id));

-- 4. Only professors/admins may link students in professor_students.
--    RESTRICTIVE: combined with AND on top of "Professors can manage their student list".
drop policy if exists professor_students_insert_requires_staff on public.professor_students;
create policy professor_students_insert_requires_staff on public.professor_students
  as restrictive for insert to authenticated
  with check (public.current_user_has_role('professor') or public.current_user_has_role('admin'));

drop policy if exists professor_students_update_requires_staff on public.professor_students;
create policy professor_students_update_requires_staff on public.professor_students
  as restrictive for update to authenticated
  using (public.current_user_has_role('professor') or public.current_user_has_role('admin'))
  with check (public.current_user_has_role('professor') or public.current_user_has_role('admin'));

-- 5. claim_live_attempt(): the caller may only claim for themselves (or be the service role).
--    /api/live/session calls it with the user's JWT and falls back to the legacy flow on error.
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
  IF coalesce(auth.jwt() ->> 'role', '') <> 'service_role'
     AND (auth.uid() IS NULL OR auth.uid() <> p_user_id::uuid) THEN
    RAISE EXCEPTION 'claim_live_attempt: caller cannot claim attempts for another user'
      USING ERRCODE = '42501';
  END IF;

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
revoke execute on function public.claim_live_attempt(text, text) from public, anon;

-- 6. claim_pending_job(): worker-only (scripts/process_jobs.js uses the service role).
revoke execute on function public.claim_pending_job(text) from public, anon, authenticated;

commit;
