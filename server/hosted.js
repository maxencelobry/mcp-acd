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

export const publicLookup = (host, options, done) => dns.lookup(host, { ...options, all: true }, (e, list) => {
  if (e) return done(e);
  if (!list.length || !list.every(a => isPublicAddress(a.address))) return done(Object.assign(new Error('Not a public address'), { code: 'EACCES' }));
  return options.all ? done(null, list) : done(null, list[0].address, list[0].family);
});

const agent = new https.Agent({ keepAlive: true, maxSockets: 8, maxFreeSockets: 2 });
let arriving = 0; // bytes being received, for everyone: they live outside the memory that Node watches
/** Like fetch, for what acd.js asks of it, but only towards the public internet, without redirects, and up to `max` bytes. */
export function publicFetch(url, { method, headers, body, signal, max = 12 * MB } = {}, { lookup = publicLookup, request = https.request } = {}) {
  let size = 0, over = false;
  return new Promise((resolve, reject) => {
    const u = new URL(url), fail = m => reject(new Error(m));
    // An address written in figures is never looked up, so the filter above would not see it.
    if (u.protocol !== 'https:' || isIP(u.hostname.replace(/^\[|\]$/g, ''))) return fail('Refused address');
    if (body !== undefined && typeof body !== 'string') return fail('Refused body');
    const req = request(u, { method, headers: { ...headers, ...(body === undefined ? {} : { 'content-length': Buffer.byteLength(body) }) }, signal, agent, lookup }, res => {
      const s = res.statusCode;
      if (s < 200 || s > 599 || (s >= 300 && s < 400)) { res.destroy(); return fail(s >= 300 && s < 400 ? 'Refused redirect' : 'Refused status'); }
      const parts = [];
      res.on('data', d => { if (over) return; size += d.length; arriving += d.length; if (size > max || arriving > 50 * MB) { res.destroy(); fail('Answer too large'); } else parts.push(d); });
      res.on('error', reject);
      // An exception in here would belong to nobody, and stop the server for every firm.
      res.on('end', () => { try { resolve(new Response([204, 205].includes(s) ? null : Buffer.concat(parts), { status: s, headers: Object.entries(res.headers).filter(([, v]) => typeof v === 'string') })); } catch (e) { reject(e); } });
    });
    req.on('upgrade', (_res, socket) => { socket.destroy(); fail('Refused upgrade'); });
    req.on('close', () => setImmediate(fail, 'Closed')); // whatever happened, the caller is told
    req.on('error', reject);
    req.end(body);
  }).finally(() => { over = true; arriving -= size; });
}

// ---- who may come in

const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I/L: the code is read out on the phone
export const newCode = () => Array.from({ length: 3 }, () => Array.from({ length: 5 }, () => LETTERS[randomInt(LETTERS.length)]).join('')).join('-');
const codeHash = code => sha(`firm ${String(code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')}`);
/** An ACD server and its connection reference, however the address was copied. */
const placeOf = url => { try { return readConfig({ ACD_URL: url, ACD_API_KEY: '-' }).base.slice(0, -4).toLowerCase(); } catch { return null; } };
/** `url` is optional: the code then opens that ACD only, and is of no use to another firm. */
export const newFirm = (name, code, url) => {
  const acd = url && placeOf(url);
  if (url && !acd) throw new AcdError('This is not a full ACD address. Example: https://isuite.your-firm.fr/cnx1225');
  return { id: randomBytes(6).toString('hex'), name, code: codeHash(code), since: new Date().toISOString().slice(0, 10), ...(acd ? { acd } : {}) };
};
const maySee = (firm, url) => !firm.acd || firm.acd === placeOf(url);

/** The list of firms, read again as soon as the file changes. Only a print of each code is in it. */
export function readFirms(file) {
  let stamp = null, firms = [], said = false;
  const list = () => {
    try { const { mtimeMs } = statSync(file); if (mtimeMs !== stamp) { firms = JSON.parse(readFileSync(file, 'utf8')); stamp = mtimeMs; } said = false; } catch (e) { firms = []; stamp = null; if (!said) console.error(`mcp-acd: the list of firms cannot be read, nobody comes in (${e.code ?? 'not JSON'})`); said = true; }
    return firms;
  };
  return { byCode: code => list().find(f => f.code === codeHash(code)), active: (id, url) => list().some(f => f.id === id && (url === undefined || maySee(f, url))) };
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

// ---- the settings, and the way in

export function readHostedConfig(env = process.env) {
  const secret = env.ACD_SECRET?.trim() ?? '';
  if (secret.length < 43) throw new AcdError('ACD_SECRET must be a random secret of at least 43 characters: openssl rand -base64 48');
  let url;
  try { url = new URL(env.ACD_PUBLIC_URL); } catch { throw new AcdError('ACD_PUBLIC_URL is missing: the https address people reach this server at.'); }
  if (url.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(url.hostname)) throw new AcdError('ACD_PUBLIC_URL must start with https://');
  if (!env.ACD_FIRMS) throw new AcdError('ACD_FIRMS is missing: the file that lists the firms, made by scripts/firm.mjs');
  return { secret, publicUrl: url.origin, firms: readFirms(env.ACD_FIRMS), host: env.HOST || '127.0.0.1', port: Number(env.PORT) || 3000 };
}

const inFrench = m => (/must include the connection|address is not valid|must start with https/.test(m) ? 'Cette adresse n’est pas complète. Ouvrez votre ACD dans le navigateur et copiez toute l’adresse de la page, par exemple https://isuite.votre-cabinet.fr/cnx1225'
  : /No access given/.test(m) ? 'Il manque l’identifiant ou son mot de passe. Si vous avez une clé API, choisissez « Un seul dossier » et collez-la dans le champ « Clé API ».'
  : /No key given/.test(m) ? 'Il manque la clé API.'
  : /refuses this API key|does not open this operation/.test(m) ? 'ACD refuse cette clé API. Copiez-la en entier, ou créez-en une autre.'
  : /refuses this login/.test(m) ? 'ACD refuse cet identifiant ou ce mot de passe. Attention, ACD bloque l’utilisateur dix minutes après cinq erreurs.'
  : 'ACD ne répond pas à cette adresse. Vérifiez-la, et que votre ACD s’ouvre bien depuis l’extérieur du cabinet.');

/** What http.js needs to know about this mode. `send` is replaced in the tests. */
export function hostedAccess({ firms }, { send = publicFetch, patience = 25_000, deadline = 180_000 } = {}) {
  const clients = new Map(), files = new Map(), calls = new Map(), inside = new Map();
  let everyone = 0, read = 0;
  /** A place for one request, or null when the firm or the server has too many. It bounds its time and what it reads. */
  const task = (firm, time = deadline) => {
    const n = inside.get(firm) ?? 0;
    if (everyone >= 60 || n >= 10) return null;
    everyone++;
    inside.set(firm, n + 1);
    const stop = new AbortController(), clock = setTimeout(() => stop.abort(), time);
    let mine = 0, ended = false;
    setMaxListeners(0, stop.signal);
    return {
      signal: stop.signal, time,
      take(bytes) {
        mine += bytes; read += bytes;
        if (mine > 40 * MB) throw new AcdError('This reads too much at once. Ask for one client file, or a shorter period.');
        if (read > 80 * MB) throw new AcdError('The server is busy. Try again in a moment.');
      },
      end() {
        if (ended) return;
        ended = true;
        clearTimeout(clock);
        stop.abort();
        everyone--; read -= mine;
        if (inside.get(firm) > 1) inside.set(firm, inside.get(firm) - 1); else inside.delete(firm);
      },
    };
  };
  const drop = () => {
    const t = Date.now();
    for (const [k, c] of clients) if (c.used < t - 20 * MINUTE) clients.delete(k);
    for (const [k, f] of files) if (f.until < t) files.delete(k);
    for (const [k, c] of calls) if (c.since < t - MINUTE) calls.delete(k);
  };
  setInterval(drop, MINUTE).unref();
  const within = (acd, t) => ({ ...acd, call: (operation, options = {}) => acd.call(operation, { ...options, task: t }) });
  const settings = g => ({ ACD_URL: g.url, ACD_API_KEY: g.key, ACD_USER: g.user, ACD_PASSWORD: g.password });

  return {
    hosted: true,
    mayGoBackTo,
    /** Checks what was typed on the page, and gives what the encrypted tokens will carry. */
    async enter(body) {
      const firm = firms.byCode(body.code);
      if (!firm) throw new AcdError('Ce code d’accès n’est pas reconnu.');
      const text = k => String(body[k] ?? '').trim().slice(0, 500), byKey = body.way !== 'user';
      const grant = { firm: firm.id, url: text('url'), ...(byKey ? { key: text('key') } : { user: text('user'), password: String(body.password ?? '').slice(0, 500) }) };
      if (!maySee(firm, grant.url) && placeOf(grant.url)) throw new AcdError('Ce code est réservé à l’adresse ACD de votre cabinet. Vérifiez l’adresse, ou écrivez-nous si elle a changé.');
      const t = task(firm.id, patience);
      if (!t) throw new AcdError('Trop de demandes en même temps. Réessayez dans un instant.');
      try {
        if (byKey && !grant.key) throw new AcdError('No key given');
        const acd = createClient(readConfig(settings(grant)), { fetch: send });
        const late = new Promise((_, no) => t.signal.addEventListener('abort', () => no(new AcdError('late'))));
        late.catch(() => {});
        await Promise.race([clientFiles(within(acd, t)), late]);
      } catch (e) { throw new AcdError(inFrench(e instanceof AcdError ? e.message : '')); } finally { t.end(); }
      return grant;
    },
    active: grant => Boolean(grant?.firm) && firms.active(grant.firm, grant.url),
    /** One client per access, kept while it is used, so that its calls to ACD still leave one at a time. */
    acd(grant, publicUrl, t) {
      const id = sha(JSON.stringify([grant.firm, grant.url, grant.key, grant.user, grant.password]));
      let c = clients.get(id);
      if (!c) {
        if (clients.size >= 500) clients.delete(clients.keys().next().value);
        const acd = createClient({ ...readConfig(settings(grant)), write: false, folder: '' }, { fetch: send });
        clients.set(id, c = { acd: { ...acd, readOnly: true, keepFile: (name, bytes) => {
          drop();
          const size = Buffer.byteLength(bytes);
          let total = size, own = size; for (const f of files.values()) { total += f.size; if (f.firm === grant.firm) own += f.size; }
          if (own > 30 * MB || total > 80 * MB) throw new AcdError('Too many files are waiting to be downloaded. Try again in a few minutes.');
          const key = randomBytes(24).toString('base64url');
          files.set(key, { firm: grant.firm, name: String(name).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 120), bytes, size, until: Date.now() + 15 * MINUTE });
          return { download: `${publicUrl}/files/${key}`, linkWorksFor: '15 minutes' };
        } } });
      }
      c.used = Date.now();
      return t ? within(c.acd, t) : c.acd;
    },
    task: grant => task(grant.firm),
    /** True when a firm asks far more than its conversations would, however many accesses it made. */
    slowDown(grant) {
      const k = grant.firm, c = calls.get(k);
      if (!c || c.since < Date.now() - MINUTE) { calls.set(k, { since: Date.now(), n: 1 }); return false; }
      return ++c.n > 300;
    },
    file: async key => { const f = files.get(key); if (!f || f.until < Date.now() || !firms.active(f.firm)) throw new AcdError('expired'); return f; },
  };
}
