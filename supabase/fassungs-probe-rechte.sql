-- Fassungs-Probe, Teil Rechte (02.12.2026): NUR LESEND. Im Supabase SQL Editor ausfuehren, die Zelle "fassungs_rechte"
-- in eine Datei kopieren und mit node werkzeuge/fassungs-probe.mjs --live live.json --rechte rechte.json auswerten.
-- Liefert je Eintrag {k, v}:
--   f:<funktion>(<argumente>)  wer sie ausfuehren darf (anon, authenticated, service_role) und security definer
--   t:<tabelle>                RLS an/aus und die Tabellenrechte (S select, I insert, U update, D delete) je Rolle
--   p:<tabelle>.<policy>       Befehl, permissive, Rollen und Fingerabdruck von using/with check (ohne Leerraum)
-- Nur Schema public, ohne Objekte von Erweiterungen. Aendert nichts.
with fn as (
  select 'f:' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' as k,
         'anon=' || has_function_privilege('anon', p.oid, 'execute')::int
         || ' authenticated=' || has_function_privilege('authenticated', p.oid, 'execute')::int
         || ' service_role=' || has_function_privilege('service_role', p.oid, 'execute')::int
         || ' definer=' || p.prosecdef::int as v
  from pg_proc p
  join pg_namespace s on s.oid = p.pronamespace
  where s.nspname = 'public'
    and p.prokind in ('f', 'p')
    and not exists (select 1 from pg_depend d
                    where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
), tab as (
  select 't:' || c.relname as k,
         'rls=' || c.relrowsecurity::int
         || (select string_agg(' ' || r.rolle || '='
                  || case when has_table_privilege(r.rolle, c.oid, 'select') then 'S' else '-' end
                  || case when has_table_privilege(r.rolle, c.oid, 'insert') then 'I' else '-' end
                  || case when has_table_privilege(r.rolle, c.oid, 'update') then 'U' else '-' end
                  || case when has_table_privilege(r.rolle, c.oid, 'delete') then 'D' else '-' end, '' order by r.rolle)
             from (values ('anon'), ('authenticated'), ('service_role')) r(rolle)) as v
  from pg_class c
  join pg_namespace s on s.oid = c.relnamespace
  where s.nspname = 'public'
    and c.relkind in ('r', 'p', 'v', 'm')
    and not exists (select 1 from pg_depend d
                    where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e')
), pol as (
  select 'p:' || x.tablename || '.' || x.policyname as k,
         x.cmd || ' ' || x.permissive || ' ' || array_to_string(array(select unnest(x.roles)::text order by 1), ',')
         || ' using=' || md5(regexp_replace(coalesce(x.qual, ''), '[ \t\n\r]+', '', 'g'))
         || ' check=' || md5(regexp_replace(coalesce(x.with_check, ''), '[ \t\n\r]+', '', 'g')) as v
  from pg_policies x
  where x.schemaname = 'public'
)
select coalesce(json_agg(json_build_object('k', a.k, 'v', a.v) order by a.k), '[]'::json) as fassungs_rechte
from (select k, v from fn union all select k, v from tab union all select k, v from pol) a;
