# Smart Parking

Egy okos parkolórendszer fejlesztése, amely lehetővé teszi a szabad parkolóhelyek megtekintését, foglalását.
A térképen láthatók az aznapi idősávok. Foglaláskor a díj a felhasználó egyenlegéből kerül levonásra.

## A kód felépítése

- A `version1/app.py` indítja a Flask alkalmazást. A `bookings.py` kezeli a foglalást és az egyenleget, az `admin_parking.py` az adminműveleteket.
- A `templates` mappában van a HTML. A `static` mappában van a JavaScript és a CSS.
- A `parking_time.js` egy helyre gyűjti az időszámítást. A foglalási űrlap, az összesítő és az idősávlista külön függvényt kapott.
- A `parking_data.py` közös kóddal ellenőrzi a térképadatokat. A belépésnél külön függvény ellenőrzi az űrlap mezőit.

## Indítás Windowson

A `version1/inditas.bat` elindítja a szervert és megnyitja a weboldalt a helyi 5000-es porton. Első indításkor telepített Python 3.11 vagy újabb és internetkapcsolat szükséges. A belépési oldalon külön link nyitja meg a térképelőnézetet.

A belépős mód a meglévő Supabase-projekthez kapcsolódik, és az e-mailes megerősítés a beállított visszatérési címet használja. Az admin módhoz a saját helyi `.env` fájlban kell megadni a szerveroldali beállításokat.
