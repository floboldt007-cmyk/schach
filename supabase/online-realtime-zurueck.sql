-- Rueckweg fuer supabase/online-realtime-schema.sql (T-033): nimmt partien_online wieder aus der Publication
-- supabase_realtime. Nur ausfuehren, wenn die Schema-Datei "hinzugefuegt" gemeldet hat (sonst war die Tabelle schon vorher
-- Mitglied und etwas anderes verlaesst sich darauf). Vorher die App ohne Realtime veroeffentlichen
-- (js/konto-config.js ONLINE_REALTIME = false); die App faellt aber auch ohne das von selbst auf die Abfrage zurueck.
-- Es gehen keine Daten verloren. Wiederholbar.

do $$
begin
  if exists (select 1 from pg_publication_tables
             where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'partien_online') then
    alter publication supabase_realtime drop table public.partien_online;
    raise notice 'partien_online aus supabase_realtime entfernt';
  else
    raise notice 'partien_online war nicht Mitglied von supabase_realtime: nichts geaendert';
  end if;
end
$$;

-- Probe (muss leer sein)
select pubname, schemaname, tablename from pg_publication_tables
where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'partien_online';
