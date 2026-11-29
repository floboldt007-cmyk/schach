// Realtime-Klingel fuer Online-Partien (T-033, 28.11.2026, Flo: "noch zu langsam").
// Ein schlanker Client fuer Supabase Realtime (Postgres Changes) ohne die Bibliothek supabase-js: WebSocket nach
// <SUPABASE_URL>/realtime/v1/websocket mit dem Phoenix-Protokoll vsn 1.0.0 (JSON { topic, event, payload, ref, join_ref }).
// Er abonniert UPDATE auf public.partien_online fuer GENAU eine Partie. Die Meldung ist nur eine Klingel (Flo 28.11.):
// beobachte() in js/online.js holt danach die Zeile wie bisher per REST; der Inhalt der Meldung wird nie angezeigt. Wer
// mitlesen darf, entscheidet Supabase mit der Lese-Policy der Tabelle (supabase/online-schema.sql), dazu muss die
// Tabelle in der Publication supabase_realtime stehen (supabase/online-realtime-schema.sql).
//
//   verbindeRealtime({ id, token, beiMeldung, beiZustand }) -> { token(neu), schliesse(), zustand() }
//     beiZustand('bereit')  Supabase hat das Abo bestaetigt (system-Meldung "Subscribed to PostgreSQL")
//     beiZustand('weg')     Verbindung tot (Fehler, Abbruch, Herzschlag ohne Antwort, Beitritt abgelehnt oder zu
//                           langsam); das Objekt ist danach verbraucht, beobachte() baut spaeter ein neues
//     beiMeldung()          eine Aenderung der Partie ist verbucht
//   Nach schliesse() kommt kein Rueckruf mehr.
//   setzeRealtimeSocket(Klasse, { an }) tauscht den WebSocket aus (Tests, werkzeuge/zug-ankunft.mjs); null = Standard.
//   realtimeMoeglich() = Schalter ONLINE_REALTIME (js/konto-config.js) an und ein WebSocket vorhanden.
import { SUPABASE_URL, SUPABASE_KEY, ONLINE_REALTIME } from './konto-config.js';

let SocketKlasse = null;
let an = ONLINE_REALTIME;
export function setzeRealtimeSocket(Klasse, { an: schalter = true } = {}) {
  SocketKlasse = Klasse || null;
  an = Klasse ? !!schalter : (schalter === false ? false : ONLINE_REALTIME);
}
export function realtimeMoeglich() { return !!an && typeof (SocketKlasse || globalThis.WebSocket) === 'function'; }

export const HERZ_MS = 25000;       // Supabase trennt nach etwa 60 s ohne Herzschlag; realtime-js sendet alle 25 s
export const FRIST_MS = 10000;      // so lange darf eine Antwort (Beitritt, Herzschlag) hoechstens dauern
export function realtimeUrl() {
  return SUPABASE_URL.replace(/^http/, 'ws') + '/realtime/v1/websocket?apikey=' + encodeURIComponent(SUPABASE_KEY) + '&vsn=1.0.0';
}

export function verbindeRealtime({ id, token, beiMeldung, beiZustand, herzMs = HERZ_MS, fristMs = FRIST_MS } = {}) {
  const Klasse = SocketKlasse || globalThis.WebSocket;
  const topic = `realtime:partie-${id}`;
  let offen = true;
  let zustand = 'verbindet';
  let ws = null;
  let ref = 0;
  let joinRef = null;
  let beigetreten = false;
  let jwt = token;
  let herz = null;
  let herzRef = null;
  let frist = null;

  const rufe = (fn, wert) => { try { fn?.(wert); } catch (e) { try { console.error('Online-Realtime:', e); } catch (x) { /* egal */ } } };
  function sende(t, event, payload, jr = joinRef) {
    if (!ws || ws.readyState !== 1) return null;
    const r = String(++ref);
    try { ws.send(JSON.stringify({ topic: t, event, payload, ref: r, join_ref: jr })); } catch (e) { weg(); return null; }
    return r;
  }
  function aufraeumen() {
    clearInterval(herz); herz = null; clearTimeout(frist); frist = null;
    if (ws) { ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null; try { ws.close(); } catch (e) { /* egal */ } }
  }
  function weg() {
    if (!offen) return;
    offen = false; zustand = 'weg';
    aufraeumen();
    rufe(beiZustand, 'weg');
  }
  function beitreten() {
    clearTimeout(frist);
    joinRef = String(ref + 1);
    sende(topic, 'phx_join', {
      config: { broadcast: { ack: false, self: false }, presence: { key: '' }, private: false,
        postgres_changes: [{ event: 'UPDATE', schema: 'public', table: 'partien_online', filter: `id=eq.${id}` }] },
      access_token: jwt,
    }, joinRef);
    frist = setTimeout(() => { if (!beigetreten) weg(); }, fristMs);
  }
  function schlagen() {
    if (herzRef) { weg(); return; } // die vorige Antwort fehlt noch
    herzRef = sende('phoenix', 'heartbeat', {}, null);
    clearTimeout(frist);
    frist = setTimeout(() => { if (herzRef) weg(); }, fristMs);
  }
  function empfange(ev) {
    let m;
    try { m = JSON.parse(ev?.data); } catch (e) { return; }
    if (!m || typeof m !== 'object') return;
    if (m.topic === 'phoenix' && m.event === 'phx_reply') {
      if (m.ref && m.ref === herzRef) { herzRef = null; clearTimeout(frist); frist = null; }
      return;
    }
    if (m.topic !== topic) return;
    if (m.event === 'phx_reply' && m.ref === joinRef) {
      if (m.payload?.status !== 'ok') { weg(); return; }
      beigetreten = true; clearTimeout(frist); frist = null;
      herz = setInterval(schlagen, herzMs);
      return;
    }
    if (m.event === 'system') {
      if (m.payload?.status === 'ok' && m.payload?.extension === 'postgres_changes') {
        if (zustand !== 'bereit') { zustand = 'bereit'; rufe(beiZustand, 'bereit'); }
      } else if (m.payload?.status === 'error') weg();
      return;
    }
    if (m.event === 'phx_error' || m.event === 'phx_close') { weg(); return; }
    if (m.event === 'postgres_changes' && m.payload?.data?.type === 'UPDATE') rufe(beiMeldung);
  }

  try {
    ws = new Klasse(realtimeUrl());
    ws.onopen = () => { if (offen) beitreten(); };
    ws.onmessage = (ev) => { if (offen) empfange(ev); };
    ws.onerror = () => weg();
    ws.onclose = () => weg();
    frist = setTimeout(() => { if (!beigetreten) weg(); }, fristMs);
  } catch (e) {
    // kein WebSocket moeglich: wie ein Abbruch melden, aber erst nach der Rueckgabe (der Aufrufer kennt das Objekt dann)
    setTimeout(weg, 0);
  }

  return {
    token(neu) {
      if (!offen || !neu || neu === jwt) return;
      jwt = neu;
      if (beigetreten) sende(topic, 'access_token', { access_token: neu });
    },
    schliesse() {
      if (!offen) return;
      if (beigetreten) sende(topic, 'phx_leave', {});
      offen = false; zustand = 'zu';
      aufraeumen();
    },
    zustand: () => zustand,
  };
}
