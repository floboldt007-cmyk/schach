-- Online-Zuege per Supabase Realtime (T-033, 28.11.2026; NOCH NICHT EINGESPIELT). Nimmt die Tabelle partien_online in die
-- Publication supabase_realtime auf. Erst dann meldet Supabase Realtime eine verbuchte Aenderung an die App
-- (js/online-realtime.js); die App holt die Zeile danach wie bisher per REST. Wer eine Meldung bekommt, entscheidet
-- Supabase mit der vorhandenen Lese-Policy "Eigene Online-Partien lesen" (supabase/online-schema.sql): nur Weiss, Schwarz
-- oder Ersteller der Partie. Keine neue Policy, kein neues Recht, keine Daten werden veraendert.
-- Wiederholbar. Meldet "hinzugefuegt" oder "war schon Mitglied". Rueckweg: supabase/online-realtime-zurueck.sql, aber nur,
-- wenn HIER "hinzugefuegt" stand. Reihenfolge: SQL einspielen, dann in js/konto-config.js ONLINE_REALTIME = true (PR).
-- Tests: tests/server-online-realtime.test.mjs (PGlite), Probe mit zwei Konten: supabase/ANLEITUNG.md, Abschnitt Realtime.

do $$
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    raise exception 'Publication supabase_realtime fehlt (in Supabase gibt es sie immer; falsche Datenbank?)';
  end if;
  if exists (select 1 from pg_publication_tables
             where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'partien_online') then
    raise notice 'partien_online war schon Mitglied von supabase_realtime: nichts geaendert, Rueckweg NICHT ausfuehren';
  else
    alter publication supabase_realtime add table public.partien_online;
    raise notice 'partien_online zu supabase_realtime hinzugefuegt';
  end if;
end
$$;

-- Probe (muss genau eine Zeile liefern)
select pubname, schemaname, tablename from pg_publication_tables
where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'partien_online';
