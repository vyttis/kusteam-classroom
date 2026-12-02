# Music Lab: kalėdinių giesmių kūryba

Parengta Vyčio 2026-12-02 užsakymu 15 gimnazistų veiklai: penkios komandos po tris, vienas įrenginys komandai. Tai atskira CLASSROOM veikla, naudojanti esamas vedėjų paskyras. Esamos pamokos ir jų lentelės nesikeičia.

## Prieš užsiėmimą

1. Vedėjas prisijungia esama patvirtinta paskyra ir atidaro `/music-lab`. KU STEAM darbuotojas jungiasi per įprastą TEAM kelią.
2. Sukuria sesiją, įrašo jos pavadinimą ir parodo aštuonių ženklų veiklos kodą. Vienoje sesijoje gali būti penkios komandos.
3. Komandos atidaro `/musiclab`, įveda kodą ir komandos pavadinimą be tikrų vardų. Mokinių paskyrų, el. paštų ir SUNO prisijungimų nereikia.
4. Komandos tame pačiame įrenginyje pasidalija tekstų autoriaus, muzikos prodiuserio ir DI instrukcijų kūrėjo darbais. Kiekvienas dalyvauja priimant sprendimus.

Prieiga ir nepateiktas juodraštis išsaugomi toje naršyklėje. Perkrovus puslapį galima tęsti. Nenaudokite privataus naršymo ir neišvalykite svetainės duomenų veiklos metu. Tai vieno komandos įrenginio eiga, be bendro redagavimo iš kelių kompiuterių.

## Pirmasis kūrinys

Komanda įrašo giesmės pavadinimą, savo lietuvišką tekstą su `[Verse 1]`, `[Chorus]`, `[Verse 2]`, žinutę ir muzikinius pasirinkimus. „Style“ anglų kalba sudaromas vietoje iš nustatymų, be DI API. Papildomas instrukcijas reikia rašyti anglų kalba. „Lyrics“ lieka komandos tekstas.

„Style“ galima taisyti ranka. Po rankinio taisymo nustatymai jo neperrašo; mygtukas „Pakeisti Style pagal nustatymus“ vėl sudaro jį iš pasirinkimų. Komanda patikrina abu laukus ir perduoda V1 vedėjui. Pateikta versija neberedaguojama, kad liktų palyginimui.

Vedėjas savo sesijos valdymo ekrane mato pateikimus. Atskirai nukopijuoja „Title“, „Lyrics“ ir „Style“ į atitinkamus SUNO kūrimo laukus savo kompiuteryje, pažymi „Generuojama“, o gavęs kūrinį įrašo jo SUNO nuorodą ir pažymi „Paruošta“. Komandos ekrane atsiranda klausymo nuoroda. Nepavykus kopijuoti, tekstas lieka matomas rankiniam kopijavimui.

Programoje nėra SUNO API, mokinių SUNO autentifikacijos, garso atsisiuntimo ar automatinio generavimo. SUNO naudojamas tik vedėjo naršyklėje. Pristatymo režimas skirtas jau prisijungusio vedėjo ekranui: jis nėra vieša sesijos duomenų nuoroda.

## V2 ir refleksija

Gavusi paruoštą V1 komanda pradeda V2. Pasirenka vieną keičiamą parametrą ir užrašo, kokio skirtumo tikisi ir kodėl. Kiti nustatymai, pavadinimas, žinutė ir tekstas išlieka tokie patys. Keičiant muzikinį parametrą „Style“ išsaugo V1 instrukciją ir prideda aiškų vieno parametro pakeitimą. Pasirinkus patį „Style“, keičiamas tik tas laukas.

V2 perduodama atskirai, V1 išlieka. Vedėjas pakartoja rankinį generavimo ir nuorodos grąžinimo veiksmą. Komandos palygina abi versijas, pristato pasirinkimus ir parašo refleksiją iki 1 200 ženklų: kas pavyko, kuo skiriasi kūriniai, ką sieja su pakeistu parametru ir ko bandymas neįrodo. Generavimas gali kisti ir nuo atsitiktinumo, todėl vieno bandymo nepakanka priežastiniam poveikiui nustatyti.

Užbaigus sesiją naujos komandos ir naujos versijos nebepriimamos; jau prisijungusios komandos gali perskaityti savo rezultatus ir išsaugoti refleksiją. Pakartotas toks pat pateikimas nesukuria antros tos pačios versijos. Balsavimas į šią minimalią versiją neįtrauktas.

## Prieiga ir duomenys

- `music_sessions`, `music_teams` ir `music_submissions` izoliuotos nuo esamų veiklų. RLS leidžia vedėjui tik savo sesijas ir remiasi esamu `is_active_account()`, įskaitant TEAM prieigos taisykles.
- Dalyviai prieina tik per serverio API su kodu ir `x-session-token`. DB saugoma žetono maiša; vieši atsakymai negrąžina nei jos, nei kitų komandų duomenų. Naršyklės Supabase klientas naudojamas tik vedėjo atnaujinimams.
- Penkių komandų limitą ir versijų unikalumą užtikrina DB operacijos su sesijos užraktu. SQL funkcijos teisių nepakelia ir prieinamos tik `service_role`.
- Renka komandos pavadinimą, kūrinio tekstą, nustatymus, pateikimus, SUNO nuorodas ir refleksiją. Venkite asmens duomenų visuose laukuose. Garsas čia nesaugomas.
- Sąsaja LT / EN pasirenkama tik šioje veikloje. Kitų CLASSROOM puslapių kalba nesikeičia.

## Paleidimas ir grąžinimas

Produkcijos pakeitimai šiuo PR nepatvirtinami. `main` automatiškai diegiama į Vercel, todėl šio PR nesujungti prieš suderinant paleidimą.

1. Peržiūrėti PR, migraciją `20261202085515_music_lab.sql`, jos grąžinimą ir patikrų rezultatus. Esama produkcijos schema patikrinta tik skaitant: `music_*` lentelių dar nėra.
2. Gauti aiškų Vyčio leidimą produkcinei migracijai ir diegimui. Pagal `docs/migration-history.md` išsaugoti atsarginę būseną, patikrinti, kad nevyksta veiklos, tada taikyti tik šią naują migraciją. Nenaudoti aklo `db push`, kol esama migracijų istorija nesutvarkyta.
3. Patikrinti naujas lenteles, RLS, ribotas funkcijų teises ir Realtime publikaciją. Išleisti patikrintą programos versiją. Tam pačiam projektui naudojami esami aplinkos kintamieji, naujų paslapčių nereikia. Peržiūrose pilnai eigai būtinas atskiras ne produkcijos Supabase su serverio raktu; įprastas Vercel Preview produkcijos rakto neturi.
4. Patikrinti `/music-lab` vedėjo ir `/musiclab` dalyvio įėjimus oficialiu `pamokos.kusteam.app` adresu. Sintetiniams duomenims produkcijoje reikia atskiro leidimo.
5. Pagrindinės svetainės PR [kusteam-ai-lab #68](https://github.com/vyttis/kusteam-ai-lab/pull/68) pateikia `/musiclab` pristatymą. Jo katalogo būsena lieka `pending`; viešus sesijos įėjimus įjungti tik patikrinus produkciją. Procedūra: tos repozitorijos `docs/MUSIC-LAB.md`.

Pirmas grąžinimo veiksmas yra ankstesnė programos versija ir viešų įėjimų paslėpimas. Tai išsaugo sesijos duomenis. SQL grąžinimas pašalina tik naujus `music_*` objektus, tačiau kartu ištrina jų duomenis: produkcijoje jį vykdyti tik gavus leidimą ir išsaugojus reikalingus darbus.

## Patikros

`npm run test:db` tikrina migraciją, savininkų teises, penkių komandų eigą, V1/V2, pakartojimus ir grąžinimą. `tests/music-lab-*.test.ts` tikrina instrukcijų sudarymą ir serverio ribas. `e2e/local/music-lab.spec.ts` pereina penkių atskirų komandų naršyklės srautą esamame vienkartinio vietinio Supabase CI procese. Žr. `docs/e2e-local.md`.

Automatinės patikros nepatvirtina gyvo užsiėmimo su tikrais telefonais, SUNO muzikos kokybės ar ugdymo poveikio. Produkcinis paleidimas ir jo tikras rezultatas turi būti įrašyti `docs/migration-history.md` bei bendrame būsenos registre po patvirtinto išleidimo.
