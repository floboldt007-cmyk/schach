-- Rueckweg fuer supabase/online-realtime-schema.sql (T-033): nimmt partien_online wieder aus der Publication
-- supabase_realtime. Nur ausfuehren, wenn die Schema-Datei "hinzugefuegt" gemeldet hat (sonst war die Tabelle schon vorher
-- Mitglied und etwas anderes verlaesst sich darauf). Vorher die App ohne Realtime veroeffentlichen
-- (js/konto-config.js ONLINE_REALTIME = false). Ohne das bestaetigt der Kanal weiter das Abo, liefert aber keine
-- Aenderungen mehr: die App merkt das am ersten Gegnerzug, den ihre Kontrollabfrage ohne Meldung findet (Kanal "taub",
-- js/online.js beobachte), und bleibt danach im kurzen Takt (600 ms, solange der Gegner am Zug ist). Schlimmstenfalls kommt
-- je Partie und Verbindung EIN Zug eine ruhige Runde (2 s) zu spaet, danach so schnell wie ohne Realtime.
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
