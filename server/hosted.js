// The hosted mode: one server for several firms. A firm pastes one address into its assistant, types its access code and
// its ACD access on our page, and that is all. This file holds what a shared server needs on top of http.js:
//
// - who may come in: a code per firm, cut off at once by removing it from the list (scripts/firm.mjs);
// - where the server may go: a firm types the address of its ACD, so an address that leads to this machine or to a
//   private network is refused, at the very moment of connecting (a name can change its mind between two look-ups);
// - what stays here: nothing on disk. The ACD access travels encrypted inside the assistant's own token, and is held in
//   memory only while it is used.
import { createHash, randomBytes, randomInt } from 'node:crypto';
import dns from 'node:dns';
import { setMaxListeners } from 'node:events';
import { readFileSync, statSync } from 'node:fs';
import https from 'node:https';
import { BlockList, isIP } from 'node:net';
import { networkInterfaces } from 'node:os';
import { clientFiles } from './accounting.js';
import { AcdError, createClient, readConfig } from './acd.js';
import { fileName } from './files.js';
import { readRules, withRules } from './rules.js';

const MINUTE = 60_000, MB = 1024 * 1024;
const sha = s => createHash('sha256').update(s).digest('hex');

// ---- where the server may go

const never = new BlockList();
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]]) never.addSubnet(net, bits);
// IPv6: only the public range, without the parts of it that carry an IPv4 address inside.
const public6 = new BlockList();
public6.addSubnet('2000::', 3, 'ipv6');
for (const [net, bits] of [['2001::', 32], ['2001:db8::', 32], ['2002::', 16]]) never.addSubnet(net, bits, 'ipv6');

export function isPublicAddress(ip) {
  const v = isIP(ip);
  if (!v || Object.values(networkInterfaces()).flat().some(i => i.address === ip)) return false;
  return v === 4 ? !never.check(ip) : public6.check(ip, 'ipv6') && !never.check(ip, 'ipv6');
}

// Not dns.lookup: it has four threads for the whole server and never gives up, so a few slow names stopped everyone.
const names = new dns.Resolver({ timeout: 3000, tries: 2 });
const askFor = (host, family) => new Promise(yes => names[`resolve${family}`](host, (e, list) => yes(e ? { e, list: [] } : { list: list.map(address => ({ address, family })) })));
export const publicLookup = (host, options, done) => Promise.all([4, 6].filter(f => !options.family || options.family === f).map(f => askFor(host, f))).then(answers => {
  const list = answers.flatMap(a => a.list), local = /(^|\.)localhost\.?$/i.test(host);
  if (!list.length && !local) return done(answers[0].e ?? Object.assign(new Error('No address'), { code: 'ENOTFOUND' }));
  if (local || !list.every(a => isPublicAddress(a.address))) return done(Object.assign(new Error('Not a public address'), { code: 'EACCES' }));
  return options.all ? done(null, list) : done(null, list[0].address, list[0].family);
});

// `timeout` closes a connection nobody uses any more; a question under way has its own, in acd.js.
const agent = new https.Agent({ keepAlive: true, maxSockets: 8, maxFreeSockets: 2, maxTotalSockets: 200, timeout: 10_000 });
// Bytes being received: they live outside the memory that Node watches. One firm never holds more than a third of them.
let arriving = 0;
const arrivingFor = new Map();
const less = (map, k, n) => { const left = (map.get(k) ?? 0) - n; if (left > 0) map.set(k, left); else map.delete(k); };
/** Like fetch, for what acd.js asks of it, but only towards the public internet, without redirects, and up to `max` bytes. */
export function publicFetch(url, { method, headers, body, signal, who = '', max = 12 * MB } = {}, { lookup = publicLookup, request = https.request } = {}) {
  let size = 0, over = false, idle;
  return new Promise((resolve, reject) => {
    const u = new URL(url), fail = m => reject(new Error(m));
    // An address written in figures is never looked up, so the filter above would not see it.
    if (u.protocol !== 'https:' || isIP(u.hostname.replace(/^\[|\]$/g, ''))) return fail('Refused address');
    if (body !== undefined && typeof body !== 'string') return fail('Refused body');
    const req = request(u, { method, headers: { ...headers, ...(body === undefined ? {} : { 'content-length': Buffer.byteLength(body) }) }, signal, agent, lookup }, res => {
      const s = res.statusCode;
      if (s < 200 || s > 599 || (s >= 300 && s < 400)) { res.destroy(); return fail(s >= 300 && s < 400 ? 'Refused redirect' : 'Refused status'); }
      const stop = (m, code) => { res.destroy(); reject(Object.assign(new Error(m), { code })); };
      idle = setTimeout(stop, 10_000, 'Stalled');
      // One block that grows: an answer cut into single bytes would otherwise leave millions of small ones.
      let got = Buffer.allocUnsafe(64 * 1024);
      res.on('data', d => {
        if (over) return;
        idle.refresh();
        const at = size;
        size += d.length; arriving += d.length;
        arrivingFor.set(who, (arrivingFor.get(who) ?? 0) + d.length);
        if (size > max) return stop('Answer too large', 'TOO_LARGE');
        if (arriving > 75 * MB || arrivingFor.get(who) > 26 * MB) return stop('Too much at once', 'BUSY');
        if (size > got.length) { const more = Buffer.allocUnsafe(Math.min(max, Math.max(got.length * 2, size))); got.copy(more, 0, 0, at); got = more; }
        d.copy(got, at);
      });
      res.on('error', reject);
      // An exception in here would belong to nobody, and stop the server for every firm.
      res.on('end', () => { try { resolve(new Response([204, 205].includes(s) ? null : got.subarray(0, size), { status: s, headers: Object.entries(res.headers).filter(([, v]) => typeof v === 'string') })); } catch (e) { reject(e); } });
    });
    req.on('upgrade', (_res, socket) => { socket.destroy(); fail('Refused upgrade'); });
    req.on('close', () => setImmediate(fail, 'Closed')); // whatever happened, the caller is told
    req.on('error', reject);
    req.end(body);
  }).finally(() => { over = true; clearTimeout(idle); arriving -= size; less(arrivingFor, who, size); });
}

// ---- who may come in

const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I/L: the code is read out on the phone
export const newCode = () => Array.from({ length: 3 }, () => Array.from({ length: 5 }, () => LETTERS[randomInt(LETTERS.length)]).join('')).join('-');
const codeHash = code => sha(`firm ${String(code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(-15)}`);
/** An ACD server and its connection reference, however the address was copied. */
const placeOf = url => { try { return readConfig({ ACD_URL: url, ACD_API_KEY: '-' }).base.slice(0, -4).toLowerCase(); } catch { return null; } };
/** `url` is optional: the code then opens that ACD only, and is of no use to another firm. So is `days`, for a trial. */
export const newFirm = (name, code, url, days) => {
  const acd = url && placeOf(url);
  if (url && !acd) throw new AcdError('This is not a full ACD address. Example: https://isuite.your-firm.fr/cnx1225');
  if (days !== undefined && !(Number.isInteger(days) && days > 0 && days <= 3660)) throw new AcdError('The number of days must be between 1 and 3660.');
  return { id: randomBytes(6).toString('hex'), name, code: codeHash(code), since: today(), ...(acd ? { acd } : {}), ...(days ? { until: new Date(Date.now() + days * 24 * 60 * MINUTE).toISOString().slice(0, 10) } : {}) };
};
const today = () => new Date().toISOString().slice(0, 10);
const over = firm => Boolean(firm.until) && firm.until < today(); // the last day still counts
const maySee = (firm, url) => !firm.acd || firm.acd === placeOf(url);

// The payroll files stay closed until the firm asks for them: they are the most personal, and few questions need them.
const rulesOfFirm = f => readRules({ blocked: f?.blocked, payroll: Boolean(f?.payroll), documents: f?.documents });
const mayUse = (firm, ai) => !firm.only?.length || firm.only.includes(ai);

/** A new code, and everyone signed in with the old one is out: for a lost computer, or someone who left the firm. */
export const renewed = (firm, code) => ({ ...firm, code: codeHash(code), from: Date.now() });

/** The list of firms, read again as soon as the file changes. Only a print of each code is in it. */
export function readFirms(file) {
  let stamp = null, firms = [], said = false;
  const list = () => {
    try { const s = statSync(file), seen = `${s.mtimeMs} ${s.size} ${s.ino}`; /* two changes can bear the same time */ if (seen !== stamp) { firms = JSON.parse(readFileSync(file, 'utf8')); stamp = seen; } said = false; } catch (e) { firms = []; stamp = null; if (!said) console.error(`mcp-acd: the list of firms cannot be read, nobody comes in (${e.code ?? 'not JSON'})`); said = true; }
    return firms;
  };
  return { byCode: code => list().find(f => f.code === codeHash(code)), active: (id, url, ai, at = 0) => list().some(f => f.id === id && !over(f) && at >= (f.from ?? 0) && (url === undefined || maySee(f, url)) && mayUse(f, ai)), brand: id => list().find(f => f.id === id)?.brand, rules: id => {
    const f = list().find(x => x.id === id);
    // Removed, over, or a list that cannot be read: a question under way must not go on as if nothing were closed.
    if (!f || over(f)) throw new AcdError('This access has been closed.');
    return rulesOfFirm(f);
  } };
}

// Where a sign-in may be sent back. Otherwise anyone could make a link to our own page and collect the access typed there.
const BACK = [
  /^https:\/\/claude\.(ai|com)\/api\/mcp\/auth_callback$/, // https://claude.com/docs/connectors/building/authentication
  /^https:\/\/chatgpt\.com\/(connector_platform_oauth_redirect|connector\/oauth\/[\w-]+)$/, // https://developers.openai.com/plugins/build/auth
  /^https:\/\/(callback|chat|console)\.mistral\.ai\/[\w/.-]+$/,
  /^https:\/\/global\.consent\.azure-apim\.net\/redirect\/[\w-]*$/, // Copilot Studio
  // Not https://vscode.dev/redirect: it passes the answer on to whatever address the link names.
  /^cursor:\/\/anysphere\.cursor-[\w-]+\/[\w/-]+$/,
  /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?\/[\w/.-]*$/, // a program on the user's own computer
];
export const mayGoBackTo = uri => BACK.some(r => r.test(uri));
/** Which assistant is signing in, from where the answer goes back: it cannot be claimed by another. A program on the
 *  user's own computer could be any of them. */
export const AIS = { claude: 'Claude', chatgpt: 'ChatGPT', mistral: 'Mistral', copilot: 'Copilot', local: 'un logiciel installé sur l’ordinateur' };
export const aiOf = uri => { try { const h = new URL(uri).host; return /^claude\.(ai|com)$/.test(h) ? 'claude' : h === 'chatgpt.com' ? 'chatgpt' : /\.mistral\.ai$/.test(h) ? 'mistral' : h === 'global.consent.azure-apim.net' ? 'copilot' : 'local'; } catch { return 'local'; } };

// ---- the settings, and the way in

export function readHostedConfig(env = process.env) {
  const secret = env.ACD_SECRET?.trim() ?? '';
  if (secret.length < 43) throw new AcdError('ACD_SECRET must be a random secret of at least 43 characters: openssl rand -base64 48');
  let url;
  try { url = new URL(env.ACD_PUBLIC_URL); } catch { throw new AcdError('ACD_PUBLIC_URL is missing: the https address people reach this server at.'); }
  if (url.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(url.hostname)) throw new AcdError('ACD_PUBLIC_URL must start with https://');
  if (!env.ACD_FIRMS) throw new AcdError('ACD_FIRMS is missing: the file that lists the firms, made by scripts/firm.mjs');
  return { secret, publicUrl: url.origin, firms: readFirms(env.ACD_FIRMS), demo: env.ACD_DEMO_URL || '', host: env.HOST || '127.0.0.1', port: Number(env.PORT) || 3000 };
}

const inFrench = m => (/must include the connection|address is not valid|must start with https/.test(m) ? 'Cette adresse n’est pas complète. Ouvrez votre ACD dans le navigateur et copiez toute l’adresse de la page, par exemple https://isuite.votre-cabinet.fr/cnx1225'
  : /No access given/.test(m) ? 'Il manque l’identifiant ou son mot de passe. Si vous avez une clé API, choisissez « Un seul dossier » et collez-la dans le champ « Clé API ».'
  : /No key given/.test(m) ? 'Il manque la clé API.'
  : /refuses this API key|does not open this operation/.test(m) ? 'ACD refuse cette clé API. Copiez-la en entier, ou créez-en une autre.'
  : /has closed/.test(m) ? 'Votre cabinet a fermé ce dossier à l’IA.'
  : /refuses this login/.test(m) ? 'ACD refuse cet identifiant ou ce mot de passe. Attention, ACD bloque l’utilisateur dix minutes après cinq erreurs.'
  : /No ACD API/.test(m) ? 'Un serveur répond à cette adresse, mais pas votre ACD. Après le nom du serveur doit venir votre référence de connexion, par exemple https://isuite.votre-cabinet.fr/cnx1225'
  : /check the rights/.test(m) ? 'ACD accepte cet utilisateur, mais ne lui ouvre aucun dossier. Vérifiez ses droits dans Gestion des Accès API.'
  : /certificate/.test(m) ? 'Le certificat de sécurité de votre serveur ACD est incomplet ou périmé. Transmettez ce message à votre informaticien.'
  : /not working properly|busy/.test(m) ? 'Votre ACD met trop de temps à répondre ou est surchargé. Réessayez dans quelques minutes.'
  : 'ACD ne répond pas à cette adresse. Vérifiez-la, et que votre ACD s’ouvre bien depuis l’extérieur du cabinet.');

/** What http.js needs to know about this mode. `send` is replaced in the tests. */
export function hostedAccess({ firms, demo }, { send = publicFetch, patience = 25_000, deadline = 180_000, queue = 30_000, log = console.log } = {}) {
  // Anyone may try the invented books of ACD_DEMO_URL without a code. They share one "firm", which reaches nothing else
  // and leaves at least half of the places to the real ones.
  const DEMO = { firm: 'demo', url: demo, user: 'demo', password: 'demo' };
  const active = (id, url, ai, at) => (id === 'demo' ? Boolean(demo) && (url === undefined || url === demo) : firms.active(id, url, ai, at));
  /** `live.at` is the latest sign-in with this access: after a new code, a question of the old one stops halfway. */
  const connect = (grant, live = grant) => withRules(createClient({ ...readConfig(settings(grant)), write: false, folder: '', again: 'Tell the user to disconnect ACD in this assistant’s connectors, then connect it again with the current access.' }, { fetch: send }), () => {
    if (!active(grant.firm, grant.url, grant.ai, live.at)) throw new AcdError('This access has been closed.');
    return rulesNow(grant.firm);
  });
  const rulesNow = firm => (firm !== 'demo' && firms.rules?.(firm)) || readRules({ payroll: false });
  // A file made before a client file was closed may hold it.
  const rulesMark = firm => { const r = rulesNow(firm); return JSON.stringify([[...r.blocked], r.payroll, r.documents]); };
  const say = (firm, event) => log(`firm=${firm} ${event}`);
  const idOf = g => sha(JSON.stringify([g.firm, g.ai, g.url, g.key, g.user, g.password]));
  const clients = new Map(), files = new Map(), calls = new Map(), inside = new Map(), used = new Map(), readFor = new Map(), heldFor = new Map(), waiting = new Map();
  let hour = Math.floor(Date.now() / (60 * MINUTE));
  let everyone = 0, read = 0, held = 0;
  /** A place for one request, or null when the firm or the server has too many. It bounds its time and what it reads. */
  const task = (firm, time = deadline) => {
    const n = inside.get(firm) ?? 0;
    if (everyone >= 60 || n >= (firm === 'demo' ? 30 : 10)) return null;
    everyone++;
    inside.set(firm, n + 1);
    const stop = new AbortController(), clock = setTimeout(() => stop.abort(), time);
    let mine = 0, weight = 0, ended = false;
    setMaxListeners(0, stop.signal);
    return {
      signal: stop.signal, time, firm, until: Date.now() + time,
      take(bytes) {
        if (ended) throw new AcdError('This question was stopped.'); // it would never be given back
        mine += bytes; read += bytes;
        readFor.set(firm, (readFor.get(firm) ?? 0) + bytes);
        if (mine > 100 * MB) throw new AcdError('This reads too much at once. Ask for one client file, or a shorter period.');
        if (read > 200 * MB || readFor.get(firm) > 100 * MB) throw new AcdError('The server is busy. Try again in a moment.');
      },
      /** The memory an answer takes once decoded, in values rather than bytes. */
      weigh(values) {
        if (ended) throw new AcdError('This question was stopped.');
        weight += values; held += values;
        heldFor.set(firm, (heldFor.get(firm) ?? 0) + values);
        if (weight > 4_500_000) throw new AcdError('This reads too much at once. Ask for one client file, or a shorter period.');
        // One firm, or the public demo, never takes all of it: there is always room left for the others.
        if (held > 7_000_000 || heldFor.get(firm) > (firm === 'demo' ? 2_500_000 : 5_500_000)) throw new AcdError('The server is busy. Try again in a moment.');
      },
      end() {
        if (ended) return;
        ended = true;
        clearTimeout(clock);
        stop.abort();
        everyone--; read -= mine; held -= weight;
        less(readFor, firm, mine);
        less(heldFor, firm, weight);
        less(inside, firm, 1);
      },
    };
  };
  /** The same, after a short wait: ten people asking two things at once is an ordinary morning. */
  const placeFor = async (firm, gone) => {
    let t = task(firm);
    if (t || (waiting.get(firm) ?? 0) >= 30) return t;
    waiting.set(firm, (waiting.get(firm) ?? 0) + 1);
    try { for (const end = Date.now() + queue; !t && Date.now() < end && !gone();) { await new Promise(r => setTimeout(r, 250)); t = gone() ? null : task(firm); } } finally { less(waiting, firm, 1); }
    return t;
  };
  const tooOften = k => {
    const c = calls.get(k);
    if (!c || c.since < Date.now() - MINUTE) { calls.set(k, { since: Date.now(), n: 1 }); return false; }
    return ++c.n > (k === 'demo' ? 900 : 300);
  };
  const drop = () => {
    const t = Date.now();
    for (const [k, c] of clients) if (c.used < t - 20 * MINUTE) clients.delete(k);
    for (const [k, f] of files) if (f.until < t) files.delete(k);
    for (const [k, c] of calls) if (c.since < t - MINUTE) calls.delete(k);
    // How much each firm asks, by the hour: enough to answer "who used it?", and nothing about what was read.
    if (hour !== (hour = Math.floor(t / (60 * MINUTE)))) { for (const [firm, n] of used) say(firm, `calls=${n}`); used.clear(); }
  };
  setInterval(drop, MINUTE).unref();
  const within = (acd, t) => ({ ...acd, timeLeft: () => t.until - Date.now(), call: (operation, options = {}) => acd.call(operation, { ...options, task: t }) });
  const settings = g => ({ ACD_URL: g.url, ACD_API_KEY: g.key, ACD_USER: g.user, ACD_PASSWORD: g.password });

  return {
    hosted: true,
    demo: Boolean(demo),
    mayGoBackTo,
    /** Checks what was typed on the page, and gives what the encrypted tokens will carry. */
    async enter(body, back) {
      if (body.demo && demo) return DEMO;
      const firm = firms.byCode(body.code);
      if (!firm) throw new AcdError('Ce code d’accès n’est pas reconnu.');
      if (over(firm)) throw new AcdError(`Ce code d’accès s’est terminé le ${firm.until.split('-').reverse().join('/')}. Écrivez à maxencelobryz@gmail.com pour continuer.`);
      const ai = aiOf(back);
      if (!mayUse(firm, ai)) throw new AcdError(`Votre cabinet n’a pas autorisé ${AIS[ai]}. Il accepte seulement : ${firm.only.map(x => AIS[x]).join(', ')}.`);
      const text = k => String(body[k] ?? '').trim().slice(0, 500), byKey = body.way !== 'user';
      const grant = { firm: firm.id, at: Date.now(), ai, url: (/https?:\/\/[^\s<>"«»]+/i.exec(text('url'))?.[0] ?? text('url')).replace(/^http:/i, 'https:'), ...(byKey ? { key: text('key') } : { user: text('user'), password: String(body.password ?? '').slice(0, 500) }) };
      if (!maySee(firm, grant.url) && placeOf(grant.url)) throw new AcdError('Ce code est réservé à l’adresse ACD de votre cabinet. Vérifiez l’adresse, ou écrivez-nous si elle a changé.');
      const t = tooOften(firm.id) ? null : task(firm.id, patience);
      if (!t) throw new AcdError('Trop de demandes en même temps. Réessayez dans un instant.');
      try {
        if (byKey && !grant.key) throw new AcdError('No key given');
        const acd = connect(grant);
        const late = new Promise((_, no) => t.signal.addEventListener('abort', () => no(new AcdError('late'))));
        late.catch(() => {});
        await Promise.race([clientFiles(within(acd, t)), late]);
      } catch (e) { throw new AcdError(inFrench(e instanceof AcdError ? e.message : '')); } finally { t.end(); }
      clients.delete(idOf(grant)); // it may still hold a refusal that ACD has just lifted
      return grant;
    },
    active: grant => Boolean(grant?.firm) && active(grant.firm, grant.url, grant.ai, grant.at),
    /** One line in the technical log when a firm connects: which one, from which assistant and address. No books in it. */
    entered: (grant, client, ip) => say(grant.firm, `connected with="${String(client).replace(/[^\p{L}\p{N} .()-]/gu, '').slice(0, 40)}" access=${grant.key ? 'key' : 'user'} ip=${ip}`),
    /** One client per access, kept while it is used, so that its calls to ACD still leave one at a time. */
    acd(grant, publicUrl, t) {
      const id = idOf(grant);
      let c = clients.get(id);
      if (!c) {
        if (clients.size >= 500) clients.delete(clients.keys().next().value);
        const live = { at: grant.at }, acd = connect(grant, live);
        clients.set(id, c = { live, acd: { ...acd, readOnly: true, get firm() { return firms.brand?.(grant.firm); }, keepFile: (name, bytes) => {
          drop();
          const size = Buffer.byteLength(bytes);
          let total = size, own = size; for (const f of files.values()) { total += f.size; if (f.firm === grant.firm) own += f.size; }
          if (own > 30 * MB || total > 80 * MB) throw new AcdError('Too many files are waiting to be downloaded. Try again in a few minutes.');
          const key = randomBytes(24).toString('base64url');
          files.set(key, { firm: grant.firm, at: live.at, rules: rulesMark(grant.firm), ai: grant.ai, url: grant.url, name: fileName(name), bytes, size, until: Date.now() + 15 * MINUTE });
          return { download: `${publicUrl}/files/${key}`, linkWorksFor: '15 minutes' };
        } } });
      }
      c.used = Date.now();
      if (grant.at > (c.live.at ?? 0)) c.live.at = grant.at;
      return t ? within(c.acd, t) : c.acd;
    },
    task: (grant, gone) => placeFor(grant.firm, gone),
    /** True when a firm asks far more than its conversations would, however many accesses it made. */
    slowDown(grant) {
      used.set(grant.firm, (used.get(grant.firm) ?? 0) + 1);
      return tooOften(grant.firm);
    },
    file: async key => { const f = files.get(key); if (!f || f.until < Date.now() || !active(f.firm, f.url, f.ai, f.at) || f.rules !== rulesMark(f.firm)) throw new AcdError('expired'); return f; },
  };
}
