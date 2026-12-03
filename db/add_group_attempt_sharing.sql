-- Group Attempt Sharing (PBL/TBL): one student drives a Live attempt and
-- teammates join it with a short code or QR to read the same attempt,
-- transcript and feedback from their own accounts.
--
-- Safe to re-run. Run with: Supabase SQL Editor, or psql -f db/add_group_attempt_sharing.sql
-- The app degrades gracefully (no group features) until this is applied.

-- 1. attempts.join_code: 6 characters, no 0/O/1/I/L. UNIQUE creates the index.
--    Must match features/attempts/utils/joinCode.ts.
ALTER TABLE public.attempts
  ADD COLUMN IF NOT EXISTS join_code text UNIQUE;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'attempts_join_code_format'
      AND conrelid = 'public.attempts'::regclass
  ) THEN
    ALTER TABLE public.attempts
      ADD CONSTRAINT attempts_join_code_format
      CHECK (join_code IS NULL OR join_code ~ '^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$');
  END IF;
END $$;

-- 2. Every new attempt gets a code, whichever path inserts it (claim_live_attempt
--    RPC, /api/live/session, test attempts). Older attempts get one lazily
--    from the API. SECURITY DEFINER so the uniqueness pre-check sees every row,
--    not just the inserting user's; the UNIQUE constraint stays authoritative.
CREATE OR REPLACE FUNCTION public.set_attempt_join_code()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  random_bytes bytea;
  byte_value int;
  candidate text;
  i int;
BEGIN
  IF NEW.join_code IS NOT NULL THEN
    RETURN NEW;
  END IF;

  LOOP
    candidate := '';
    WHILE length(candidate) < 6 LOOP
      -- gen_random_uuid() is cryptographically random (core since PG13).
      -- Use only its fully random bytes and reject bytes >= 248 (8 * 31)
      -- so every character is equally likely.
      random_bytes := uuid_send(gen_random_uuid());
      FOREACH i IN ARRAY ARRAY[0, 1, 2, 3, 4, 5, 10, 11, 12, 13, 14, 15] LOOP
        byte_value := get_byte(random_bytes, i);
        IF byte_value < 248 THEN
          candidate := candidate || substr(alphabet, 1 + (byte_value % 31), 1);
          EXIT WHEN length(candidate) = 6;
        END IF;
      END LOOP;
    END LOOP;
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.attempts WHERE join_code = candidate);
  END LOOP;

  NEW.join_code := candidate;
  RETURN NEW;
END;
$$;

-- Supabase's default privileges grant EXECUTE to anon/authenticated explicitly,
-- so revoking from PUBLIC alone is not enough. Triggers don't need EXECUTE.
REVOKE ALL ON FUNCTION public.set_attempt_join_code() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS set_attempt_join_code ON public.attempts;
CREATE TRIGGER set_attempt_join_code
  BEFORE INSERT ON public.attempts
  FOR EACH ROW
  EXECUTE FUNCTION public.set_attempt_join_code();

-- 3. Collaborators. Rows are inserted only by the server (service role) in
--    POST /api/attempts/join after the code is checked, so there is no
--    INSERT policy: knowing an attempt id must not be enough to join it.
CREATE TABLE IF NOT EXISTS public.attempt_collaborators (
  attempt_id uuid NOT NULL REFERENCES public.attempts(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  joined_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (attempt_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_attempt_collaborators_user_id
  ON public.attempt_collaborators(user_id);

ALTER TABLE public.attempt_collaborators ENABLE ROW LEVEL SECURITY;

-- Membership helpers. SECURITY DEFINER avoids RLS recursion between
-- attempts and attempt_collaborators policies.
CREATE OR REPLACE FUNCTION public.is_attempt_collaborator(p_attempt_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.attempt_collaborators c
    WHERE c.attempt_id = p_attempt_id AND c.user_id = auth.uid()
  );
$$;

CREATE OR REPLACE FUNCTION public.is_attempt_owner(p_attempt_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.attempts a
    WHERE a.id = p_attempt_id AND a.user_id = auth.uid()
  );
$$;

REVOKE ALL ON FUNCTION public.is_attempt_collaborator(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_attempt_owner(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_attempt_collaborator(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_attempt_owner(uuid) TO authenticated;

DROP POLICY IF EXISTS "Group members can view attempt collaborators" ON public.attempt_collaborators;
CREATE POLICY "Group members can view attempt collaborators"
  ON public.attempt_collaborators
  FOR SELECT
  TO authenticated
  USING (
    user_id = auth.uid()
    OR public.is_attempt_owner(attempt_id)
    OR public.is_attempt_collaborator(attempt_id)
  );

-- 4. Read access for collaborators. These SELECT policies are additive
--    (permissive policies are OR-ed with the existing owner/professor ones).
DROP POLICY IF EXISTS "Owners and collaborators can view attempts" ON public.attempts;
CREATE POLICY "Owners and collaborators can view attempts"
  ON public.attempts
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id OR public.is_attempt_collaborator(id));

DROP POLICY IF EXISTS "Owners and collaborators can view attempt messages" ON public.attempt_messages;
CREATE POLICY "Owners and collaborators can view attempt messages"
  ON public.attempt_messages
  FOR SELECT
  TO authenticated
  USING (public.is_attempt_owner(attempt_id) OR public.is_attempt_collaborator(attempt_id));

DROP POLICY IF EXISTS "Owners and collaborators can view attempt feedback" ON public.attempt_feedback;
CREATE POLICY "Owners and collaborators can view attempt feedback"
  ON public.attempt_feedback
  FOR SELECT
  TO authenticated
  USING (public.is_attempt_owner(attempt_id) OR public.is_attempt_collaborator(attempt_id));

-- followups holds per-attempt notes. Clinical Notes in Live are browser-local
-- (localStorage), so there is no server-side notes table to share.
DO $$
BEGIN
  IF to_regclass('public.followups') IS NOT NULL THEN
    EXECUTE 'DROP POLICY IF EXISTS "Owners and collaborators can view followups" ON public.followups';
    EXECUTE 'CREATE POLICY "Owners and collaborators can view followups" ON public.followups
      FOR SELECT TO authenticated
      USING (public.is_attempt_owner(attempt_id) OR public.is_attempt_collaborator(attempt_id))';
  END IF;
END $$;
