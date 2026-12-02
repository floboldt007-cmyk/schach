import { setzeSpeicher } from '../js/storage.js';
import { fordereCodeAn, pruefeCode, erneuereSitzung, abmelden, speichereCloudStand, ladeCloudStand,
  speichereBenutzername, setzeKontoFetch, sitzung, eigenerName, meinName, ladeProfil, NAME_SCHLUESSEL, ladeStandAufGeraet, kontoFreigeschaltet,
  SICHTBAR_SCHLUESSEL, RUECKFALL_SCHLUESSEL, uebernimmLinkSitzung, googleAnmeldeUrl, meldeMitGoogleAn, aktiveSitzung, userId,
  ABGEGLICHEN_SCHLUESSEL, istAbgeglichen, hatSpielstand, gleicheNachAnmeldung, planeSicherung, linkAnmeldungFrisch, vorschau,
  anmeldeUrl, anmeldewege, setzeAnmeldewege, mehrFortschritt,
  SYNC_SCHLUESSEL, VERDRAENGT_SCHLUESSEL, synchronisiere, standHash, verdraengterStand, holeVerdraengtZurueck, gemerkterStand, cloudStand,
 } from '../js/konto.js';
import { SUPABASE_URL } from '../js/konto-config.js';
import { setzeSprache } from '../js/sprache.js';

let ok = 0, gesamt = 0;
function pruefe(name, wert, extra = '') { gesamt++; if (wert) ok++; else console.error('FEHLER ' + name, extra); }
const m = new Map(); globalThis.localStorage = { getItem: (k) => m.get(k) ?? null, setItem: (k,v) => m.set(k,String(v)), removeItem: (k) => m.delete(k), key: (i) => [...m.keys()][i] ?? null, get length(){ return m.size; } };
Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'Test' }, configurable: true }); // Node 21+: navigator nur mit Getter setzeSpeicher(globalThis.localStorage);
pruefe('Konto-Gruppe anfangs verborgen', !kontoFreigeschaltet('#arena'));
pruefe('Konto-Gruppe erst nach #konto dauerhaft sichtbar', kontoFreigeschaltet('#konto') && localStorage.getItem(SICHTBAR_SCHLUESSEL) === '1' && kontoFreigeschaltet('#einstellungen'));
const antworten = []; const calls = [];
setzeKontoFetch(async (url, opt) => { calls.push({ url, ...opt }); const x = antworten.shift() || { status: 200, body: {} }; return { ok: x.status < 400, status: x.status, async json(){ return x.body; } }; });
const session = { access_token: 'a.' + Buffer.from(JSON.stringify({ sub: 'u1' })).toString('base64url') + '.x', refresh_token: 'r', expires_at: 9999999999, user: { id: 'u1', email: 'a@b.de' } };

antworten.push({ status: 200, body: {} }); await fordereCodeAn('a@b.de');
pruefe('Code anfordern', calls.at(-1).url.endsWith('/auth/v1/otp') && JSON.parse(calls.at(-1).body).create_user === true);
antworten.push({ status: 200, body: {} }); await fordereCodeAn('a@b.de', 'https://floboldt007-cmyk.github.io/schach/?sprache=en');
pruefe('Code anfordern schickt die App-Adresse als redirect_to (sonst fuehrt der Link nach github.io/ ohne /schach/)',
  calls.at(-1).url === SUPABASE_URL + '/auth/v1/otp?redirect_to=' + encodeURIComponent('https://floboldt007-cmyk.github.io/schach/?sprache=en'), calls.at(-1).url);
for (const basis of ['', 'capacitor://localhost/', 'javascript:alert(1)']) {
  antworten.push({ status: 200, body: {} }); await fordereCodeAn('a@b.de', basis);
  pruefe('Code anfordern ohne redirect_to bei Adresse "' + basis + '"', calls.at(-1).url === SUPABASE_URL + '/auth/v1/otp', calls.at(-1).url);
}
// Bot-Schutz (Cloudflare Turnstile, js/botschutz.js): mit Token geht es als gotrue_meta_security.captcha_token mit (so liest
// Supabase Auth es in verifyCaptcha); ohne Token bleibt der Body genau wie vorher, damit nichts bricht, solange CAPTCHA aus ist
antworten.push({ status: 200, body: {} }); await fordereCodeAn('a@b.de', '', 'tok-123');
pruefe('Bot-Schutz: Token im Body als gotrue_meta_security.captcha_token', JSON.stringify(JSON.parse(calls.at(-1).body))
  === JSON.stringify({ email: 'a@b.de', create_user: true, gotrue_meta_security: { captcha_token: 'tok-123' } }), calls.at(-1).body);
antworten.push({ status: 200, body: {} }); await fordereCodeAn('a@b.de', '');
pruefe('Bot-Schutz: ohne Token nur email und create_user (wie vor dem Bot-Schutz)', JSON.stringify(Object.keys(JSON.parse(calls.at(-1).body))) === '["email","create_user"]', calls.at(-1).body);
antworten.push({ status: 200, body: session }); await pruefeCode('a@b.de', '123456');
pruefe('Code prüfen und Sitzung speichern', sitzung().refresh_token === 'r' && calls.at(-1).url.endsWith('/auth/v1/verify'));
localStorage.setItem('schach-arena:konto:sitzung', JSON.stringify({ ...session, expires_at: 1 })); antworten.push({ status: 200, body: { ...session, refresh_token: 'r2' } }); await erneuereSitzung();
pruefe('Sitzung erneuern', sitzung().refresh_token === 'r2' && calls.at(-1).url.includes('grant_type=refresh_token'));
localStorage.setItem('schach-arena:v1:partien', '[]'); antworten.push({ status: 201, body: null }); await speichereCloudStand();
pruefe('Hochladen mit Auth und Prefer', calls.at(-1).headers.Authorization.startsWith('Bearer ') && calls.at(-1).headers.Prefer === 'resolution=merge-duplicates');
{
  const lokal = { modus: 'zuzweit', zuzweit: { weiss: 'Anna privat', schwarz: 'Ben privat', drehen: true }, zuege: ['e2e4'] };
  localStorage.setItem('schach-arena:v1:partien', JSON.stringify([lokal]));
  localStorage.setItem('schach-arena:v1:laufend', JSON.stringify(lokal));
  localStorage.setItem('schach-arena:v1:einstellungen:zuzweit', JSON.stringify(lokal.zuzweit));
  antworten.push({ status: 201, body: null }); await speichereCloudStand();
  const stand = JSON.parse(calls.at(-1).body).stand;
  pruefe('Lokale Namen fehlen im Cloud-Spielstand und in den Einstellungen', !JSON.stringify(stand).includes('privat')
    && !('schach-arena:v1:einstellungen:zuzweit' in stand)
    && JSON.parse(stand['schach-arena:v1:partien'])[0].zuzweit.weiss === 'Weiß'
    && JSON.parse(stand['schach-arena:v1:laufend']).zuzweit.schwarz === 'Schwarz');
  pruefe('Cloud-Sicherung aendert die Namen auf dem Geraet nicht', localStorage.getItem('schach-arena:v1:laufend').includes('Anna privat')
    && localStorage.getItem('schach-arena:v1:einstellungen:zuzweit').includes('Ben privat'));
}
antworten.push({ status: 200, body: [{ stand: {}, format_version: 1 }] }); const cloud = await ladeCloudStand(); pruefe('Cloud laden', cloud.format_version === 1);
antworten.push({ status: 409, body: { code: '23505' } }); let nameFehler = ''; try { await speichereBenutzername('Flo_1'); } catch(e) { nameFehler=e.message; } pruefe('belegter Benutzername freundlich', /vergeben/.test(nameFehler));
{
  // Namensfilter (T-012, js/namen.js): gesperrte Namen gehen gar nicht erst zum Server; der Server hat das letzte Wort
  const fehlerVon = async (name) => { try { await speichereBenutzername(name); return ''; } catch (e) { return e.message; } };
  let n = calls.length;
  pruefe('Namensfilter: reservierter Name ("Adm1n") freundlich und ohne Anfrage', /Crownmate oder dem Hilfe-Team/.test(await fehlerVon('Adm1n')) && calls.length === n);
  pruefe('Namensfilter: anstoessiger Name freundlich und ohne Anfrage', /geht leider nicht/.test(await fehlerVon('xX_H1tl3r_Xx')) && calls.length === n);
  antworten.push({ status: 400, body: { code: 'P0001', message: 'NAME_UNZULAESSIG', hint: 'anstoessig', details: null } });
  pruefe('Namensfilter: Server-Kennung NAME_UNZULAESSIG (anstoessig) wird derselbe Hinweis', /geht leider nicht/.test(await fehlerVon('Hans_99')) && calls.length === n + 1);
  antworten.push({ status: 400, body: { code: 'P0001', message: 'NAME_UNZULAESSIG', hint: 'reserviert', details: null } });
  pruefe('Namensfilter: Server-Kennung NAME_UNZULAESSIG (reserviert) wird der Hinweis "Hilfe-Team"', /Hilfe-Team/.test(await fehlerVon('Hans_98')));
  antworten.push({ status: 400, body: { code: 'P0001', message: 'NAME_GESPERRT', details: '2026-12-24T10:00:00Z' } });
  pruefe('Monats-Sperre bleibt eigener Hinweis mit Datum (nicht mit dem Filter verwechselt)', /30 Tagen.*2026/.test(await fehlerVon('Hans_97')));
  n = calls.length; antworten.push({ status: 201, body: null });
  pruefe('Namensfilter: harmloser Name mit Sperrwort-Teil ("Scunthorpe") geht zum Server', (await fehlerVon('Scunthorpe')) === '' && calls.length === n + 1);
  // ein Name, den das Konto schon traegt, bleibt (auch wenn er heute gesperrt waere): "Jetzt sichern" darf nicht scheitern
  localStorage.setItem(NAME_SCHLUESSEL, JSON.stringify({ konto: 'u1', name: 'Admin_Alt' }));
  n = calls.length; antworten.push({ status: 201, body: null });
  pruefe('Namensfilter: der eigene bestehende Name geht weiter zum Server', (await fehlerVon('admin_alt')) === '' && calls.length === n + 1);
  localStorage.removeItem(NAME_SCHLUESSEL);
}
{
  // eigener Benutzername (Flo 01.11.2026: ein Freund sah "Flo" als seinen Namen): Merker je Nutzer-ID, sonst "Du"
  localStorage.setItem('schach-arena:konto:sitzung', JSON.stringify(session));
  localStorage.removeItem(NAME_SCHLUESSEL);
  pruefe('Name: ohne Benutzernamen heisst der Spieler "Du", nie "Flo"', eigenerName() === null && meinName() === 'Du');
  setzeKontoFetch(async () => ({ ok: true, status: 201, async json() { return null; } }));
  await speichereBenutzername('lena_spielt');
  pruefe('Name: gespeicherter Benutzername gilt sofort', eigenerName() === 'lena_spielt' && meinName() === 'lena_spielt');
  localStorage.setItem(NAME_SCHLUESSEL, JSON.stringify({ konto: 'anderer', name: 'max_99' }));
  pruefe('Name: der Merker einer anderen Nutzer-ID gilt nicht', eigenerName() === null && meinName() === 'Du');
  setzeKontoFetch(async () => ({ ok: true, status: 200, async json() { return [{ user_id: 'u1', benutzername: 'max_99' }]; } }));
  await ladeProfil();
  pruefe('Name: Profil laden merkt den Benutzernamen', meinName() === 'max_99');
  setzeKontoFetch(async () => ({ ok: true, status: 204, async json() { return null; } }));
  await abmelden();
  pruefe('Name: Abmelden vergisst ihn', localStorage.getItem(NAME_SCHLUESSEL) === null && meinName() === 'Du');
  localStorage.setItem('schach-arena:konto:sitzung', JSON.stringify(session));
}
let offline = ''; setzeKontoFetch(async () => { throw new Error('offline'); }); try { await fordereCodeAn('a@b.de'); } catch(e) { offline=e.message; } pruefe('Offline-Fehler freundlich', /offline/.test(offline));
localStorage.setItem('schach-arena:v1:partien', '[1]'); ladeStandAufGeraet({ format_version: 1, stand: { 'schach-arena:v1:partien': '[2]' } });
pruefe('Cloud laden mit Rückfall-Sicherung', localStorage.getItem('schach-arena:v1:partien') === '[2]' && !!localStorage.getItem(RUECKFALL_SCHLUESSEL));
setzeKontoFetch(async () => ({ ok:true,status:204,async json(){return null;} })); await abmelden(); pruefe('Abmelden löscht lokale Sitzung', sitzung() === null);
{ // Abmelden: lokal sofort, der Server nur fuer diese Sitzung (scope=local) und mit Frist
  const rufe = []; let haengt = true;
  setzeKontoFetch(async (url, opt) => { rufe.push({ url, ...opt }); if (haengt) await new Promise(() => {}); return { ok: true, status: 204, async json() { return null; } }; });
  localStorage.setItem('schach-arena:konto:sitzung', JSON.stringify(session));
  const fertig = abmelden({ frist: 30 });
  pruefe('Abmelden entfernt die Sitzung sofort, ohne auf den Server zu warten', sitzung() === null);
  await fertig;
  pruefe('Abmelden meldet nur diese Sitzung beim Server ab (scope=local) und haengt nie', rufe.length === 1 && rufe[0].url.endsWith('/auth/v1/logout?scope=local'), rufe[0]?.url);
  haengt = false;
}
const mitAntwort = (status, body) => setzeKontoFetch(async () => ({ ok: status < 400, status, async json() { return body; } }));
mitAntwort(403, { code: 403, error_code: 'otp_expired', msg: 'Token has expired or is invalid for a@b.de' });
let serverFehler = ''; try { await pruefeCode('a@b.de', '123456'); } catch (e) { serverFehler = e.message; }
pruefe('Falscher oder abgelaufener Code (GoTrue: otp_expired): ein Text fuer beides, Server-Text nie angezeigt',
  /stimmt nicht oder ist abgelaufen/.test(serverFehler) && !/Token|a@b\.de/.test(serverFehler), serverFehler);
mitAntwort(400, { code: 400, error_code: 'email_address_not_authorized', msg: 'Email address "a@b.de" cannot be used' });
serverFehler = ''; try { await fordereCodeAn('a@b.de'); } catch (e) { serverFehler = e.message; }
pruefe('E-Mail nicht freigegeben (eingebauter Versand, Testphase): eigener Text', /Testphase/.test(serverFehler) && !/a@b\.de/.test(serverFehler), serverFehler);
mitAntwort(400, { code: 400, error_code: 'validation_failed', msg: 'Unable to validate email address: a@b.de' });
serverFehler = ''; try { await fordereCodeAn('a@b.de'); } catch (e) { serverFehler = e.message; }
pruefe('Unbekannte Kennung erscheint im Sammeltext (fuer den Tester-Bericht), nie die E-Mail', serverFehler === 'Serverfehler (400, validation_failed)', serverFehler);
mitAntwort(500, { msg: 'Error sending magic link email to a@b.de' });
serverFehler = ''; try { await fordereCodeAn('a@b.de'); } catch (e) { serverFehler = e.message; }
pruefe('Ohne Kennung nur der Status', serverFehler === 'Serverfehler (500)', serverFehler);
mitAntwort(400, { code: 400, error_code: 'captcha_failed', msg: 'captcha protection: request disallowed (no captcha_token found)' });
serverFehler = ''; try { await fordereCodeAn('a@b.de'); } catch (e) { serverFehler = e.message; }
pruefe('Bot-Schutz abgelehnt (captcha_failed): eigener Text statt Serverfehler', /Bot-Schutz/.test(serverFehler) && !/captcha/i.test(serverFehler), serverFehler);
// Neue Konten gesperrt (Supabase "Allow new users to sign up" aus): /otp legt das Konto ueber Signup an und meldet
// signup_disabled, mit create_user:false kaeme otp_disabled (supabase/auth internal/api/signup.go, otp.go)
for (const [kennung, msg] of [['signup_disabled', 'Signups not allowed for this instance'], ['otp_disabled', 'Signups not allowed for otp']]) {
  mitAntwort(422, { code: 422, error_code: kennung, msg });
  serverFehler = ''; try { await fordereCodeAn('a@b.de'); } catch (e) { serverFehler = e.message; }
  pruefe(`Neue Konten gesperrt (${kennung}): eigener Text statt Serverfehler, nie der Server-Text`,
    /noch nicht freigeschaltet/.test(serverFehler) && !/Signups|Serverfehler/.test(serverFehler), serverFehler);
}
mitAntwort(429, { code: 429, error_code: 'over_email_send_rate_limit', msg: 'email rate limit exceeded' });
serverFehler = ''; try { await fordereCodeAn('a@b.de'); } catch (e) { serverFehler = e.message; }
pruefe('Mail-Grenze (429 over_email_send_rate_limit): gleich nochmal oder mit Google', /gleich noch einmal/.test(serverFehler) && /Google/.test(serverFehler) && !/rate limit/.test(serverFehler), serverFehler);
// Kaltreview 13.11.: geerbte Eigenschaften des Objekts sind keine Kennungen
for (const kennung of ['toString', '__proto__', 'constructor']) {
  mitAntwort(400, { code: 400, error_code: kennung, msg: 'x' });
  serverFehler = ''; try { await fordereCodeAn('a@b.de'); } catch (e) { serverFehler = e.message; }
  pruefe(`Kennung ${kennung}: Sammeltext, kein Objekt-Text`, /^Serverfehler \(400/.test(serverFehler) && !/function|\[object|einstellungen\./.test(serverFehler), serverFehler);
}
mitAntwort(429, { msg: 'Too many requests' });
serverFehler = ''; try { await fordereCodeAn('a@b.de'); } catch (e) { serverFehler = e.message; }
pruefe('429 ohne Kennung: Text "Zu viele Versuche" statt Serverfehler', /Zu viele Versuche/.test(serverFehler), serverFehler);
// Kaltreview 13.11. (K2): dieselben Faelle auf Englisch, nie der Server-Text
setzeSprache('en');
for (const [name, status, body, fn, muster] of [
  ['falscher Code', 403, { code: 403, error_code: 'otp_expired', msg: 'Token has expired or is invalid' }, () => pruefeCode('a@b.de', '123456'), /wrong or has expired/],
  ['signup_disabled', 422, { code: 422, error_code: 'signup_disabled', msg: 'Signups not allowed for this instance' }, () => fordereCodeAn('a@b.de'), /not open yet/],
  ['429 Mail-Grenze', 429, { code: 429, error_code: 'over_email_send_rate_limit', msg: 'email rate limit exceeded' }, () => fordereCodeAn('a@b.de'), /again in a moment.*Google/],
]) {
  mitAntwort(status, body);
  serverFehler = ''; try { await fn(); } catch (e) { serverFehler = e.message; }
  pruefe(`[en] ${name}: englischer Text, kein Server-Text`, muster.test(serverFehler) && !serverFehler.includes(body.msg), serverFehler);
}
setzeSprache('de');
localStorage.setItem('schach-arena:konto:sitzung', JSON.stringify({ ...session, expires_at: 1 })); localStorage.setItem(ABGEGLICHEN_SCHLUESSEL, 'u1');
mitAntwort(400, { code: 400, error_code: 'refresh_token_not_found', msg: 'Invalid Refresh Token: Refresh Token Not Found' });
serverFehler = ''; try { await aktiveSitzung(); } catch (e) { serverFehler = e.message; }
pruefe('Tote Sitzung: Text "Anmeldung abgelaufen", lokal abgemeldet und Riegel zu (die Gruppe zeigt dann "abgemeldet")',
  /Anmeldung ist abgelaufen/.test(serverFehler) && sitzung() === null && localStorage.getItem(ABGEGLICHEN_SCHLUESSEL) === null, serverFehler);
// R17: altes OAuth2-Format von Supabase Auth (error invalid_grant, kein error_code) ist dieselbe tote Sitzung
localStorage.setItem('schach-arena:konto:sitzung', JSON.stringify({ ...session, expires_at: 1 })); localStorage.setItem(ABGEGLICHEN_SCHLUESSEL, 'u1');
mitAntwort(400, { error: 'invalid_grant', error_description: 'Invalid Refresh Token: Refresh Token Not Found' });
serverFehler = ''; try { await aktiveSitzung(); } catch (e) { serverFehler = e.message; }
pruefe('Tote Sitzung im alten Format (invalid_grant): Text "Anmeldung abgelaufen", lokal abgemeldet, Riegel zu, kein Server-Text',
  /Anmeldung ist abgelaufen/.test(serverFehler) && !/invalid|Refresh Token/i.test(serverFehler) && sitzung() === null && localStorage.getItem(ABGEGLICHEN_SCHLUESSEL) === null, serverFehler);
// R18: Gesperrtes Konto (user_banned) und ungueltige Sitzung (validation_failed) beim Erneuern melden ebenfalls ab.
// Der Fehlertext bleibt der eigene der Kennung (Entscheid loeschseite-3), nur die Sitzung faellt weg.
for (const [kennung, status, muster] of [['user_banned', 403, /gesperrt/], ['validation_failed', 400, /^Serverfehler \(400, validation_failed\)$/]]) {
  localStorage.setItem('schach-arena:konto:sitzung', JSON.stringify({ ...session, expires_at: 1 })); localStorage.setItem(ABGEGLICHEN_SCHLUESSEL, 'u1');
  mitAntwort(status, { code: status, error_code: kennung, msg: 'Server-Text mit a@b.de' });
  serverFehler = ''; try { await aktiveSitzung(); } catch (e) { serverFehler = e.message; }
  pruefe(`Erneuern mit ${kennung}: lokal abgemeldet, Riegel zu, eigener Text, kein Server-Text`,
    muster.test(serverFehler) && !serverFehler.includes('a@b.de') && sitzung() === null && localStorage.getItem(ABGEGLICHEN_SCHLUESSEL) === null, serverFehler);
}
// Andere Auth-Aufrufe bleiben: user_banned beim Code pruefen behaelt seinen Text und laesst die gespeicherte Sitzung stehen
localStorage.setItem('schach-arena:konto:sitzung', JSON.stringify(session));
mitAntwort(403, { code: 403, error_code: 'user_banned', msg: 'User is banned' });
serverFehler = ''; try { await pruefeCode('a@b.de', '123456'); } catch (e) { serverFehler = e.message; }
pruefe('Code pruefen mit user_banned: Text "gesperrt", Sitzung bleibt', /gesperrt/.test(serverFehler) && sitzung()?.refresh_token === 'r', serverFehler);
// Eine Antwort ohne Kennung beim Erneuern (500) meldet weiter NICHT ab
localStorage.setItem('schach-arena:konto:sitzung', JSON.stringify({ ...session, expires_at: 1 }));
mitAntwort(500, { msg: 'kaputt' });
serverFehler = ''; try { await aktiveSitzung(); } catch (e) { serverFehler = e.message; }
pruefe('Erneuern mit 500 ohne Kennung: Sitzung bleibt', /Serverfehler/.test(serverFehler) && sitzung()?.refresh_token === 'r', serverFehler);
// Kaltreview R18 (37, Befund 1): eine spaete user_banned-Antwort einer alten Erneuerung meldet eine neuere Sitzung nie ab
// (Schutz ueber epoche und refresh_token in erneuere; Muster kaltreview-belege/probe.mjs Block 4)
{
  const tokVon = (sub) => 'a.' + Buffer.from(JSON.stringify({ sub })).toString('base64url') + '.x';
  for (const [fall, waehrend, soll] of [
    ['Ab- und Neuanmeldung', async () => { await abmelden({ frist: 5 }); localStorage.setItem('schach-arena:konto:sitzung', JSON.stringify({ ...session, refresh_token: 'r2' })); }, 'r2'],
    ['anderer Tab, anderes Konto', async () => { localStorage.setItem('schach-arena:konto:sitzung', JSON.stringify({ access_token: tokVon('u7'), refresh_token: 'r-u7', expires_at: 9999999999, user: { id: 'u7', email: 'c@d.de' } })); }, 'r-u7'],
  ]) {
    localStorage.setItem('schach-arena:konto:sitzung', JSON.stringify({ ...session, refresh_token: 'r1', expires_at: 1 }));
    let gib; const spaet = new Promise((r) => { gib = r; });
    setzeKontoFetch(async (url) => {
      if (url.includes('grant_type=refresh_token')) { await spaet; return { ok: false, status: 403, async json() { return { code: 403, error_code: 'user_banned', msg: 'x' }; } }; }
      return { ok: true, status: 204, async json() { return null; } };
    });
    const lauf = aktiveSitzung().then(() => 'ok', (e) => e.message);
    await new Promise((r) => setTimeout(r, 10)); await waehrend(); gib();
    const text = await lauf;
    pruefe(`Veraltete user_banned-Antwort (${fall}): neuere Sitzung bleibt`, sitzung()?.refresh_token === soll, { text, gespeichert: sitzung()?.refresh_token });
  }
}
{ // Anmelde-Link (Rueckfall ohne SMTP): Sitzung uebernehmen, Token aus der Adresse entfernen
  const tok = 'a.' + Buffer.from(JSON.stringify({ sub: 'u9', email: 'link@b.de' })).toString('base64url') + '.x';
  let neu = null; const ort = { hash: `#access_token=${tok}&expires_in=3600&refresh_token=rl&token_type=bearer&type=magiclink`, pathname: '/schach/', search: '' };
  const genommen = uebernimmLinkSitzung(ort, { replaceState: (_, __, u) => { neu = u; } });
  pruefe('Anmelde-Link: Sitzung übernommen, Token aus der Adresse entfernt', genommen && sitzung()?.refresh_token === 'rl' && sitzung()?.email === 'link@b.de' && neu === '/schach/#einstellungen/konto' && !neu.includes('token'), neu);
  neu = null; const fehler = uebernimmLinkSitzung({ hash: '#error=access_denied&error_code=otp_expired', pathname: '/', search: '' }, { replaceState: (_, __, u) => { neu = u; } });
  pruefe('Abgelaufener Link: Fehler aus der Adresse entfernt, Sitzung unverändert', fehler && neu === '/#einstellungen/konto' && sitzung()?.refresh_token === 'rl');
  pruefe('Normale Adresse bleibt unberührt', uebernimmLinkSitzung({ hash: '#arena', pathname: '/', search: '' }, { replaceState: () => { throw new Error('nicht aufrufen'); } }) === false);
}
{ // Anmeldung mit Google (Supabase OAuth): Adresse, Weiterleitung, Rueckkehr mit #konto#access_token=...
  const url = googleAnmeldeUrl('https://floboldt007-cmyk.github.io/schach/');
  pruefe('Google: Adresse von /auth/v1/authorize mit provider=google und redirect_to auf #konto',
    url === SUPABASE_URL + '/auth/v1/authorize?provider=google&redirect_to=' + encodeURIComponent('https://floboldt007-cmyk.github.io/schach/#konto')
    && url.startsWith('https://usaamcqypmvgqmsbfecb.supabase.co/auth/v1/authorize?provider=google&redirect_to=https%3A%2F%2Ffloboldt007-cmyk.github.io%2Fschach%2F%23konto'), url);
  const q = new URL(url).searchParams;
  pruefe('Google: genau provider und redirect_to, kein Geheimnis in der Adresse', [...q.keys()].join(',') === 'provider,redirect_to'
    && q.get('redirect_to') === 'https://floboldt007-cmyk.github.io/schach/#konto' && !/secret|client_id|apikey|sb_/i.test(url), url);
  let ziel = null; const ort = { href: 'http://127.0.0.1:9500/schach/?test#einstellungen', assign: (u) => { ziel = u; } };
  const geliefert = meldeMitGoogleAn(ort);
  pruefe('Google: Basis aus location ohne Hash (Suche bleibt), location.assign aufgerufen', ziel === geliefert
    && new URL(ziel).searchParams.get('redirect_to') === 'http://127.0.0.1:9500/schach/?test#konto', ziel);
  const tok = 'a.' + Buffer.from(JSON.stringify({ sub: 'u7', email: 'g@gmail.example' })).toString('base64url') + '.x';
  let neu = null;
  localStorage.removeItem(SICHTBAR_SCHLUESSEL);
  const genommen = uebernimmLinkSitzung({ hash: `#konto#access_token=${tok}&expires_at=9999999999&expires_in=3600&provider_token=GOOGLE&refresh_token=rg&token_type=bearer`, pathname: '/schach/', search: '' },
    { replaceState: (_, __, u) => { neu = u; } });
  pruefe('Google: Rückkehr mit #konto#access_token übernommen, Tokens (auch provider_token) aus der Adresse entfernt',
    genommen && sitzung()?.refresh_token === 'rg' && sitzung()?.email === 'g@gmail.example' && neu === '/schach/#einstellungen/konto'
    && !JSON.stringify(sitzung()).includes('GOOGLE') && localStorage.getItem(SICHTBAR_SCHLUESSEL) === null, JSON.stringify({ neu, s: sitzung() }));
  neu = null;
  pruefe('Google: abgebrochene Anmeldung (#error=...) räumt die Adresse auf, Sitzung bleibt', uebernimmLinkSitzung({ hash: '#error=access_denied&error_description=abgebrochen', pathname: '/schach/', search: '' },
    { replaceState: (_, __, u) => { neu = u; } }) && neu === '/schach/#einstellungen/konto' && sitzung()?.refresh_token === 'rg');
  pruefe('Google: #konto allein ist keine Rückkehr', uebernimmLinkSitzung({ hash: '#konto', pathname: '/', search: '' }, { replaceState: () => { throw new Error('nicht aufrufen'); } }) === false);
  // fuer js/daten.js exportiert
  pruefe('aktiveSitzung und userId exportiert (Sitzung, Benutzer-ID aus dem Token)', userId(sitzung()) === 'u7' && (await aktiveSitzung()).refresh_token === 'rg');
}
{ // Abgleich-Riegel (Ultracode-Pruefung PR #76): automatisch hochgeladen wird erst nach einem Abgleich auf diesem Geraet.
  // Anlass: Der Anmelde-Link oeffnet einen zweiten Tab oder Safari (leerer Speicher); ein abgebrochener Konflikt-Dialog
  // oder ein Tab ohne Abgleich ueberschrieb sonst beim Verlassen der Einstellungen den Cloud-Stand.
  const rufe = []; const antw = [];
  setzeKontoFetch(async (url, opt) => { rufe.push({ url, ...opt }); const x = antw.shift() || { status: 200, body: [] }; return { ok: x.status < 400, status: x.status, async json() { return x.body; } }; });
  const uploads = () => rufe.filter((c) => c.url.endsWith('/rest/v1/spielstaende') && c.method === 'POST').length;
  const warteKurz = () => new Promise((r) => setTimeout(r, 20));
  const sitzungVon = (sub) => JSON.stringify({ access_token: 'a.' + Buffer.from(JSON.stringify({ sub, email: sub + '@b.de' })).toString('base64url') + '.x', refresh_token: 'r-' + sub, expires_at: 9999999999, email: sub + '@b.de' });
  const cloudMit = (n) => ({ status: 200, body: [{ stand: { 'schach-arena:v1:partien': JSON.stringify(Array.from({ length: n }, (_, i) => ({ id: 'c' + i }))) }, format_version: 1 }] });
  const leereV1 = () => { for (const k of Object.keys(Object.fromEntries([...Array(localStorage.length)].map((_, i) => [localStorage.key(i), 1])))) if (k.startsWith('schach-arena:v1:')) localStorage.removeItem(k); };
  localStorage.setItem('schach-arena:konto:sitzung', sitzungVon('u5')); localStorage.removeItem(ABGEGLICHEN_SCHLUESSEL);
  leereV1(); localStorage.setItem('schach-arena:v1:partien', JSON.stringify([{ id: 'p1' }, { id: 'p2' }]));
  planeSicherung(0); await warteKurz();
  pruefe('Ohne Abgleich lädt planeSicherung nichts hoch (anderer Tab, abgebrochener Dialog)', uploads() === 0 && !istAbgeglichen());
  antw.push(cloudMit(7)); const k = await gleicheNachAnmeldung(true);
  // Flo 02.11.2026 ("immer der aktuelle Stand"): kein Dialog mehr, mehr Fortschritt gewinnt, der andere bleibt zurueckholbar
  pruefe('Ohne Wahl entscheidet der Fortschritt: 7 Cloud-Partien schlagen 2 auf dem Gerät, kein Upload, Gerätestand zurückholbar',
    k === 'cloud' && uploads() === 0 && istAbgeglichen() && JSON.parse(localStorage.getItem('schach-arena:v1:partien')).length === 7
    && JSON.parse(verdraengterStand().stand['schach-arena:v1:partien']).length === 2, JSON.stringify(k));
  antw.push(cloudMit(7), { status: 201, body: null });
  pruefe('Wahl "geraet" lädt hoch und öffnet den Riegel für genau diese Nutzer-ID', (await gleicheNachAnmeldung('geraet')) === 'geraet' && uploads() === 1
    && istAbgeglichen() && localStorage.getItem(ABGEGLICHEN_SCHLUESSEL) === 'u5');
  antw.push({ status: 201, body: null }); planeSicherung(0); await warteKurz();
  pruefe('Nach dem Abgleich sichert planeSicherung wie bisher', uploads() === 2);
  localStorage.setItem('schach-arena:konto:sitzung', sitzungVon('u6'));
  pruefe('Der Riegel gilt nur für die Nutzer-ID, mit der abgeglichen wurde', !istAbgeglichen());
  localStorage.setItem('schach-arena:konto:sitzung', sitzungVon('u5')); antw.push({ status: 204, body: null }); await abmelden();
  pruefe('Abmelden schließt den Riegel wieder', localStorage.getItem(ABGEGLICHEN_SCHLUESSEL) === null && sitzung() === null);
  { // Wettlauf (Ultracode-Pruefung 30.10.): Abmelden, waehrend der Abgleich auf die Cloud wartet
    let gib; const spaet = new Promise((r) => { gib = r; });
    setzeKontoFetch(async (url, opt) => { rufe.push({ url, ...opt }); if (url.includes('/rest/v1/spielstaende') && opt.method !== 'POST') { await spaet; return { ok: true, status: 200, async json() { return cloudMit(4).body; } }; } return { ok: true, status: 204, async json() { return null; } }; });
    leereV1(); localStorage.setItem('schach-arena:konto:sitzung', sitzungVon('u7')); localStorage.removeItem(ABGEGLICHEN_SCHLUESSEL);
    localStorage.removeItem(RUECKFALL_SCHLUESSEL);
    const abgleich = gleicheNachAnmeldung();
    await warteKurz(); await abmelden({ frist: 10 });
    gib(); const ergebnis = await abgleich;
    pruefe('Abmelden waehrend des Abgleichs: nichts zurueck aufs Geraet geschrieben', ergebnis === null && localStorage.getItem('schach-arena:v1:partien') === null
      && localStorage.getItem(RUECKFALL_SCHLUESSEL) === null && !istAbgeglichen(), String(ergebnis));
  }
  { // Spaete Erneuerung (Ultracode-Pruefung 30.10.): Die Antwort kommt erst nach dem Abmelden und darf die Sitzung nicht
    // zurueckbringen; ein Upload, der auf die Erneuerung wartet, geht nicht mehr raus
    let gib; const spaet = new Promise((r) => { gib = r; }); const posts = [];
    const alt = JSON.parse(sitzungVon('u9')); localStorage.setItem('schach-arena:konto:sitzung', JSON.stringify({ ...alt, expires_at: 1 }));
    localStorage.setItem(ABGEGLICHEN_SCHLUESSEL, 'u9'); localStorage.setItem('schach-arena:v1:partien', JSON.stringify([{ id: 'q1' }]));
    setzeKontoFetch(async (url, opt) => {
      if (url.includes('grant_type=refresh_token')) { await spaet; return { ok: true, status: 200, async json() { return { ...alt, refresh_token: 'r-neu', expires_at: 9999999999 }; } }; }
      if (opt.method === 'POST' && url.endsWith('/rest/v1/spielstaende')) posts.push(url);
      return { ok: true, status: 204, async json() { return null; } };
    });
    const upload = speichereCloudStand().then(() => 'hochgeladen', (e) => e.message);
    await warteKurz(); await abmelden({ frist: 10 });
    gib(); const ergebnis = await upload;
    pruefe('Spaete Erneuerung nach dem Abmelden: Sitzung kommt nicht zurueck, nichts hochgeladen', sitzung() === null && posts.length === 0
      && ergebnis !== 'hochgeladen' && !istAbgeglichen(), ergebnis);
    localStorage.removeItem('schach-arena:v1:partien');
    setzeKontoFetch(async (url, opt) => { rufe.push({ url, ...opt }); const x = antw.shift() || { status: 200, body: [] }; return { ok: x.status < 400, status: x.status, async json() { return x.body; } }; });
  }
  { // Gleichzeitige Erneuerungen (Ultracode-Pruefung 30.10., zweite Runde): teilen sich eine Anfrage, keiner scheitert;
    // hat ein anderer Tab schon erneuert (gleiches Konto), gilt dessen Sitzung; bei einem anderen Konto nicht
    const alt = JSON.parse(sitzungVon('u8'));
    const fremd = (sub, rt) => ({ ...JSON.parse(sitzungVon(sub)), refresh_token: rt });
    const lauf = async (waehrend) => {
      let gib; const spaet = new Promise((r) => { gib = r; }); let anfragen = 0;
      localStorage.setItem('schach-arena:konto:sitzung', JSON.stringify({ ...alt, expires_at: 1 }));
      setzeKontoFetch(async (url) => {
        if (url.includes('grant_type=refresh_token')) { anfragen++; await spaet; return { ok: true, status: 200, async json() { return { ...alt, refresh_token: 'r-neu', expires_at: 9999999999 }; } }; }
        return { ok: true, status: 200, async json() { return []; } };
      });
      const a = aktiveSitzung().then((x) => x.refresh_token, (e) => 'FEHLER ' + e.message);
      const b = aktiveSitzung().then((x) => x.refresh_token, (e) => 'FEHLER ' + e.message);
      await warteKurz(); if (waehrend) waehrend(); gib();
      return { a: await a, b: await b, anfragen, gespeichert: sitzung()?.refresh_token || null };
    };
    const r1 = await lauf(null);
    pruefe('Zweimal aktiveSitzung() gleichzeitig: eine Anfrage, beide bekommen die neue Sitzung', r1.anfragen === 1 && r1.a === 'r-neu' && r1.b === 'r-neu' && r1.gespeichert === 'r-neu', r1);
    const r2 = await lauf(() => localStorage.setItem('schach-arena:konto:sitzung', JSON.stringify(fremd('u8', 'r-tab2'))));
    pruefe('Anderer Tab erneuert dasselbe Konto währenddessen: dessen Sitzung gilt, kein „Nicht angemeldet.“', r2.a === 'r-tab2' && r2.b === 'r-tab2' && r2.gespeichert === 'r-tab2', r2);
    const r3 = await lauf(() => localStorage.setItem('schach-arena:konto:sitzung', JSON.stringify(fremd('u7', 'r-u7'))));
    pruefe('Anderer Tab meldet währenddessen ein anderes Konto an: Antwort verworfen, die fremde Sitzung bleibt', /^FEHLER/.test(r3.a) && /^FEHLER/.test(r3.b) && r3.gespeichert === 'r-u7', r3);
    localStorage.removeItem('schach-arena:konto:sitzung');
    setzeKontoFetch(async (url, opt) => { rufe.push({ url, ...opt }); const x = antw.shift() || { status: 200, body: [] }; return { ok: x.status < 400, status: x.status, async json() { return x.body; } }; });
  }
  // Safari nach dem Link: nur die Eintraege eines frischen Starts, keine Partie
  leereV1(); localStorage.removeItem(SYNC_SCHLUESSEL);   // frischer Browser: weder Spielstand noch gemerkter Abgleich
  for (const k2 of ['hinweis-installieren', 'modul:start', 'modul:funken', 'modul:punkte']) localStorage.setItem('schach-arena:v1:' + k2, '{}');
  pruefe('Frischer Start ohne Partie ist kein Spielstand', !hatSpielstand());
  localStorage.setItem('schach-arena:konto:sitzung', sitzungVon('u5')); antw.push(cloudMit(7));
  const leer = await gleicheNachAnmeldung();
  pruefe('Leerer Browser lädt die Cloud ohne Rückfrage und lädt nichts hoch', leer === 'cloud' && JSON.parse(localStorage.getItem('schach-arena:v1:partien')).length === 7
    && uploads() === 2 && istAbgeglichen(), String(leer));
  pruefe('Reine Einstellungen zählen nicht als Spielstand', !hatSpielstand({ 'schach-arena:v1:einstellungen': '{}', 'schach-arena:v1:einstellungen:musik': '{}' }));
  pruefe('Vorschau liest das Level aus dem Funken-Modul (vorher immer Level 1)', vorschau({ 'schach-arena:v1:modul:funken': JSON.stringify({ level: 5, gesamt: 900 }) }).level === 5
    && hatSpielstand({ 'schach-arena:v1:modul:funken': JSON.stringify({ level: 2 }) }));
  localStorage.setItem(ABGEGLICHEN_SCHLUESSEL, 'u5'); antw.push({ status: 200, body: JSON.parse(sitzungVon('u5')) });
  await pruefeCode('u5@b.de', '123456');
  pruefe('Neue Anmeldung per Code verlangt einen neuen Abgleich', localStorage.getItem(ABGEGLICHEN_SCHLUESSEL) === null);
  leereV1(); localStorage.setItem('schach-arena:v1:partien', JSON.stringify([{ id: 'p1' }])); localStorage.setItem(ABGEGLICHEN_SCHLUESSEL, 'u5'); antw.push(cloudMit(3));
  const k2 = await gleicheNachAnmeldung();
  pruefe('Beide Seiten geändert: mehr Fortschritt gewinnt ohne Dialog (Cloud 3 Partien gegen 1 auf dem Gerät)',
    k2 === 'cloud' && JSON.parse(localStorage.getItem('schach-arena:v1:partien')).length === 3 && istAbgeglichen(), JSON.stringify(k2));
  pruefe('Mit einer Partie oder einem anderen Eintrag zählt der Browser als Spielstand',
    hatSpielstand({ 'schach-arena:v1:partien': '[{"id":"x"}]' }) && hatSpielstand({ 'schach-arena:v1:serie': '{}' }) && !hatSpielstand({}));
  localStorage.removeItem(SICHTBAR_SCHLUESSEL);
  uebernimmLinkSitzung({ hash: '#error=access_denied&error_code=otp_expired', pathname: '/', search: '' }, { replaceState() {} });
  pruefe('Abgelaufener Link: Meldung beim Zeichnen der (immer sichtbaren) Konto-Gruppe, Installations-Hinweis wartet, Testbereiche bleiben zu',
    localStorage.getItem(SICHTBAR_SCHLUESSEL) === null && linkAnmeldungFrisch());
}
// Abgleich ueberall (Flo 02.11.2026: "Egal wo ich mich anmelde, in der App oder im Browser, es muss immer der aktuelle Stand sein")
{
  const rufe = []; let cloudZeile = null;
  setzeKontoFetch(async (url, opt) => {
    rufe.push({ url, ...opt });
    if (url.includes('/rest/v1/spielstaende') && opt.method === 'POST') { cloudZeile = { ...JSON.parse(opt.body) }; return { ok: true, status: 201, async json() { return null; } }; }
    if (url.includes('/rest/v1/spielstaende')) return { ok: true, status: 200, async json() { return cloudZeile ? [cloudZeile] : []; } };
    return { ok: true, status: 204, async json() { return null; } };
  });
  const posts = () => rufe.filter((c) => c.method === 'POST' && c.url.endsWith('/rest/v1/spielstaende')).length;
  const leere = () => { for (const k of [...Array(localStorage.length)].map((_, i) => localStorage.key(i))) if (k && k.startsWith('schach-arena:')) localStorage.removeItem(k); };
  const sitz = JSON.stringify({ access_token: 'a.' + Buffer.from(JSON.stringify({ sub: 'g1', email: 'g1@b.de' })).toString('base64url') + '.x', refresh_token: 'rg1', expires_at: 9999999999 });
  const stand = (partien, level = 1, funken = 0) => ({ 'schach-arena:v1:partien': JSON.stringify(Array.from({ length: partien }, (_, i) => ({ id: 'p' + i }))),
    'schach-arena:v1:modul:funken': JSON.stringify({ level, gesamt: funken }) });
  const setzeLokal = (st) => { for (const [k, v] of Object.entries(st)) localStorage.setItem(k, v); };
  const lokalPartien = () => JSON.parse(localStorage.getItem('schach-arena:v1:partien') || '[]').length;
  const cloudPartien = () => JSON.parse(cloudZeile?.stand?.['schach-arena:v1:partien'] || '[]').length;

  leere(); localStorage.setItem('schach-arena:konto:sitzung', sitz);
  pruefe('Fingerabdruck hängt nicht an der Reihenfolge der Schlüssel (jsonb sortiert in der Cloud um)',
    standHash({ a: '1', b: '2' }) === standHash({ b: '2', a: '1' }) && standHash({ a: '1' }) !== standHash({ a: '2' }));
  // iPad (Geraet A) legt den ersten Cloud-Stand an
  setzeLokal(stand(3, 2, 300)); cloudZeile = null;
  pruefe('Erster Abgleich ohne Cloud-Stand: hochladen und merken', (await synchronisiere()) === 'hochgeladen' && cloudPartien() === 3
    && gemerkterStand('g1') === standHash(cloudStand()));
  pruefe('Nichts geändert: keine zweite Sicherung', (await synchronisiere()) === 'gleich' && posts() === 1);
  // Geraet spielt weiter
  setzeLokal(stand(4, 2, 340));
  pruefe('Nur das Gerät geändert: hochladen', (await synchronisiere()) === 'hochgeladen' && cloudPartien() === 4 && posts() === 2);
  // ein anderes Geraet laedt hoch (Cloud aendert sich), dieses Geraet unveraendert
  const merk = JSON.parse(JSON.stringify(cloudZeile.stand));
  cloudZeile = { ...cloudZeile, stand: stand(6, 3, 500) };
  pruefe('Nur die Cloud geändert: laden, ohne hochzuladen', (await synchronisiere()) === 'geladen' && lokalPartien() === 6 && posts() === 2
    && gemerkterStand('g1') === standHash(stand(6, 3, 500)));
  pruefe('Ein Abgleich, der nur lädt, verdrängt nichts', verdraengterStand() === null);
  // In einer Partie (Ergebnis steht noch): nichts laden, nichts schreiben, spaeter
  const vorSpaeter = localStorage.getItem('schach-arena:v1:partien');
  cloudZeile = { ...cloudZeile, stand: stand(8, 3, 520) };
  pruefe('In der Partie: der Abgleich lädt nicht, sondern wartet', (await synchronisiere({ laden: false })) === 'spaeter'
    && localStorage.getItem('schach-arena:v1:partien') === vorSpaeter && gemerkterStand('g1') === standHash(stand(6, 3, 500)));
  localStorage.setItem('schach-arena:v1:einstellungen:zuzweit', JSON.stringify({ weiss: 'Oma', schwarz: 'Opa' }));
  pruefe('Danach lädt er, und die Namen fürs Spiel zu zweit bleiben auf dem Gerät', (await synchronisiere()) === 'geladen' && lokalPartien() === 8
    && JSON.parse(localStorage.getItem('schach-arena:v1:einstellungen:zuzweit')).weiss === 'Oma');
  // Beide geaendert: das Geraet hat mehr Funken -> Geraet gewinnt, Cloud-Stand zurueckholbar
  setzeLokal(stand(7, 3, 620)); cloudZeile = { ...cloudZeile, stand: stand(6, 3, 560) };
  pruefe('Beide geändert, Gerät mit mehr Funken: Gerät gewinnt, Cloud-Stand zurückholbar', (await synchronisiere()) === 'hochgeladen' && cloudPartien() === 7
    && JSON.parse(verdraengterStand().stand['schach-arena:v1:modul:funken']).gesamt === 560);
  // Beide geaendert, gleicher Fortschritt -> Cloud gewinnt (ohne Dialog), Geraetestand zurueckholbar
  setzeLokal({ ...stand(7, 3, 620), 'schach-arena:v1:einstellungen': JSON.stringify({ brett: 'holz' }) });
  cloudZeile = { ...cloudZeile, stand: { ...stand(7, 3, 620), 'schach-arena:v1:einstellungen': JSON.stringify({ brett: 'marmor' }) } };
  pruefe('Beide geändert, gleicher Fortschritt: die Cloud gilt, kein Dialog', (await synchronisiere()) === 'geladen'
    && JSON.parse(localStorage.getItem('schach-arena:v1:einstellungen')).brett === 'marmor'
    && JSON.parse(verdraengterStand().stand['schach-arena:v1:einstellungen']).brett === 'holz');
  // Zurueckholen tauscht, und der naechste Abgleich laedt den zurueckgeholten Stand hoch
  holeVerdraengtZurueck();
  pruefe('Zurückholen: der ersetzte Stand ist wieder da, der jetzige liegt zurück', JSON.parse(localStorage.getItem('schach-arena:v1:einstellungen')).brett === 'holz'
    && JSON.parse(verdraengterStand().stand['schach-arena:v1:einstellungen']).brett === 'marmor');
  pruefe('Nach dem Zurückholen lädt der Abgleich ihn hoch', (await synchronisiere()) === 'hochgeladen' && JSON.parse(cloudZeile.stand['schach-arena:v1:einstellungen']).brett === 'holz');
  // "Alles zuruecksetzen" (Text: der leere Stand ersetzt auch die Cloud): hochladen, Cloud-Stand zurueckholbar
  const vorher = cloudPartien();
  for (const k of ['schach-arena:v1:partien', 'schach-arena:v1:modul:funken']) localStorage.removeItem(k);
  pruefe('Zurücksetzen auf einem abgeglichenen Gerät: leerer Stand geht hoch, der alte bleibt zurückholbar',
    (await synchronisiere()) === 'hochgeladen' && cloudPartien() === 0 && JSON.parse(verdraengterStand().stand['schach-arena:v1:partien']).length === vorher);
  // Neues Geraet, nie abgeglichen, mit eigenem kleinen Stand: mehr Fortschritt der Cloud gewinnt
  cloudZeile = { ...cloudZeile, stand: merk };
  leere(); localStorage.setItem('schach-arena:konto:sitzung', sitz); setzeLokal(stand(1, 1, 20));
  pruefe('Neues Gerät mit kleinem eigenem Stand: Cloud mit mehr Fortschritt gilt', (await synchronisiere()) === 'geladen' && lokalPartien() === 4);
  // Zwei Aufrufe gleichzeitig teilen sich einen Lauf
  const a = synchronisiere(); const b = synchronisiere();
  pruefe('Gleichzeitige Abgleiche laufen nur einmal', a === b);
  await a;
  // Anderes Konto: der gemerkte Abgleich und der verdraengte Stand gelten nicht
  pruefe('Gemerkter Abgleich und ersetzter Stand gelten nur für ihr Konto', gemerkterStand('anderes') === null && verdraengterStand('anderes') === null);
  leere();
}

// Konto fuer alle (Flo 31.10.2026): Anmeldewege vom Server, Apple-Adresse, Empfehlung im Konflikt-Dialog
{
  const apple = anmeldeUrl('apple', 'https://floboldt007-cmyk.github.io/schach/');
  pruefe('Apple: gleiche Form wie Google (provider=apple, redirect_to mit #konto)', new URL(apple).searchParams.get('provider') === 'apple'
    && new URL(apple).searchParams.get('redirect_to') === 'https://floboldt007-cmyk.github.io/schach/#konto', apple);
  pruefe('Anmeldewege: E-Mail und Google an, Apple aus, bis es in Supabase eingerichtet ist (feste Liste, keine Abfrage beim Server)',
    anmeldewege().email === true && anmeldewege().google === true && anmeldewege().apple === false);
  setzeAnmeldewege({ email: true, google: true, apple: true });
  pruefe('Anmeldewege: zum Testen umschaltbar', anmeldewege().apple === true);
  setzeAnmeldewege(null);
  pruefe('Mehr Fortschritt: erst Level, dann Funken, dann Partien, Gleichstand ohne Empfehlung',
    mehrFortschritt({ level: 5, partien: 3 }, { level: 2, partien: 40 }) === 'geraet' && mehrFortschritt({ level: 2, partien: 3 }, { level: 2, partien: 9 }) === 'cloud'
    && mehrFortschritt({ level: 2, funken: 300, partien: 3 }, { level: 2, funken: 250, partien: 9 }) === 'geraet'
    && mehrFortschritt({ level: 3, partien: 7 }, { level: 3, partien: 7 }) === null && mehrFortschritt({}, { level: 4 }) === 'cloud');
  pruefe('Ohne #konto: Testbereiche bleiben zu (kontoFreigeschaltet), auch nach einer Anmeldung', (() => { localStorage.removeItem(SICHTBAR_SCHLUESSEL); return !kontoFreigeschaltet('#einstellungen'); })());
}
{
  // C30: abo:stand geht beim Abmelden mit, nur fuer das Konto, das sich abmeldet. Verglichen wird der ganze Speicher mit Werten.
  const abo = await import('../js/abo.js');
  const ABO = abo.STAND_SCHLUESSEL; const SITZ = 'schach-arena:konto:sitzung';
  const ALLE = ['abo:alter', 'abo:kauf', 'abo:produkt', 'abo:stand', 'daten:warteschlange', 'daten:widerruf', 'daten:zustimmung', 'konto:abgeglichen',
    'konto:abgleich-stand', 'konto:freund-einladung', 'konto:geladen', 'konto:geparkt:u2', 'konto:hinweis', 'konto:kaufbesitz', 'konto:nach-laden',
    'konto:name', 'konto:rueckfall', 'konto:sichtbar', 'konto:sitzung', 'konto:sonderstuecke', 'konto:verdraengt', 'konto:wochenwertung',
    'online:einladung', 'schule:gemeldet', 'schule:offen', 'schule:raetsel', 'schule:stand', 'v1:partien', 'fremd:x'].map((k) => 'schach-arena:' + k);
  const IMMER = [SITZ, ABGEGLICHEN_SCHLUESSEL, NAME_SCHLUESSEL, 'schach-arena:konto:kaufbesitz'];
  const bild = (ohne = []) => JSON.stringify([...m].filter(([k]) => !ohne.includes(k)).sort());
  const belege = (uid = 'u1') => { m.clear(); for (const k of ALLE) localStorage.setItem(k, JSON.stringify({ uid: 'u1', k })); localStorage.setItem(SITZ, JSON.stringify(session)); localStorage.setItem(ABO, JSON.stringify({ uid, premium: true })); };
  const ok204 = async () => ({ ok: true, status: 204, async json() { return null; } });
  for (const [name, fn] of [['mit Netz', ok204], ['offline', async () => { throw new Error('offline'); }]]) {
    belege(); const soll = bild([...IMMER, ABO]); setzeKontoFetch(fn); await abmelden({ frist: 50 });
    pruefe('C30 Abmelden ' + name + ': genau vier Eintraege und abo:stand weg, alles andere gleich', bild() === soll, bild());
  }
  belege('u2'); const soll2 = bild(IMMER); setzeKontoFetch(ok204); await abmelden({ frist: 50 });
  pruefe('C30 abo:stand eines anderen Kontos bleibt', bild() === soll2, bild());
  for (const kaputt of ['null', '7', '{']) {
    belege(); localStorage.setItem(ABO, kaputt); const s3 = bild(IMMER); await abmelden({ frist: 50 });
    pruefe('C30 unlesbarer abo:stand bleibt, Abmelden geht: ' + kaputt, bild() === s3, bild());
  }
  // zweiter Tab meldet u2 an, waehrend das Hochladen beim Abmelden wartet (Befund 2: dass die Sitzung von u2 faellt, ist alt)
  for (const uid of ['u1', 'u2']) {
    belege(uid); localStorage.setItem(ABGEGLICHEN_SCHLUESSEL, 'u1'); localStorage.setItem(SYNC_SCHLUESSEL, JSON.stringify({ konto: 'u1', hash: 'alt' }));
    let los; const tor = new Promise((r) => { los = r; }); setzeKontoFetch(async () => { await tor; throw new Error('offline'); });
    const weg = abmelden({ frist: 200 }); await new Promise((r) => setTimeout(r, 20));
    localStorage.setItem(SITZ, JSON.stringify({ ...session, refresh_token: 'rB', user: { id: 'u2' } }));
    const vorher = localStorage.getItem(ABO); los(); await weg;
    pruefe('C30 inzwischen anderes Konto: abo:stand unveraendert (' + uid + ')', localStorage.getItem(ABO) === vorher, localStorage.getItem(ABO));
  }
  // dasselbe Konto, waehrenddessen erneuert: gilt weiter als die abzumeldende Sitzung
  belege(); localStorage.setItem(ABGEGLICHEN_SCHLUESSEL, 'u1'); localStorage.setItem(SYNC_SCHLUESSEL, JSON.stringify({ konto: 'u1', hash: 'alt' }));
  { let los; const tor = new Promise((r) => { los = r; }); setzeKontoFetch(async () => { await tor; throw new Error('offline'); });
    const weg = abmelden({ frist: 200 }); await new Promise((r) => setTimeout(r, 20)); localStorage.setItem(SITZ, JSON.stringify({ ...session, refresh_token: 'r-neu' })); los(); await weg;
    pruefe('C30 dasselbe Konto erneuert: abo:stand weg', localStorage.getItem(ABO) === null); }
  // Anmelde-Ruecknahme (Tausch-Merker laesst sich nicht schreiben) laesst abo:stand stehen
  belege('u1'); localStorage.setItem(SYNC_SCHLUESSEL, JSON.stringify({ konto: 'u1', hash: 'alt' })); localStorage.removeItem(ABGEGLICHEN_SCHLUESSEL);
  localStorage.setItem(SITZ, JSON.stringify({ ...session, access_token: 'x', user: { id: 'u2' } }));
  { const echt = localStorage.setItem; localStorage.setItem = (k, v) => { if (k === 'schach-arena:konto:tausch') throw new Error('voll'); return echt.call(localStorage, k, v); };
    setzeKontoFetch(async () => ({ ok: true, status: 200, async json() { return []; } }));
    const vorher = localStorage.getItem(ABO); const f = await gleicheNachAnmeldung().then(() => '', (e) => e.message); localStorage.setItem = echt;
    pruefe('C30 Anmelde-Ruecknahme: abgemeldet, abo:stand unveraendert', f !== '' && sitzung() === null && localStorage.getItem(ABO) === vorher, f); }
  // spaete Abo-Antwort nach dem Abmelden legt nichts wieder an
  { belege(); let los; const tor = new Promise((r) => { los = r; });
    setzeKontoFetch(ok204); abo.setzeAboFetch(async (url) => { await tor; return { ok: true, status: 200, async json() { return url.includes('ist_premium') ? true : []; }, async text() { return url.includes('ist_premium') ? 'true' : '[]'; } }; });
    const spaet = abo.istPremium({ neu: true }); await new Promise((r) => setTimeout(r, 20)); await abmelden({ frist: 50 }); los(); await spaet; abo.setzeAboFetch(null);
    pruefe('C30 spaete Abo-Antwort: abo:stand bleibt weg', localStorage.getItem(ABO) === null); }
  // C31: Antwort fuer u1 kommt, nachdem u2 angemeldet ist und seinen Stand gespeichert hat: u2 bleibt unveraendert
  { belege(); let los; const tor = new Promise((r) => { los = r; });
    abo.setzeAboFetch(async (url) => { await tor; return { ok: true, status: 200, async json() { return url.includes('ist_premium') ? true : []; }, async text() { return url.includes('ist_premium') ? 'true' : '[]'; } }; });
    const spaet = abo.istPremium({ neu: true }); await new Promise((r) => setTimeout(r, 20));
    localStorage.setItem(SITZ, JSON.stringify({ ...session, refresh_token: 'rB', user: { id: 'u2' } })); localStorage.setItem(ABO, JSON.stringify({ uid: 'u2', premium: false }));
    const vorher = bild(); los(); await spaet; abo.setzeAboFetch(null);
    pruefe('C31 spaete Antwort fuer u1 laesst den Stand von u2 stehen', bild() === vorher, localStorage.getItem(ABO)); }
  // C31: beim Abmelden zeigt sich, dass die Anmeldung ungueltig ist: abo:stand bleibt (Datenschutz Abschnitt 4)
  { belege(); localStorage.setItem(SITZ, JSON.stringify({ ...session, expires_at: 1 })); localStorage.setItem(ABGEGLICHEN_SCHLUESSEL, 'u1');
    localStorage.setItem(SYNC_SCHLUESSEL, JSON.stringify({ konto: 'u1', hash: 'alt' })); const soll = bild(IMMER); const rufe = [];
    setzeKontoFetch(async (url) => { rufe.push(url); return { ok: false, status: 400, async json() { return { error_code: 'refresh_token_not_found' }; } }; });
    await abmelden({ frist: 200 });
    pruefe('C31 Anmeldung beim Abmelden ungueltig: vier Eintraege weg, abo:stand bleibt', bild() === soll && rufe.some((u) => u.includes('grant_type=refresh_token')), bild()); }
  // abgelaufene Sitzung: nur Anmeldung und Abgleich-Merker
  belege(); localStorage.setItem(SITZ, JSON.stringify({ ...session, expires_at: 1 })); const soll4 = bild([SITZ, ABGEGLICHEN_SCHLUESSEL]);
  setzeKontoFetch(async () => ({ ok: false, status: 400, async json() { return { error_code: 'refresh_token_not_found' }; } })); await erneuereSitzung().catch(() => {});
  pruefe('C30 abgelaufene Sitzung: nur Anmeldung und Abgleich-Merker weg', bild() === soll4, bild());
  m.clear();
}
console.log(`${ok}/${gesamt} bestanden`); process.exit(ok === gesamt ? 0 : 1);
