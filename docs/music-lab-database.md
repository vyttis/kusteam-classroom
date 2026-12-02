# Music Lab duomenų bazė

Parengta 2026-12-02. Produkcijoje nepritaikyta. Programa naudoja esamą CLASSROOM Supabase projektą ir vedėjo prisijungimą, naujų paslaugų ar raktų nereikia.

## Kas pridedama

Migracija `supabase/migrations/20261202085515_music_lab.sql` viena transakcija sukuria `music_sessions`, `music_teams` ir `music_submissions`. Esamos `games`, `teams`, `submissions`, TEAM ir kitų veiklų lentelės nekeičiamos. Naujos lentelės įtraukiamos į esamą Realtime publikaciją.

- Vedėjas per savo Supabase sesiją mato ir valdo tik savo veiklas. RLS taiko `is_active_account()`, kuri produkcijoje apima TEAM SSO teises. API papildomai tikrina aktyvų profilį ir užbaigtą mokytojo registraciją. Darbuotojai registracijos nepildo.
- Dalyviams paskyrų nereikia. Naršyklė perduoda 256 bitų komandos žetoną `x-session-token` antrašte. DB saugoma tik SHA-256 maiša su veiklos kodu. Žetonas ir jo maiša nepatenka į vedėjo API atsakymus. Tiesioginės `anon` prieigos nėra.
- Dalyvio `join_id` yra atsitiktinis naršyklėje išsaugotas UUID. Serveris su esamu service role raktu iš jo ir veiklos kodo išveda atkuriamą žetoną. Prarastas prisijungimo atsakymas gali būti saugiai pakartotas tuo pačiu UUID.
- Tik serverio `service_role` kviečia `music_join_team`, `music_submit`, `music_save_reflection`. Visos trys funkcijos yra `SECURITY INVOKER`, fiksuotas tuščias `search_path`, `PUBLIC`, `anon`, `authenticated` neturi `EXECUTE`.
- Prisijungimas ir kūrinio pateikimas užrakina savo sesijos eilutę. Vienu metu telpa penkios komandos; užbaigus sesiją naujos komandos ir pateikimai atmetami. To paties kūrinio pakartota užklausa grąžina tą patį įrašą. Pateiktas tekstas nekintamas.
- V2 reikia paruošto V1, vieno pakeisto parametro ir spėjimo. API lygina nekintamą V1 ir V2 tekstą bei parametrus, DB papildomai tikrina vieno parametro izoliaciją. Muzikos generavimas lieka rankinis SUNO vedėjo kompiuteryje.

## Patikra ir įjungimas

Prieš produkcinį taikymą reikia atskiro Vyčio patvirtinimo, išsaugotos būsenos ar atsarginės kopijos ir nevykstančių CLASSROOM veiklų, kaip nustatyta `docs/migration-history.md`. Visos ankstesnės migracijos turi būti pritaikytos; `db push` nenaudoti, kol nesutvarkyta produkcijos migracijų istorija.

1. Lokaliai paleisti `npm run test:db`: visa schema, abu atspaudai, saugumo patikros, penkios komandos su V1/V2, kitų sesijų ir vedėjų izoliacija, užbaigimas, grąžinimas ir pakartotinis taikymas.
2. Patvirtinus, vykdyti vien migracijos SQL failą esamo projekto SQL Editor. Failas nenustato Auth ar projekto konfigūracijos.
3. Patikrinti, kad visos trys lentelės turi RLS; tik service role gali kviesti tris RPC; anon negali skaityti nė vienos lentelės; vedėjas negali skaityti `music_teams.token_hash`. Palyginti schemos atspaudą su repo (su TEAM-006 taikytu naudoti jo `fingerprint-after.expected`, atsižvelgiant į dokumentuotą CLS-011 skirtumą).
4. Peržiūros arba patvirtintoje produkcijos aplinkoje pereiti penkių komandų srautą ir patikrinti vedėjo realaus laiko atsinaujinimą. Sintetiniai duomenys produkcijoje irgi reikalauja patvirtinimo.

Kol migracijos nėra, nauji API atsako `503 setup_required`. Esamos veiklos nuo Music Lab lentelių nepriklauso.

## Grąžinimas

Pirmiausia grąžinti programos diegimą. Naujas lenteles galima palikti, nes ankstesnė programa jų nenaudoja. SQL grąžinimas `supabase/rollback/20261202085515_music_lab.sql` pašalina tik Music Lab funkcijas ir lenteles, bet ištrina šios veiklos duomenis. Prieš jį būtinas patvirtinimas ir eksportas. Esamos CLASSROOM veiklos nekeičiamos.

## Duomenys ir saugojimas

Renkamas komandos slapyvardis, jos sukurtas tekstas, muzikiniai parametrai, SUNO nuoroda ir refleksija; mokinių vardų, el. pašto adresų ar SUNO prisijungimų nereikia. Dalyviams būtina rašyti slapyvardžiais ir neįtraukti asmens duomenų į kūrinį. SUNO perduodamas turinys tik vedėjui jį ranka nukopijavus.

Music Lab įrašams taikoma centro mokinių rezultatų saugojimo politika (`docs/data-retention.md`). Esamas automatinio CLASSROOM trynimo darbas naujų Music Lab lentelių neapima: trinti patvirtintą sesiją reikia per jos savininko autentifikuotą DB užklausą arba prižiūrėtojo patvirtintą procedūrą; `ON DELETE CASCADE` pašalina jos komandas ir pateikimus. Programa automatinio trynimo nežada.
