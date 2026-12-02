-- Music Lab is isolated from classroom games. Only server routes may write
-- participant data. No production migration is authorised by this file.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE public.music_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  code text NOT NULL UNIQUE CHECK (code ~ '^[A-HJ-NP-Z2-9]{8}$'),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 120),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  max_teams integer NOT NULL DEFAULT 5 CHECK (max_teams = 5),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX music_sessions_teacher ON public.music_sessions(teacher_id, created_at DESC);

CREATE TABLE public.music_teams (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES public.music_sessions(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 40),
  token_hash text NOT NULL CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  reflection text NOT NULL DEFAULT '' CHECK (char_length(reflection) <= 1200),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (session_id, token_hash),
  UNIQUE (id, session_id)
);
CREATE UNIQUE INDEX music_teams_session_name ON public.music_teams(session_id, lower(btrim(name)));

CREATE TABLE public.music_submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES public.music_sessions(id) ON DELETE CASCADE,
  team_id uuid NOT NULL,
  version smallint NOT NULL CHECK (version IN (1, 2)),
  draft jsonb NOT NULL CHECK (jsonb_typeof(draft) = 'object'),
  changed_parameter text CHECK (changed_parameter IN ('genre', 'tempo', 'vocal', 'instruments', 'mood', 'instructions', 'style_prompt')),
  hypothesis text NOT NULL DEFAULT '' CHECK (char_length(hypothesis) <= 600),
  status text NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted', 'generating', 'ready')),
  suno_url text CHECK (suno_url IS NULL OR (char_length(suno_url) <= 2000 AND suno_url ~ '^https://(www\.)?suno\.(com|ai)/[^[:space:]]+$')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (team_id, session_id) REFERENCES public.music_teams(id, session_id) ON DELETE CASCADE,
  UNIQUE (team_id, version),
  CHECK ((version = 1 AND changed_parameter IS NULL AND hypothesis = '') OR (version = 2 AND changed_parameter IS NOT NULL AND char_length(btrim(hypothesis)) > 0)),
  CHECK (status <> 'ready' OR suno_url IS NOT NULL)
);
CREATE INDEX music_submissions_session ON public.music_submissions(session_id, created_at);

ALTER TABLE public.music_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.music_teams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.music_submissions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.music_sessions, public.music_teams, public.music_submissions FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.music_sessions, public.music_teams, public.music_submissions TO service_role;
GRANT SELECT ON public.music_sessions TO authenticated;
GRANT INSERT (teacher_id, code, title) ON public.music_sessions TO authenticated;
GRANT UPDATE (status) ON public.music_sessions TO authenticated;
GRANT DELETE ON public.music_sessions TO authenticated;
-- Even an owner/realtime subscriber cannot read the participant bearer hash.
GRANT SELECT (id, session_id, name, reflection, created_at) ON public.music_teams TO authenticated;
GRANT SELECT ON public.music_submissions TO authenticated;
GRANT UPDATE (status, suno_url) ON public.music_submissions TO authenticated;

CREATE POLICY music_sessions_read ON public.music_sessions FOR SELECT TO authenticated
  USING (teacher_id = (SELECT auth.uid()) AND (SELECT public.is_active_account()));
CREATE POLICY music_sessions_create ON public.music_sessions FOR INSERT TO authenticated
  WITH CHECK (teacher_id = (SELECT auth.uid()) AND (SELECT public.is_active_account()));
CREATE POLICY music_sessions_update ON public.music_sessions FOR UPDATE TO authenticated
  USING (teacher_id = (SELECT auth.uid()) AND (SELECT public.is_active_account()))
  WITH CHECK (teacher_id = (SELECT auth.uid()) AND (SELECT public.is_active_account()));
CREATE POLICY music_sessions_delete ON public.music_sessions FOR DELETE TO authenticated
  USING (teacher_id = (SELECT auth.uid()) AND (SELECT public.is_active_account()));
CREATE POLICY music_teams_read ON public.music_teams FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.music_sessions s WHERE s.id = session_id AND s.teacher_id = (SELECT auth.uid())) AND (SELECT public.is_active_account()));
CREATE POLICY music_submissions_read ON public.music_submissions FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.music_sessions s WHERE s.id = session_id AND s.teacher_id = (SELECT auth.uid())) AND (SELECT public.is_active_account()));
CREATE POLICY music_submissions_update ON public.music_submissions FOR UPDATE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.music_sessions s WHERE s.id = session_id AND s.teacher_id = (SELECT auth.uid())) AND (SELECT public.is_active_account()))
  WITH CHECK (EXISTS (SELECT 1 FROM public.music_sessions s WHERE s.id = session_id AND s.teacher_id = (SELECT auth.uid())) AND (SELECT public.is_active_account()));

-- The existing account predicate acquires TEAM session validation when
-- TEAM-006 is enabled, and safely survives its approved rollback.
CREATE POLICY "Music Lab active facilitator" ON public.music_sessions AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.is_active_account())) WITH CHECK ((SELECT public.is_active_account()));
CREATE POLICY "Music Lab active facilitator" ON public.music_teams AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.is_active_account())) WITH CHECK ((SELECT public.is_active_account()));
CREATE POLICY "Music Lab active facilitator" ON public.music_submissions AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.is_active_account())) WITH CHECK ((SELECT public.is_active_account()));

CREATE TRIGGER music_sessions_updated_at BEFORE UPDATE ON public.music_sessions FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
CREATE TRIGGER music_submissions_updated_at BEFORE UPDATE ON public.music_submissions FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();

-- All mutations below run as the existing service_role caller. They do not
-- elevate privileges. Session locks serialize capacity, close, and submit.
CREATE FUNCTION public.music_join_team(p_code text, p_name text, p_token_hash text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE s public.music_sessions; t public.music_teams;
BEGIN
  SELECT * INTO s FROM public.music_sessions WHERE code = p_code FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'music_session_missing' USING ERRCODE = 'P0001'; END IF;
  SELECT * INTO t FROM public.music_teams WHERE session_id = s.id AND token_hash = p_token_hash;
  IF NOT FOUND THEN
    IF s.status <> 'open' THEN RAISE EXCEPTION 'music_session_closed' USING ERRCODE = 'P0001'; END IF;
    IF (SELECT count(*) FROM public.music_teams WHERE session_id = s.id) >= s.max_teams THEN
      RAISE EXCEPTION 'music_session_full' USING ERRCODE = 'P0001';
    END IF;
    IF EXISTS (SELECT 1 FROM public.music_teams WHERE session_id = s.id AND lower(btrim(name)) = lower(btrim(p_name))) THEN
      RAISE EXCEPTION 'music_name_taken' USING ERRCODE = 'P0001';
    END IF;
    INSERT INTO public.music_teams (session_id, name, token_hash) VALUES (s.id, btrim(p_name), p_token_hash) RETURNING * INTO t;
  END IF;
  RETURN jsonb_build_object('session', to_jsonb(s) - 'teacher_id' - 'updated_at', 'team', to_jsonb(t) - 'token_hash');
END $$;
REVOKE ALL ON FUNCTION public.music_join_team(text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.music_join_team(text, text, text) TO service_role;

CREATE FUNCTION public.music_submit(p_code text, p_token_hash text, p_version integer, p_draft jsonb, p_changed_parameter text, p_hypothesis text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE s public.music_sessions; t public.music_teams; v public.music_submissions; base public.music_submissions;
BEGIN
  SELECT * INTO s FROM public.music_sessions WHERE code = p_code FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'music_session_missing' USING ERRCODE = 'P0001'; END IF;
  SELECT * INTO t FROM public.music_teams WHERE session_id = s.id AND token_hash = p_token_hash;
  IF NOT FOUND THEN RAISE EXCEPTION 'music_team_unauthorized' USING ERRCODE = 'P0001'; END IF;
  SELECT * INTO v FROM public.music_submissions WHERE team_id = t.id AND version = p_version;
  IF FOUND THEN
    IF v.draft = p_draft AND v.changed_parameter IS NOT DISTINCT FROM p_changed_parameter AND v.hypothesis = p_hypothesis THEN RETURN to_jsonb(v) || jsonb_build_object('replayed', true); END IF;
    RAISE EXCEPTION 'music_already_submitted' USING ERRCODE = 'P0001';
  END IF;
  IF s.status <> 'open' THEN RAISE EXCEPTION 'music_session_closed' USING ERRCODE = 'P0001'; END IF;
  IF p_version = 2 THEN
    SELECT * INTO base FROM public.music_submissions WHERE team_id = t.id AND version = 1;
    IF NOT FOUND OR base.status <> 'ready' THEN RAISE EXCEPTION 'music_v1_not_ready' USING ERRCODE = 'P0001'; END IF;
    IF p_changed_parameter IS NULL OR p_changed_parameter NOT IN ('genre', 'tempo', 'vocal', 'instruments', 'mood', 'instructions', 'style_prompt')
       OR char_length(btrim(p_hypothesis)) = 0
       OR (base.draft - p_changed_parameter - 'style_prompt') IS DISTINCT FROM (p_draft - p_changed_parameter - 'style_prompt')
       OR base.draft -> p_changed_parameter IS NOT DISTINCT FROM p_draft -> p_changed_parameter THEN
      RAISE EXCEPTION 'music_invalid_experiment' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  INSERT INTO public.music_submissions (session_id, team_id, version, draft, changed_parameter, hypothesis)
    VALUES (s.id, t.id, p_version, p_draft, p_changed_parameter, p_hypothesis) RETURNING * INTO v;
  RETURN to_jsonb(v);
END $$;
REVOKE ALL ON FUNCTION public.music_submit(text, text, integer, jsonb, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.music_submit(text, text, integer, jsonb, text, text) TO service_role;

CREATE FUNCTION public.music_save_reflection(p_code text, p_token_hash text, p_reflection text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE t public.music_teams;
BEGIN
  UPDATE public.music_teams team SET reflection = p_reflection
    FROM public.music_sessions s WHERE team.session_id = s.id AND s.code = p_code AND team.token_hash = p_token_hash
    RETURNING team.* INTO t;
  IF NOT FOUND THEN RAISE EXCEPTION 'music_team_unauthorized' USING ERRCODE = 'P0001'; END IF;
  RETURN to_jsonb(t) - 'token_hash';
END $$;
REVOKE ALL ON FUNCTION public.music_save_reflection(text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.music_save_reflection(text, text, text) TO service_role;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.music_sessions, public.music_teams, public.music_submissions;
  END IF;
END $$;
COMMIT;
