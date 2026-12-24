// Writing to ACD, always in two steps: a first call checks everything and returns a preview with a code, a second call
// with that code writes exactly what was previewed. The API cannot delete an entry, so a mistake is only undone by hand
// in Comptabilité Expert, or by a reversing entry.
import { createHash, randomBytes } from 'node:crypto';
import { AcdError, CATALOG } from './acd.js';
import { day, fiscalYears, LEDGERS, ledgerLines, round } from './accounting.js';
import { logWrite } from './files.js';
import { sameCode } from './rules.js';

const pending = new Map();
const digest = x => createHash('sha256').update(JSON.stringify(x)).digest('hex');

/** `payload` is what will be sent; `write` sends it. A code serves once, for the payload it was given for. */
export async function twoSteps(acd, { action, dossier, payload, preview, confirmation, write }) {
  if (!acd.canWrite) throw new AcdError('Writing is switched off. Turn on "Allow writing" in the settings (ACD_WRITE=true), then restart.');
  const mark = digest([action, dossier ?? null, payload]);
  if (!confirmation) {
    if (pending.size > 200) pending.clear();
    const code = randomBytes(4).toString('hex');
    pending.set(code, mark);
    return { status: 'PREVIEW, nothing written yet', ...preview, confirmation: code, next: 'Show this to the user. Once they agree, call again with the same values and this confirmation code.' };
  }
  if (pending.get(confirmation) !== mark) throw new AcdError('This code does not match these values, or was already used. Ask for a new preview.');
  pending.delete(confirmation);
  // Noted before it leaves, then again with its outcome: a write cut halfway must leave a trace too.
  await logWrite(acd.folder, { action, dossier, status: 'started', mark: mark.slice(0, 12), payload });
  let result;
  try { result = await write(); } catch (e) { await logWrite(acd.folder, { action, dossier, status: 'failed', error: e.message, mark: mark.slice(0, 12) }); throw e; }
  const logged = await logWrite(acd.folder, { action, dossier, status: 'written', mark: mark.slice(0, 12) });
  return { status: 'WRITTEN', ...result, ...(logged ? { log: 'mcp-acd-writes.jsonl' } : {}) };
}

const PAYMENT = { none: 'R', card: 'B', cheque: 'C', cash: 'E', lcr: 'L', payment_order: 'O', direct_debit: 'P', transfer: 'V' };

async function accountsOf(acd, dossier) {
  const all = new Map();
  for (const [ledger, name] of Object.entries(LEDGERS)) for (const c of await acd.call(`GET /v1/compta/comptes/${name}`, { dossier }) ?? []) if (c.Code) all.set(c.Code, { ledger, name: c.Lib ?? '', closed: Boolean(c.CptInactif || c.CptInterdit) });
  return all;
}

export async function createEntries(acd, { dossier, entries, confirmation }) {
  const years = await fiscalYears(acd, dossier), current = years.find(y => y.current);
  const journals = new Map((await acd.call('GET /v1/compta/journal', { dossier }) ?? []).map(j => [j.Code, j]));
  const accounts = await accountsOf(acd, dossier);
  const problems = [], warnings = [], preview = [], bodies = [];
  for (const [i, e] of entries.entries()) {
    const where = `Entry ${i + 1}`, [y, m, d] = e.date.split('-').map(Number), journal = journals.get(e.journal), blocked = day(journal?.DateBloquage);
    const year = years.find(x => e.date >= x.start && e.date <= x.end);
    if (!Number.isFinite(Date.parse(e.date)) || new Date(Date.UTC(y, m - 1, d)).getUTCDate() !== d) problems.push(`${where}: ${e.date} is not a date.`);
    else if (!year) problems.push(`${where}: no fiscal year holds ${e.date}.`);
    else if (current && e.date < current.start) problems.push(`${where}: ${e.date} is before the current fiscal year, which starts on ${current.start}.`);
    if (!journal) problems.push(`${where}: journal ${e.journal} does not exist. Journals: ${[...journals.keys()].join(', ')}.`);
    else if (blocked && e.date <= blocked) problems.push(`${where}: journal ${e.journal} is blocked up to ${blocked}.`);
    let debit = 0, credit = 0;
    const lines = e.lines.map((l, n) => {
      const at = `${where}, line ${n + 1}`, a = accounts.get(l.account), dr = round(l.debit), cr = round(l.credit);
      if (!a) problems.push(`${at}: account ${l.account} does not exist. Create it first with create_account.`);
      else if (a.closed) problems.push(`${at}: account ${l.account} is closed to entries.`);
      if ((dr > 0) === (cr > 0) || dr < 0 || cr < 0) problems.push(`${at}: give a debit or a credit, above zero, not both.`);
      if (l.due?.length && round(l.due.reduce((t, x) => t + x.amount, 0)) !== round(dr + cr)) problems.push(`${at}: the due amounts do not add up to the line.`);
      debit += dr; credit += cr;
      return { ...l, debit: dr, credit: cr, name: a?.name ?? '?', ledger: a?.ledger };
    });
    if (round(debit) !== round(credit)) problems.push(`${where}: debit ${round(debit)} and credit ${round(credit)} do not balance.`);
    // The same line already there on that day is the usual sign of an entry sent twice.
    const first = lines.find(l => l.ledger && l.ledger !== 'general') ?? lines.find(l => l.ledger);
    if (first && year) {
      const there = await ledgerLines(acd, dossier, { ledger: first.ledger, prefix: first.account, periods: [{ from: year.start, to: year.end }], opening: false });
      const twin = there.find(x => x.account === first.account && ((e.piece && x.piece === e.piece && x.journal === e.journal) || (x.date === e.date && x.debit === first.debit && x.credit === first.credit)));
      if (twin) warnings.push(`${where}: a similar line is already booked on ${twin.account}: ${twin.date}, journal ${twin.journal}, piece ${twin.piece || 'none'}, debit ${twin.debit}, credit ${twin.credit}.`);
    }
    preview.push({ journal: `${e.journal} ${journal?.Libelle ?? ''}`.trim(), date: e.date, piece: e.piece ?? '', label: e.label, ...(e.note ? { note: e.note } : {}), ...(e.invoice ? { invoice: e.invoice } : {}), lines: lines.map(l => ({ account: l.account, name: l.name, debit: l.debit, credit: l.credit, ...(l.label ? { label: l.label } : {}), ...(l.vatCode ? { vatCode: l.vatCode } : {}), ...(l.due ? { due: l.due } : {}) })), total: round(debit) });
    bodies.push({
      check: first && { ledger: first.ledger, account: first.account }, year,
      body: { Journal: e.journal, Mois: m, Annee: y, ...(e.note ? { Note: e.note } : {}), LignesEcriture: lines.map(l => ({
        Jour: d, NumeroPiece: e.piece ?? '', ...(e.invoice ? { NumeroFacture: e.invoice } : {}), Compte: l.account, Libelle: l.label ?? e.label, Debit: l.debit, Credit: l.credit, ...(l.vatCode ? { CodeTVA: l.vatCode } : {}),
        ...(l.due ? { Echeances: l.due.map(x => ({ Date: `${x.date}T00:00:00`, Montant: x.amount, Reglement: PAYMENT[x.payment ?? 'none'] })) } : {}),
      })) },
    });
  }
  if (problems.length) throw new AcdError(`Nothing written. To fix:\n- ${problems.join('\n- ')}`);
  return twoSteps(acd, {
    action: 'create_entries', dossier, payload: bodies.map(b => b.body), confirmation, preview: { entries: preview, warnings, reminder: 'ACD’s API cannot delete an entry.' },
    write: async () => {
      const done = [];
      for (const [i, b] of bodies.entries()) {
        try { await acd.call('POST /v1/compta/ecriture', { dossier, body: b.body }); } catch (e) {
          // Stop at the first refusal and say exactly what went in: the rest must not be sent again as a whole.
          throw new AcdError(`${i} of ${bodies.length} entries written${i ? ` (the first ${i})` : ''}. Entry ${i + 1} failed: ${e.message}`);
        }
        done.push({ entry: i + 1, date: preview[i].date, piece: preview[i].piece });
      }
      // Read back what ACD now holds, rather than trusting its answer.
      for (const [i, b] of bodies.entries()) if (preview[i].piece) {
        try {
          const lines = await ledgerLines(acd, dossier, { ...b.check, prefix: b.check.account, periods: [{ from: b.year.start, to: b.year.end }], opening: false, ids: true });
          const mine = lines.filter(l => l.account === b.check.account && l.piece === preview[i].piece && l.date === preview[i].date);
          Object.assign(done[i], { foundInLedger: mine.length > 0, account: b.check.account, lineIds: mine.map(l => l.lineId).filter(Boolean) });
        } catch { done[i].foundInLedger = 'could not be read back'; }
      }
      return { entries: done };
    },
  });
}

export async function letterLines(acd, { dossier, ledger, account, lineIds, confirmation }) {
  const ids = [...new Set(lineIds)], years = await fiscalYears(acd, dossier);
  const lines = (await ledgerLines(acd, dossier, { ledger, prefix: account, periods: years.slice(-3).map(y => ({ from: y.start, to: y.end })), ids: true })).filter(l => l.account === account && ids.includes(l.lineId));
  if (lines.length !== ids.length) throw new AcdError(`Only ${lines.length} of these ${ids.length} lines were found on account ${account}. Read them again with ledger and include_ids.`);
  if (lines.some(l => l.lettering)) throw new AcdError('One of these lines is already lettered.');
  const gap = round(lines.reduce((t, l) => t + l.debit - l.credit, 0));
  if (gap) throw new AcdError(`These lines do not balance (difference ${gap}). ACD refuses a partial lettering.`);
  return twoSteps(acd, {
    action: 'letter_lines', dossier, payload: { account, ids }, confirmation, preview: { account, lines: lines.map(({ lineId, date, journal, piece, label, debit, credit }) => ({ lineId, date, journal, piece, label, debit, credit })) },
    write: async () => { await acd.call('POST /v1/compta/ecriture/lettrage', { dossier, body: { CodesLignesEcriture: ids } }); return { account, lettered: ids.length }; },
  });
}

export async function createAccount(acd, { dossier, ledger, code, name, controlAccount, counterpart, company, confirmation }) {
  if ((await accountsOf(acd, dossier)).has(code)) throw new AcdError(`Account ${code} already exists.`);
  const body = { Code: code, Lib: name, Let: ledger === 'general' ? 'N' : 'O', ...(controlAccount ? { CptCptCol: controlAccount } : {}) };
  if (ledger !== 'general') {
    if (counterpart) body.CptHTAssocie = counterpart;
    if (company) body.TiersAssocie = { RaisonSociale: company.name, Telephone: company.phone, Email: company.email, Siren: company.siren, Nic: company.nic, NumeroIntracom: company.vatNumber };
  }
  const operation = { general: 'POST /v1/compta/comptes/generaux', customers: 'POST /v1/compta/comptes/client', suppliers: 'POST /v1/compta/comptes/fournisseur' }[ledger];
  return twoSteps(acd, { action: 'create_account', dossier, payload: { operation, body }, confirmation, preview: { ledger, account: body }, write: async () => { await acd.call(operation, { dossier, body }); return { account: code }; } });
}

export async function writeOperation(acd, { operation, dossier, params, query, body, confirmation, form, file }) {
  // The dossier named to the user must be the one written to.
  const own = v => Object.entries(v && typeof v === 'object' ? v : {}).filter(([k]) => /^codedossier$/i.test(k)).flatMap(([, x]) => x);
  const inPath = / \/v\d\/dossiers\/\{code\}/.test(operation) ? params?.code : undefined;
  const other = [inPath, ...own(query), ...own(body)].find(x => x && dossier && sameCode(x) !== sameCode(dossier));
  if (other) throw new AcdError(`The request names client file ${other}, but ${dossier} was asked for.`);
  return twoSteps(acd, {
    action: operation, dossier: dossier ?? inPath, payload: { params, query, body, file }, confirmation, preview: { operation, meaning: CATALOG[operation].label, dossier: dossier ?? inPath, params, query, body, ...(file ? { file: file.name } : {}), ...(/^DELETE/.test(operation) ? { warning: 'This deletes data in ACD.' } : {}) },
    write: async () => ({ answer: await acd.call(operation, { dossier, params, query, ...(form ? { form: form() } : { body }) }) }),
  });
}
