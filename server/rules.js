// What a firm keeps away from the assistant, whatever ACD itself would let through: client files whose owner refused, the
// payroll files, the documents. It is checked on every call to ACD, below the tools, so that no tool can forget it.
import { AcdError, CATALOG } from './acd.js';

/** One client file code, however it was typed: ACD takes "d12 " for "D12". */
export const sameCode = code => String(code ?? '').normalize('NFKC').replace(/[\s\p{C}]/gu, '').toUpperCase();

const PAYROLL = / \/v\d\/Paie\//i, DOCUMENTS = / \/v\d\/(ged|panieres)\//i;
// Once a client file is closed, only what names its client file, or concerns none, stays open. The rest goes by a number
// (a contact, an engagement, a document, a payslip file) that could belong to the closed one, and ACD would not say so.
// An API key opens one file only: once that one is known to be open, nothing else can come through.
const LISTS = / \/v\d\/dossiers(\/filtrer)?$/;
const SAFE = / \/v\d\/(compta\/|dossiers(\/|$)|exercices(\/|$)|utilisateurs$|sessions\/dossier$|cabinets$|collaborateurs$|activites$|formes_juridiques$|genres$|titres$|prestations$|relations\/types$|plannings\/feries\/)/;
const closed = what => Object.assign(new AcdError(`The firm has closed ${what} to assistants. Do not look for it another way: say so, and that it can be read in ACD.`), { closed: true });

// What is buried too deep to be read is refused, never let through.
const strings = (v, depth = 0) => {
  if (typeof v === 'string' || typeof v === 'number') return [v];
  if (!v || typeof v !== 'object') return [];
  if (depth > 8) throw new AcdError('This request is nested too deep.');
  return Object.values(v).flatMap(x => strings(x, depth + 1));
};
/** The values of every field whose name says it holds a client file, at any depth. */
const filesNamed = (v, depth = 0) => {
  if (!v || typeof v !== 'object') return [];
  if (depth > 8) throw new AcdError('This request is nested too deep.');
  return Object.entries(v).flatMap(([k, x]) => (/dossier/i.test(k) ? strings(x) : filesNamed(x, depth + 1)));
};
/** How many files a page is taken from: for this program only. Said to the assistant, it would betray the closed ones. */
export const TOTAL = Symbol('total');

/** The rules of a firm, from its settings. */
export const readRules = ({ blocked = [], payroll = true, documents = true } = {}) => ({ blocked: new Set(blocked.map(sameCode).filter(Boolean)), payroll, documents });

/** The same client, within the rules. `rulesOf` is asked each time: a file closed now is closed for the next question. */
export function withRules(acd, rulesOf) {
  const refusal = operation => {
    const r = rulesOf();
    if (!r.payroll && PAYROLL.test(operation)) return closed('the payroll files');
    if (!r.documents && DOCUMENTS.test(operation)) return closed('the documents');
    return r.blocked.size && !acd.singleFile && !SAFE.test(operation) ? closed('this part of ACD, because some client files are closed') : null;
  };
  let own; // the only client file a key opens
  const call = async (operation, options = {}) => {
    const no = refusal(operation), { blocked } = rulesOf();
    if (no) throw no;
    if (!blocked.size) return acd.call(operation, options);
    const isClosed = code => blocked.has(sameCode(code));
    if (acd.singleFile) {
      own ??= sameCode((await acd.call('GET /v1/sessions/dossier', { task: options.task }))?.Code);
      if (!own || blocked.has(own)) throw closed('this client file');
    }
    // In the accounting itself, a journal or an account may well bear the same letters: only what names a file counts.
    const books = / \/v\d\/compta\//.test(operation), byName = filesNamed([options.query, options.body]);
    const named = [options.dossier, ...(books ? byName : strings([options.params, options.query, options.body]))];
    if (!LISTS.test(operation) && named.some(isClosed)) throw closed('this client file');
    // ACD may take another spelling for the same file, and what hangs from a file does not say whose it is: the file
    // itself is read first, and has to give its code.
    const inPath = operation !== 'GET /v1/dossiers/{code}' && / \/v\d\/dossiers\//.test(operation) ? ['code', 'codeDossier'].filter(name => operation.includes(`{${name}}`)).map(name => options.params?.[name]) : [];
    if (!acd.singleFile && !LISTS.test(operation)) for (const code of new Set([...inPath, ...byName.filter(x => x !== '')])) {
      const file = await acd.call('GET /v1/dossiers/{code}', { params: { code }, task: options.task });
      if (!file?.Code || isClosed(file.Code)) throw closed('this client file');
    }
    const answer = await acd.call(operation, { ...options, mayOpen: code => !isClosed(code) });
    if (!/ \/v\d\/dossiers/.test(operation)) return answer;
    const about = x => [x?.Code, ...filesNamed(x)].some(c => c && isClosed(c)), keep = list => list.filter(x => !about(x));
    if (Array.isArray(answer)) return keep(answer);
    if (Array.isArray(answer?.Resultats)) {
      const { Pagination, ...rest } = answer, seen = (Number(options.query?.offset) || 0) + answer.Resultats.length;
      return { ...rest, Resultats: keep(answer.Resultats), more: seen < Pagination?.Total, [TOTAL]: Pagination?.Total };
    }
    if (about(answer) || (operation === 'GET /v1/dossiers/{code}' && !answer?.Code)) throw closed('this client file');
    return answer;
  };
  return { ...acd, call, allows: operation => Object.hasOwn(CATALOG, operation) && !refusal(operation) };
}

/** The same rules for the installed version, from its settings. */
export const rulesFromSettings = (env = process.env) => {
  const words = v => (v && !/^\$\{.*\}$/.test(v.trim()) ? v.split(/[,;]/).map(x => x.trim()).filter(Boolean) : []), shut = words(env.ACD_CLOSED).map(x => x.toLowerCase());
  const wrong = shut.find(x => !['payroll', 'documents'].includes(x));
  if (wrong) throw new AcdError(`ACD_CLOSED takes "payroll" and "documents", not "${wrong}".`);
  return readRules({ blocked: words(env.ACD_BLOCKED), payroll: !shut.includes('payroll'), ...(shut.includes('documents') ? { documents: false } : {}) });
};
