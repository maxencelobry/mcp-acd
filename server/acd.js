// The ACD API client ("API REST SuiteExpert").
//
// Every firm runs its own server: https://{server}/{CNX}/api. There are two ways in:
// - an API key (i-Suite 25.29 or later), which opens a single client file (dossier);
// - an API user of the firm (login and password), which opens every dossier that user was given.
//
// Calls leave one at a time: the server is often a machine in the firm's office, and an ACD session sits on one dossier
// at a time. Two questions asked together would otherwise read each other's dossier.
import catalog from './catalog.json' with { type: 'json' };

/** Every operation this server may call. One that is not listed here is never sent. */
export const CATALOG = catalog;

/** An error whose message can be shown as it is: it never holds a password, a key or the server's address. */
export class AcdError extends Error {}

// With an API user, ACD answers for the client file opened last, by whoever asked last. Only what belongs to the whole
// firm may be asked without naming one: a colleague's file would come back otherwise.
const WHOLE_FIRM = /^[A-Z]+ \/v\d\/(dossiers|cabinets|collaborateurs|activites|formes_juridiques|genres|titres|prestations|missions|plannings|factures|correspondants|relations)(\/|$)/;

// Claude Desktop leaves "${user_config.x}" untouched when an optional setting is empty.
const setting = v => (v && !/^\$\{.*\}$/.test(v.trim()) ? v.trim() : '');

export function readConfig(env = process.env) {
  const url = setting(env.ACD_URL), key = setting(env.ACD_API_KEY), user = setting(env.ACD_USER), password = setting(env.ACD_PASSWORD);
  if (!url) throw new AcdError('ACD_URL is missing. Example: https://isuite.your-firm.fr/cnx1225');
  if (!key && !(user && password)) throw new AcdError('No access given: set an API key, or the login and password of an API user.');
  let u;
  try { u = new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`); } catch { throw new AcdError('The ACD address is not valid.'); }
  if (u.protocol !== 'https:') throw new AcdError('The ACD address must start with https://, so that accounting data never travels in clear text.');
  const cnx = u.pathname.split('/').find(Boolean);
  if (!cnx || !/^[\w-]{1,40}$/.test(cnx)) throw new AcdError('The ACD address must include the connection reference (CNX). Example: https://isuite.your-firm.fr/cnx1225');
  return { base: `${u.origin}/${cnx}/api`, key, user, password, write: /^(1|true|yes)$/i.test(setting(env.ACD_WRITE)), folder: setting(env.ACD_FOLDER) };
}

function buildPath(operation, params = {}, query = {}) {
  const path = operation.slice(operation.indexOf(' ') + 1).replace(/\{(\w+)\}|[^{}]+/g, (part, name) => {
    if (!name) return encodeURI(part);
    const v = String(params[name] ?? '');
    // "." and ".." survive encoding and would climb to another operation.
    if (!v || /^\.+$/.test(v)) throw new AcdError(`Missing or invalid path parameter: ${name}`);
    return encodeURIComponent(v);
  });
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) for (const x of [v].flat()) if (x !== undefined && x !== null) q.append(k, String(x));
  return path + (q.size ? `?${q}` : '');
}

const acdMessage = data => {
  const parts = [data?.listeErreurs, data?.Erreurs].flat().filter(Boolean).map(e => e.Description ?? e.Erreur);
  return [...parts, data?.description, data?.Description, data?.Message, typeof data === 'string' ? data : ''].filter(x => typeof x === 'string' && x).join(' / ').slice(0, 500);
};

export function createClient(config, { fetch: send = fetch, sleep = ms => new Promise(r => setTimeout(r, ms)) } = {}) {
  let uuid = null, current = null, refused = null;

  // One at a time. A question whose asker has left gives its place up at once, instead of waiting behind a slow server.
  const line = [];
  let busy = false;
  const next = async () => {
    if (busy || !line.length) return;
    busy = true;
    const turn = line.shift();
    turn.leave();
    try { turn.yes(await turn.job()); } catch (e) { turn.no(e); }
    busy = false;
    next();
  };
  const stopped = () => new AcdError('This took too long and was stopped. Ask for less at once: one client file, or a shorter period.');
  const oneByOne = (job, signal) => new Promise((yes, no) => {
    if (signal?.aborted) return no(stopped());
    const quit = () => { line.splice(line.indexOf(turn), 1); no(stopped()); }, turn = { job, yes, no, leave: () => signal?.removeEventListener('abort', quit) };
    signal?.addEventListener('abort', quit);
    line.push(turn);
    next();
  });

  // `task` comes from the shared server only (hosted.js): who is waiting for the answer, and how much they may read.
  // `whole` is for a request that must not be cut halfway: ACD could apply it after the next one.
  async function http(method, path, { body, form, headers, retry, raw, task, whole }) {
    for (let attempt = 0; ; attempt++) {
      let r, bytes;
      if (task?.signal.aborted) throw stopped();
      try {
        r = await send(config.base + path, {
          method,
          headers: { accept: 'application/json', ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
          body: form ?? (body === undefined ? undefined : JSON.stringify(body)),
          redirect: 'error', // the key never follows a redirect to another address
          signal: AbortSignal.any([AbortSignal.timeout(form ? 120_000 : 30_000), ...(task && !whole ? [task.signal] : [])]),
          max: (raw ? 25 : 12) * 1024 * 1024, // read by publicFetch only
        });
        bytes = Buffer.from(await r.arrayBuffer());
      } catch {
        if (task?.signal.aborted) throw stopped();
        if (retry && attempt < 2) { await sleep(1000 * (attempt + 1)); continue; }
        // A write that got no answer may still have gone through: sending it again could book it twice.
        throw new AcdError(retry ? 'The ACD server does not answer. Check the address, or try again in a moment.' : 'ACD did not answer, so it is unknown whether this was written. Read the data back before trying again.');
      }
      task?.take(bytes.length);
      const text = /json|text/.test(r.headers.get('content-type') ?? '') ? bytes.toString('utf8') : '';
      let data = null;
      try { data = text ? JSON.parse(text) : null; } catch { data = text.slice(0, 500); }
      // A firm's overloaded server answers 400 for no reason, then accepts the same request: ask again. Not so for the
      // 400s that mean something (period refused, dossier not shared), which would come back unchanged.
      const passing = [429, 502, 503, 504].includes(r.status) || (r.status === 400 && !/date|initialis|incorrect|authentif/i.test(text));
      if (retry && passing && attempt < 2) { await sleep(1000 * (attempt + 1)); continue; }
      return { status: r.status, data, text, bytes, headers: r.headers };
    }
  }

  async function logIn() {
    // Five wrong passwords lock the ACD user for ten minutes: a refused login is never tried again by itself.
    if (refused) throw refused;
    const r = await http('POST', '/v1/authentification', { body: { Identifiant: config.user, MotDePasse: config.password }, retry: false }).catch(() => { throw new AcdError('The ACD server does not answer. Check the address, or try again in a moment.'); });
    if (r.status === 404) throw new AcdError('No ACD API at this address. Check the server and the connection reference (CNX).');
    if (r.status >= 500) throw new AcdError('The ACD server is not working properly. Try again in a moment.');
    if (r.status !== 200 || !r.data?.UUID) throw (refused = new AcdError('ACD refuses this login or password. Fix them in the settings, then restart.'));
    uuid = r.data.UUID;
    current = null;
  }

  const mustName = (operation, dossier) => { if (!config.key && !dossier && !WHOLE_FIRM.test(operation)) throw new AcdError('Which client file? Give its code in "dossier", or look it up with list_client_files.'); };

  /** One operation of the catalogue. `raw` gives the bytes back, for a file. */
  const call = (operation, { dossier, params, query, body, form, raw, task } = {}) => {
    const known = Object.hasOwn(CATALOG, operation) && CATALOG[operation];
    if (!known) throw new AcdError(`Not an operation this server may call: ${operation}`);
    if (known.write && !config.write) throw new AcdError('Writing is switched off. Turn on "Allow writing" in the settings (ACD_WRITE=true), then restart.');
    mustName(operation, dossier);
    const path = buildPath(operation, params, query), method = operation.split(' ')[0];
    return oneByOne(async () => {
      for (let attempt = 0; ; attempt++) {
        if (!config.key) {
          if (!uuid) await logIn();
          if (dossier && dossier !== current) {
            current = null; // unknown until ACD answers
            const s = await http('POST', '/v1/sessions/dossier', { body: dossier, headers: { UUID: uuid }, retry: true, task, whole: true });
            if (s.status === 401 && attempt === 0) { uuid = null; continue; } // the session expired
            if (s.status !== 200) throw new AcdError(`Client file "${dossier}" was not found, or this access cannot see it.`);
            current = dossier;
          }
        }
        const r = await http(method, path, { body, form, headers: config.key ? { 'X-API-KEY': config.key } : { UUID: uuid }, retry: !known.write, raw, task });
        if (raw && r.status === 200) return { bytes: r.bytes, headers: r.headers };
        if (r.status === 200 || r.status === 201) {
          // ACD can answer 200 and still have refused the entry: codeRetour and the error list say so.
          if (known.write && [r.data?.listeErreurs, r.data?.Erreurs].flat().filter(Boolean).length) throw new AcdError(`ACD refused: ${acdMessage(r.data)}`);
          if (r.data === null && r.bytes.length && !known.write) throw new AcdError('This operation answers with a file: use download_file.');
          return r.data;
        }
        if (r.status === 204) return known.write ? null : [];
        if (r.status === 401 && /clefs? API/i.test(r.text)) throw new AcdError('ACD does not open this operation to a client API key. It needs an API user of the firm.');
        if (r.status === 401 && !config.key && attempt === 0) { uuid = null; continue; }
        if (r.status === 401 || r.status === 403) throw new AcdError(config.key ? 'ACD refuses this API key: revoked, expired or mistyped.' : 'ACD refuses this operation: check the rights of the API user.');
        if (/initialis/i.test(r.text)) throw new AcdError('This client file is not shared on i-Suite Expert: turn sharing on in Comptabilité Expert (i-Suite Expert menu, Gestion du partage).');
        if (!known.write && r.status === 400 && /date/i.test(r.text)) throw new AcdError('ACD refuses this period for this client file.');
        throw new AcdError(`ACD refused ${operation} (HTTP ${r.status}). ${/<html/i.test(r.text) ? '' : acdMessage(r.data)}`.trim());
      }
    }, task?.signal);
  };

  return { call, mustName, singleFile: Boolean(config.key), canWrite: config.write, folder: config.folder };
}
