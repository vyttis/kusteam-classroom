-- Destructive: export Music Lab sessions before an approved production rollback.
-- Classroom games, teams and submissions are not touched.
BEGIN;
SET LOCAL lock_timeout = '5s';
DROP FUNCTION public.music_save_reflection(text, text, text);
DROP FUNCTION public.music_submit(text, text, integer, jsonb, text, text);
DROP FUNCTION public.music_join_team(text, text, text);
DROP TABLE public.music_submissions;
DROP TABLE public.music_teams;
DROP TABLE public.music_sessions;
COMMIT;
