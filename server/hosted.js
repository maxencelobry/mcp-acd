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
/** Like fetch, for what acd.js asks of it, but only towards the public internet, without redirects, and up to 25 MB. */
export function publicFetch(url, { method, headers, body, signal } = {}, { lookup = publicLookup } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url), fail = m => reject(new Error(m));
    // An address written in figures is never looked up, so the filter above would not see it.
    if (u.protocol !== 'https:' || isIP(u.hostname.replace(/^\[|\]$/g, ''))) return fail('Refused address');
    if (body !== undefined && typeof body !== 'string') return fail('Refused body');
    const req = https.request(u, { method, headers: { ...headers, ...(body === undefined ? {} : { 'content-length': Buffer.byteLength(body) }) }, signal, agent, lookup }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400) { res.destroy(); return fail('Refused redirect'); }
      const parts = []; let size = 0;
      res.on('data', d => { if ((size += d.length) > 25 * MB) { res.destroy(); fail('Answer too large'); } else parts.push(d); });
      res.on('error', reject);
      res.on('end', () => resolve(new Response([204, 205].includes(res.statusCode) ? null : Buffer.concat(parts), { status: res.statusCode, headers: Object.entries(res.headers).filter(([, v]) => typeof v === 'string') })));
    });
    req.on('error', reject);
    req.end(body);
  });
}

// ---- who may come in

const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I/L: the code is read out on the phone
export const newCode = () => Array.from({ length: 3 }, () => Array.from({ length: 5 }, () => LETTERS[randomInt(LETTERS.length)]).join('')).join('-');
const codeHash = code => sha(`firm ${String(code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')}`);
export const newFirm = (name, code) => ({ id: randomBytes(6).toString('hex'), name, code: codeHash(code), since: new Date().toISOString().slice(0, 10) });

/** The list of firms, read again as soon as the file changes. Only a print of each code is in it. */
export function readFirms(file) {
  let stamp = null, firms = [], said = false;
  const list = () => {
    try { const { mtimeMs } = statSync(file); if (mtimeMs !== stamp) { firms = JSON.parse(readFileSync(file, 'utf8')); stamp = mtimeMs; } said = false; } catch (e) { firms = []; stamp = null; if (!said) console.error(`mcp-acd: the list of firms cannot be read, nobody comes in (${e.code ?? 'not JSON'})`); said = true; }
    return firms;
  };
  return { byCode: code => list().find(f => f.code === codeHash(code)), active: id => list().some(f => f.id === id) };
}

// Where a sign-in may be sent back. Otherwise anyone could make a link to our own page and collect the access typed there.
const BACK = [
  /^https:\/\/claude\.(ai|com)\/api\/mcp\/auth_callback$/, // https://claude.com/docs/connectors/building/authentication
  /^https:\/\/chatgpt\.com\/(connector_platform_oauth_redirect|connector\/oauth\/[\w-]+)$/, // https://developers.openai.com/plugins/build/auth
  /^https:\/\/(callback|chat|console)\.mistral\.ai\/[\w/.-]+$/,
  /^https:\/\/global\.consent\.azure-apim\.net\/redirect\/[\w-]*$/, // Copilot Studio
  /^https:\/\/vscode\.dev\/redirect$/, /^cursor:\/\/anysphere\.cursor-[\w-]+\/[\w/-]+$/,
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
  : /No access given/.test(m) ? 'Il manque la clé API, ou l’identifiant et son mot de passe.'
  : /refuses this API key|does not open this operation/.test(m) ? 'ACD refuse cette clé API. Copiez-la en entier, ou créez-en une autre.'
  : /refuses this login/.test(m) ? 'ACD refuse cet identifiant ou ce mot de passe. Attention, ACD bloque l’utilisateur dix minutes après cinq erreurs.'
  : 'ACD ne répond pas à cette adresse. Vérifiez-la, et que votre ACD s’ouvre bien depuis l’extérieur du cabinet.');

/** What http.js needs to know about this mode. `send` is replaced in the tests. */
export function hostedAccess({ firms }, { send = publicFetch, patience = 25_000 } = {}) {
  const clients = new Map(), files = new Map(), calls = new Map();
  const drop = () => {
    const t = Date.now();
    for (const [k, c] of clients) if (c.used < t - 20 * MINUTE) clients.delete(k);
    for (const [k, f] of files) if (f.until < t) files.delete(k);
    for (const [k, c] of calls) if (c.since < t - MINUTE) calls.delete(k);
  };
  setInterval(drop, MINUTE).unref();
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
      let clock;
      try {
        const acd = createClient(readConfig(settings(grant)), { fetch: send });
        await Promise.race([clientFiles(acd), new Promise((_, no) => { clock = setTimeout(() => no(new AcdError('late')), patience); })]);
      } catch (e) { throw new AcdError(inFrench(e instanceof AcdError ? e.message : '')); } finally { clearTimeout(clock); }
      return grant;
    },
    active: grant => Boolean(grant?.firm) && firms.active(grant.firm),
    /** One client per access, kept while it is used, so that its calls to ACD still leave one at a time. */
    acd(grant, publicUrl) {
      const id = sha(JSON.stringify([grant.firm, grant.url, grant.key, grant.user, grant.password]));
      let c = clients.get(id);
      if (!c) {
        if (clients.size >= 500) clients.delete(clients.keys().next().value);
        const acd = createClient({ ...readConfig(settings(grant)), write: false, folder: '' }, { fetch: send });
        clients.set(id, c = { acd: { ...acd, readOnly: true, keepFile: (name, bytes) => {
          drop();
          const size = Buffer.byteLength(bytes);
          let total = size; for (const f of files.values()) total += f.size;
          if (total > 100 * MB) throw new AcdError('Too many files are waiting to be downloaded. Try again in a few minutes.');
          const key = randomBytes(24).toString('base64url');
          files.set(key, { name: String(name).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 120), bytes, size, until: Date.now() + 15 * MINUTE });
          return { download: `${publicUrl}/files/${key}`, linkWorksFor: '15 minutes' };
        } } });
      }
      c.used = Date.now();
      return c.acd;
    },
    /** False when one access asks far more than a conversation would. */
    slowDown(grant) {
      const k = sha(`${grant.firm} ${grant.url} ${grant.key ?? grant.user}`), c = calls.get(k);
      if (!c || c.since < Date.now() - MINUTE) { calls.set(k, { since: Date.now(), n: 1 }); return false; }
      return ++c.n > 120;
    },
    file: async key => { const f = files.get(key); if (!f || f.until < Date.now()) throw new AcdError('expired'); return f; },
  };
}
