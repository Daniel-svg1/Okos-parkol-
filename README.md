# Smart Parking

Egy okos parkolórendszer fejlesztése, amely lehetővé teszi a szabad parkolóhelyek megtekintését, foglalását.
A térképen láthatók az aznapi idősávok. Foglaláskor a díj a felhasználó egyenlegéből kerül levonásra.

## A kód felépítése

- A `version1/app.py` indítja a Flask alkalmazást. A `bookings.py` kezeli a foglalást és az egyenleget, az `admin_parking.py` az adminműveleteket.
- A `templates` mappában van a HTML. A `static` mappában van a JavaScript és a CSS.
- A `parking_time.js` egy helyre gyűjti az időszámítást. A foglalási űrlap, az összesítő és az idősávlista külön függvényt kapott.
- A `parking_data.py` közös kóddal ellenőrzi a térképadatokat. A belépésnél külön függvény ellenőrzi az űrlap mezőit.

## Indítás 

A `version1/inditas.bat` elindítja a szervert és megnyitja a weboldalt a helyi 5000-es porton. Első indításkor telepített Python 3.11 vagy újabb és internetkapcsolat szükséges.

## Bemutatófiókok

Az `inditas.bat` indítása után a belépőoldalon a `fel 1`, `fel 2`, `tanar1` vagy `tanar 2` névvel lehet belépni. Mind a négy fiók helyi bemutatókódja `123`. A fiókoknak a Supabase Authentication alatt kell létezniük. A `version1/.env` fájlban add meg a négy fiókhoz tartozó e-mailt és jelszót a `.env.example` szerinti `DEMO_*` változókban. A foglalások és az egyenlegek a Supabase-ben tárolódnak.

## Adatbázis

A [rövidített SQL](supabase/bootstrap) három fájlja üres Supabase-adatbázishoz való, a fájlnevek sorrendjében. A meglévő adatbázisok migrációs előzményei a `supabase/migrations` mappában vannak.
