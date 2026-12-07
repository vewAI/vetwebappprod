-- Attempt collaboration: short share codes + read-only collaborators
-- Apply in the Supabase SQL editor (or psql -f). Idempotent where possible.

ALTER TABLE public.attempts
  ADD COLUMN IF NOT EXISTS collaboration_open boolean NOT NULL DEFAULT false;

ALTER TABLE public.attempts
  ADD COLUMN IF NOT EXISTS collaboration_code text NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_attempts_collaboration_code
  ON public.attempts (collaboration_code)
  WHERE collaboration_code IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.attempt_collaborators (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attempt_id uuid NOT NULL REFERENCES public.attempts (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles (user_id) ON DELETE CASCADE,
  joined_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (attempt_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_attempt_collaborators_user_id
  ON public.attempt_collaborators (user_id);

CREATE INDEX IF NOT EXISTS idx_attempt_collaborators_attempt_id
  ON public.attempt_collaborators (attempt_id);

ALTER TABLE public.attempt_collaborators ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "attempt_collaborators_select_own" ON public.attempt_collaborators;
CREATE POLICY "attempt_collaborators_select_own"
ON public.attempt_collaborators
FOR SELECT
TO authenticated
USING (auth.uid() = user_id);

-- Defensive: collaborators may SELECT attempts they joined (owner policies may already exist live).
DROP POLICY IF EXISTS "Collaborators can view shared attempts" ON public.attempts;
CREATE POLICY "Collaborators can view shared attempts"
ON public.attempts
FOR SELECT
TO authenticated
USING (
  EXISTS (
    SELECT 1
    FROM public.attempt_collaborators ac
    WHERE ac.attempt_id = attempts.id
      AND ac.user_id = auth.uid()
  )
);

-- Defensive read of messages/feedback for collaborators (tables may already have RLS enabled).
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'attempt_messages'
  ) THEN
    EXECUTE 'ALTER TABLE public.attempt_messages ENABLE ROW LEVEL SECURITY';
    EXECUTE 'DROP POLICY IF EXISTS "Collaborators can view shared attempt messages" ON public.attempt_messages';
    EXECUTE $policy$
      CREATE POLICY "Collaborators can view shared attempt messages"
      ON public.attempt_messages
      FOR SELECT
      TO authenticated
      USING (
        EXISTS (
          SELECT 1 FROM public.attempt_collaborators ac
          WHERE ac.attempt_id = attempt_messages.attempt_id
            AND ac.user_id = auth.uid()
        )
      )
    $policy$;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'attempt_feedback'
  ) THEN
    EXECUTE 'ALTER TABLE public.attempt_feedback ENABLE ROW LEVEL SECURITY';
    EXECUTE 'DROP POLICY IF EXISTS "Collaborators can view shared attempt feedback" ON public.attempt_feedback';
    EXECUTE $policy$
      CREATE POLICY "Collaborators can view shared attempt feedback"
      ON public.attempt_feedback
      FOR SELECT
      TO authenticated
      USING (
        EXISTS (
          SELECT 1 FROM public.attempt_collaborators ac
          WHERE ac.attempt_id = attempt_feedback.attempt_id
            AND ac.user_id = auth.uid()
        )
      )
    $policy$;
  END IF;
END $$;

-- Mutations go through service-role API routes; revoke direct writes from authenticated.
REVOKE INSERT, UPDATE, DELETE ON public.attempt_collaborators FROM authenticated;
GRANT SELECT ON public.attempt_collaborators TO authenticated;
