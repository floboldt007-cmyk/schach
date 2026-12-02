-- Fassungs-Probe (nur lesend, aendert nichts): welche Fassung jeder public-Funktion laeuft live?
-- Ausfuehren: Supabase SQL Editor, diese ganze Datei, Run. Ergebnis ist EINE Zelle "fassungs_probe" (JSON).
-- Die Zelle kopieren, in eine Datei legen (z. B. live.json) und am PC vergleichen:
--   node werkzeuge/fassungs-probe.mjs --live live.json
-- Je Funktion: Name (n), Argumente (a), Fingerabdruck des Rumpfs (h = md5 von prosrc ohne Leerraum) und die
-- Einstellungen (c, z. B. search_path). prosrc ist der Rumpf zwischen den $$ genau wie eingespielt; pg_get_functiondef
-- dagegen formatiert neu und taugt darum nicht zum Vergleich mit den Dateien.
-- Das Werkzeug fuehrt GENAU diese Abfrage auch in PGlite nach jeder Schema-Datei aus; aendere sie nur zusammen mit
-- tests/fassungs-probe.test.mjs.
select coalesce(json_agg(json_build_object(
         'n', p.proname,
         'a', pg_get_function_identity_arguments(p.oid),
         'h', md5(regexp_replace(coalesce(p.prosrc, ''), '[ \t\n\r]+', '', 'g')),
         'c', coalesce(array_to_string(p.proconfig, ';'), ''))
       order by p.proname, pg_get_function_identity_arguments(p.oid)), '[]'::json) as fassungs_probe
from pg_proc p
join pg_namespace s on s.oid = p.pronamespace
where s.nspname = 'public'
  and p.prokind in ('f', 'p')
  and not exists (select 1 from pg_depend d
                  where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e');
