-- Synthetic, rollback-only checks. Run after security.sql's t_* helpers.
BEGIN;
INSERT INTO auth.users (id, email) VALUES
 ('50000000-0000-4000-8000-000000000001', 'music-owner@example.invalid'),
 ('50000000-0000-4000-8000-000000000002', 'music-other@example.invalid');
UPDATE public.profiles SET status = 'active', onboarding_completed = true
 WHERE id IN ('50000000-0000-4000-8000-000000000001', '50000000-0000-4000-8000-000000000002');
INSERT INTO public.music_sessions (id, teacher_id, code, title) VALUES
 ('51000000-0000-4000-8000-000000000001', '50000000-0000-4000-8000-000000000001', 'MUSCAAAA', 'Five-team Music Lab'),
 ('51000000-0000-4000-8000-000000000002', '50000000-0000-4000-8000-000000000002', 'MUSCBBBB', 'Other session');

SET LOCAL ROLE anon;
SELECT public.t_denied('SELECT * FROM public.music_sessions');
SELECT public.t_denied('SELECT id FROM public.music_teams');
SELECT public.t_denied('SELECT * FROM public.music_submissions');
SELECT public.t_denied($q$SELECT public.music_join_team('MUSCAAAA','x',repeat('a',64))$q$);
SELECT public.t_denied($q$SELECT public.music_submit('MUSCAAAA',repeat('a',64),1,'{}',NULL,'')$q$);
SELECT public.t_denied($q$SELECT public.music_save_reflection('MUSCAAAA',repeat('a',64),'x')$q$);
RESET ROLE;

SET LOCAL ROLE service_role;
DO $$
DECLARE i integer; result jsonb; before_id text; v1 jsonb; v2 jsonb; previous_count integer;
BEGIN
  -- Five real RPC joins, explicit bearer isolation, same join nonce retry.
  FOR i IN 1..5 LOOP
    result := public.music_join_team('MUSCAAAA', 'Komanda ' || i, repeat(i::text,64));
    IF result -> 'team' ? 'token_hash' OR result -> 'session' ? 'teacher_id' THEN RAISE EXCEPTION 'secret in public join response'; END IF;
    IF result #>> '{team,name}' <> 'Komanda ' || i THEN RAISE EXCEPTION 'join failed'; END IF;
  END LOOP;
  result := public.music_join_team('MUSCAAAA','Komanda 1',repeat('1',64));
  IF (SELECT count(*) FROM public.music_teams WHERE session_id = '51000000-0000-4000-8000-000000000001') <> 5 THEN RAISE EXCEPTION 'replay created extra team'; END IF;
  BEGIN
    PERFORM public.music_join_team('MUSCAAAA','Sixth team',repeat('6',64));
    RAISE EXCEPTION 'sixth team accepted';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'music_session_full' THEN RAISE; END IF; END;

  -- A bearer for one session cannot submit in another.
  BEGIN
    PERFORM public.music_submit('MUSCBBBB',repeat('1',64),1,'{}',NULL,'');
    RAISE EXCEPTION 'cross-session token accepted';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'music_team_unauthorized' THEN RAISE; END IF; END;

  v1 := '{"title":"Kalėdos", "lyrics":"[Verse 1]\nSninga tyliai\n[Chorus]\nŠviesos mums visiems", "message":"Dalintis šiluma", "genre":"choral", "tempo":90, "vocal":"mixed_choir", "instruments":["piano"], "mood":"hopeful", "instructions":"", "style_prompt":"A hopeful Christmas choir, 90 BPM, piano, Lithuanian lyrics."}';
  FOR i IN 1..5 LOOP
    result := public.music_submit('MUSCAAAA',repeat(i::text,64),1,v1,NULL,'');
    before_id := result ->> 'id';
    result := public.music_submit('MUSCAAAA',repeat(i::text,64),1,v1,NULL,'');
    IF result ->> 'id' <> before_id OR NOT (result ->> 'replayed')::boolean THEN RAISE EXCEPTION 'submission retry not idempotent'; END IF;
  END LOOP;
  BEGIN
    PERFORM public.music_submit('MUSCAAAA',repeat('1',64),1,jsonb_set(v1,'{title}','"Changed"'),NULL,'');
    RAISE EXCEPTION 'submitted version overwritten';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'music_already_submitted' THEN RAISE; END IF; END;
  v2 := jsonb_set(v1,'{tempo}','120');
  BEGIN
    PERFORM public.music_submit('MUSCAAAA',repeat('1',64),2,v2,'tempo','Spėjame, kad bus gyviau.');
    RAISE EXCEPTION 'V2 before ready accepted';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'music_v1_not_ready' THEN RAISE; END IF; END;
  UPDATE public.music_submissions SET status = 'ready', suno_url = 'https://suno.com/song/local-test' WHERE session_id = '51000000-0000-4000-8000-000000000001';
  BEGIN
    PERFORM public.music_submit('MUSCAAAA',repeat('1',64),2,jsonb_set(v2,'{genre}','"pop"'),'tempo','Spėjimas');
    RAISE EXCEPTION 'two-parameter V2 accepted';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'music_invalid_experiment' THEN RAISE; END IF; END;
  FOR i IN 1..5 LOOP
    result := public.music_submit('MUSCAAAA',repeat(i::text,64),2,v2,'tempo','Spėjame, kad bus gyviau.');
  END LOOP;
  -- Lost V2 response: a later facilitator V1 downgrade cannot invalidate
  -- the already stored request's idempotent retry.
  UPDATE public.music_submissions SET status = 'generating' WHERE session_id = '51000000-0000-4000-8000-000000000001' AND version = 1;
  result := public.music_submit('MUSCAAAA',repeat('1',64),2,v2,'tempo','Spėjame, kad bus gyviau.');
  IF NOT (result ->> 'replayed')::boolean THEN RAISE EXCEPTION 'V2 retry failed after mutable V1 downgrade'; END IF;
  IF (SELECT count(*) FROM public.music_submissions WHERE session_id = '51000000-0000-4000-8000-000000000001') <> 10 THEN RAISE EXCEPTION 'five-team V1/V2 flow incomplete'; END IF;
  result := public.music_save_reflection('MUSCAAAA',repeat('1',64),'Keitėme tempą. Rezultato skirtumas neįrodo priežasties, nes DI generuoja nevienodai.');
  IF result ? 'token_hash' OR result ->> 'reflection' = '' THEN RAISE EXCEPTION 'reflection failed or leaked secret'; END IF;
  UPDATE public.music_sessions SET status = 'closed' WHERE code = 'MUSCBBBB';
  BEGIN
    PERFORM public.music_join_team('MUSCBBBB','Closed',repeat('7',64));
    RAISE EXCEPTION 'closed session accepted join';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'music_session_closed' THEN RAISE; END IF; END;
END $$;
RESET ROLE;

-- Owners see their own rows; guessing ids never grants another owner access.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','50000000-0000-4000-8000-000000000002',true);
SELECT public.t_rows($q$SELECT id FROM public.music_sessions WHERE code='MUSCAAAA'$q$,0);
SELECT public.t_rows($q$SELECT id FROM public.music_teams WHERE session_id='51000000-0000-4000-8000-000000000001'$q$,0);
SELECT public.t_rows($q$SELECT id FROM public.music_submissions WHERE session_id='51000000-0000-4000-8000-000000000001'$q$,0);
DO $$ DECLARE changed integer; BEGIN UPDATE public.music_submissions SET status='generating' WHERE session_id='51000000-0000-4000-8000-000000000001'; GET DIAGNOSTICS changed = ROW_COUNT; IF changed <> 0 THEN RAISE EXCEPTION 'other owner updated a result'; END IF; END $$;
SELECT public.t_denied('SELECT token_hash FROM public.music_teams');
SELECT public.t_denied($q$SELECT public.music_join_team('MUSCBBBB','x',repeat('a',64))$q$);
SELECT public.t_denied($q$INSERT INTO public.music_teams (session_id,name,token_hash) VALUES ('51000000-0000-4000-8000-000000000002','x',repeat('a',64))$q$);
SELECT set_config('request.jwt.claim.sub','50000000-0000-4000-8000-000000000001',true);
SELECT public.t_rows($q$SELECT id FROM public.music_sessions WHERE code='MUSCAAAA'$q$,1);
SELECT public.t_rows($q$SELECT id FROM public.music_teams WHERE session_id='51000000-0000-4000-8000-000000000001'$q$,5);
SELECT public.t_rows($q$SELECT id FROM public.music_submissions WHERE session_id='51000000-0000-4000-8000-000000000001'$q$,10);
SELECT public.t_denied($q$UPDATE public.music_submissions SET draft='{}' WHERE session_id='51000000-0000-4000-8000-000000000001'$q$);
SELECT public.t_denied($q$UPDATE public.music_sessions SET teacher_id='50000000-0000-4000-8000-000000000002' WHERE code='MUSCAAAA'$q$);
RESET ROLE;
UPDATE public.profiles SET status = 'blocked' WHERE id = '50000000-0000-4000-8000-000000000001';
SET LOCAL ROLE authenticated;
SELECT public.t_rows($q$SELECT id FROM public.music_sessions WHERE code='MUSCAAAA'$q$,0);
SELECT public.t_rows($q$SELECT id FROM public.music_submissions WHERE session_id='51000000-0000-4000-8000-000000000001'$q$,0);
RESET ROLE;
ROLLBACK;
