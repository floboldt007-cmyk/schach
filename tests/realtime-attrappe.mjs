// Attrappe fuer Supabase Realtime (T-033, 28.11.2026): ein WebSocket-Ersatz, der die Serverseite des Phoenix-Protokolls
// (vsn 1.0.0, JSON-Objekte { topic, event, payload, ref, join_ref }) so weit spielt, wie js/online-realtime.js sie braucht:
// phx_join beantworten, danach die system-Meldung "Subscribed to PostgreSQL", Herzschlag beantworten, Aenderungen einer
// Partie als postgres_changes zustellen. Benutzt von tests/online.test.mjs und werkzeuge/zug-ankunft.mjs; kein Netz.
//
//   const rt = realtimeAttrappe({ zustellMs = 0, verhalten = {} })
//     rt.Socket           Klasse fuer setzeRealtimeSocket()
//     rt.aendere(zeile)   stellt allen Kanaelen, die diese Partie abonniert haben, nach zustellMs ein UPDATE zu
//     rt.kappe()          trennt alle offenen Verbindungen (wie ein Netzabbruch)
//     rt.verbindungen     alle je geoeffneten Sockets (url, gesendet[], offen)
//     verhalten: { joinFehler, ohneSystem, herzStumm, oeffnenScheitert, verschlucke } fuer Fehlerfaelle
export function realtimeAttrappe({ zustellMs = 0, verhalten = {} } = {}) {
  const verbindungen = [];
  class Socket {
    constructor(url) {
      this.url = url; this.readyState = 0; this.gesendet = []; this.kanaele = new Map(); this.offen = false;
      verbindungen.push(this);
      setTimeout(() => {
        if (this.readyState === 3) return;
        if (verhalten.oeffnenScheitert) { this.readyState = 3; this.onerror?.({}); this.onclose?.({ code: 1006 }); return; }
        this.readyState = 1; this.offen = true; this.onopen?.({});
      }, 0);
    }
    send(text) {
      if (this.readyState !== 1) throw new Error('nicht offen');
      const m = JSON.parse(text);
      this.gesendet.push(m);
      if (m.topic === 'phoenix' && m.event === 'heartbeat') {
        if (!verhalten.herzStumm) this.antworte({ topic: 'phoenix', event: 'phx_reply', payload: { status: 'ok', response: {} }, ref: m.ref });
        return;
      }
      if (m.event === 'phx_join') {
        if (verhalten.joinFehler) {
          this.antworte({ topic: m.topic, event: 'phx_reply', payload: { status: 'error', response: { reason: 'abgelehnt' } }, ref: m.ref, join_ref: m.join_ref });
          return;
        }
        const pc = m.payload?.config?.postgres_changes || [];
        this.kanaele.set(m.topic, { joinRef: m.join_ref, pc, token: m.payload?.access_token });
        this.antworte({ topic: m.topic, event: 'phx_reply', payload: { status: 'ok', response: { postgres_changes: pc.map((x, i) => ({ id: i + 1, ...x })) } }, ref: m.ref, join_ref: m.join_ref });
        if (!verhalten.ohneSystem) {
          this.antworte({ topic: m.topic, event: 'system', payload: { status: 'ok', message: 'Subscribed to PostgreSQL', extension: 'postgres_changes', channel: m.topic.replace(/^realtime:/, '') }, ref: null });
        }
        return;
      }
      if (m.event === 'access_token') { const k = this.kanaele.get(m.topic); if (k) k.token = m.payload?.access_token; return; }
      if (m.event === 'phx_leave') { this.kanaele.delete(m.topic); }
    }
    antworte(m) { setTimeout(() => { if (this.readyState === 1) this.onmessage?.({ data: JSON.stringify(m) }); }, 0); }
    close() {
      if (this.readyState === 3) return;
      this.readyState = 3; this.offen = false;
      setTimeout(() => this.onclose?.({ code: 1000 }), 0);
    }
  }
  function aendere(zeile) {
    if (verhalten.verschlucke) return;
    for (const s of verbindungen) {
      if (s.readyState !== 1) continue;
      for (const [topic, k] of s.kanaele) {
        const passt = k.pc.some((x) => x.table === 'partien_online' && x.filter === `id=eq.${zeile.id}` && (x.event === 'UPDATE' || x.event === '*'));
        if (!passt) continue;
        setTimeout(() => {
          if (s.readyState !== 1 || !s.kanaele.has(topic)) return;
          s.onmessage?.({ data: JSON.stringify({ topic, event: 'postgres_changes', ref: null,
            payload: { ids: [1], data: { schema: 'public', table: 'partien_online', type: 'UPDATE', commit_timestamp: zeile.aktualisiert_am, record: zeile, old_record: { id: zeile.id }, errors: null } } }) });
        }, zustellMs);
      }
    }
  }
  function kappe() {
    for (const s of verbindungen) {
      if (s.readyState !== 1) continue;
      s.readyState = 3; s.offen = false;
      setTimeout(() => s.onclose?.({ code: 1006 }), 0);
    }
  }
  return { Socket, aendere, kappe, verbindungen, verhalten };
}
