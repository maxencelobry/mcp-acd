// What the reading tools work out from ACD. Nothing is estimated: every figure is a sum of balances or entry lines.
import { AcdError } from './acd.js';
import { TOTAL } from './rules.js';

const Z = 'Z'.repeat(13);
export const round = n => Math.round((Number(n) || 0) * 100) / 100;
export const sum = (list, f) => round(list.reduce((t, x) => t + (Number(f(x)) || 0), 0));

/** ACD's name for each ledger. */
export const LEDGERS = { general: 'generaux', customers: 'clients', suppliers: 'fournisseurs' };

/** An ACD date (ISO, or dd/mm/yyyy depending on the version) as YYYY-MM-DD. */
export function day(v) {
  const s = String(v ?? '');
  const fr = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(s);
  const d = fr ? `${fr[3]}-${fr[2]}-${fr[1]}` : /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : '', t = Date.parse(`${d}T00:00:00Z`);
  // 13/2025 or 30 February is no date: counting months from one would never end. Nor is year 1, an empty field in ACD.
  return t && d >= '1900' && new Date(t).toISOString().startsWith(d) ? d : null;
}

/** Lines by account, by amount… Each group grows in place: copying it for every line froze the server on a large one. */
export function groupBy(list, key) {
  const groups = new Map();
  for (const x of list) { const k = key(x), g = groups.get(k); if (g) g.push(x); else groups.set(k, [x]); }
  return groups;
}
// Made once: each one holds memory that Node does not watch, and a review asked for the date at every entry line.
const PARIS = new Intl.DateTimeFormat('fr-CA', { timeZone: 'Europe/Paris' });
export const today = () => PARIS.format(new Date());
/** Text typed by others: no longer than ACD allows, and without the invisible characters that hide or reverse words. */
export const text = (v, max = 200) => (['string', 'number'].includes(typeof v) ? String(v) : '').slice(0, max).replace(/\p{Cf}/gu, '');
const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

/** A list, or an error: a message, nothing, or half an answer must never read as "no entry". */
const rows = (x, ...amounts) => {
  if (!Array.isArray(x) || (amounts.length && x.some(l => !amounts.some(f => Number.isFinite(l?.[f]))))) throw new AcdError('ACD sent something other than the entries asked for: nothing was read. This is not a zero.');
  return x;
};

export async function fiscalYears(acd, dossier) {
  const list = await acd.call('GET /v1/compta/exercices', { dossier }) ?? [];
  const years = list.map(e => ({ start: day(e.DateDebut), end: day(e.DateFin), current: Boolean(e.Courant) })).filter(e => e.start && e.end).sort((a, b) => a.start.localeCompare(b.start));
  if (!years.length) throw new AcdError('This client file has no fiscal year.');
  return years;
}
const range = years => `Fiscal years of this client file: ${years[0].start} to ${years.at(-1).end}.`;

// With no date asked: the year ACD calls current ("Courant"), not the latest. One entry booked ahead is enough to open
// the next year, which then looks empty.
export const defaultYear = (years, now = today()) => years.find(e => e.current) ?? years.filter(e => e.start <= now).at(-1) ?? years.at(-1);

/** The period asked, cut by fiscal year: ACD refuses any period that spans two of them. */
export function split(years, from, to) {
  if (!from && !to) { const e = defaultYear(years); return [{ from: e.start, to: e.end }]; }
  const e = years.find(x => (from ?? to) >= x.start && (from ?? to) <= x.end);
  const a = from ?? e?.start, b = to ?? e?.end;
  if (!a || !b) throw new AcdError(`No fiscal year holds this date. ${range(years)}`);
  if (a > b) throw new AcdError('The start date is after the end date.');
  const parts = years.filter(x => x.start <= b && x.end >= a).map(x => ({ from: a > x.start ? a : x.start, to: b < x.end ? b : x.end }));
  if (!parts.length) throw new AcdError(`No fiscal year in this period. ${range(years)}`);
  return parts;
}

const filter = ({ from, to }, accounts, opening = true) => ({ ...accounts, DateDebut: `${from}T00:00:00`, DateFin: `${to}T00:00:00`, RecupererANouveau: opening });
// General accounts start at "1": a wider range takes in customers and suppliers, and ACD then answers an error.
const accountRange = (ledger, prefix) => {
  if (!prefix) return ledger === 'general' ? { CptDebut: '1', CptFin: `9${Z.slice(1)}` } : { CptDebut: '0', CptFin: Z };
  if (prefix.length > 13) throw new AcdError('An ACD account number has 13 characters at most.');
  const start = prefix.toUpperCase(); // third-party codes are capitals
  return { CptDebut: start, CptFin: start + Z.slice(start.length) };
};

export async function trialBalance(acd, dossier, { ledger = 'general', prefix, period, opening = true }) {
  const list = rows(await acd.call(`POST /v1/compta/balance/${LEDGERS[ledger]}`, { dossier, body: filter(period, accountRange(ledger, prefix), opening) }), 'Deb', 'Cre');
  return list.filter(x => x.Code).map(l => ({ account: text(l.Code, 40), name: text(l.Lib), debit: round(l.Deb), credit: round(l.Cre), balance: round(l.Deb - l.Cre) }));
}

const entryLine = l => ({
  lineId: l.LigneEcritureId ?? null, account: text(l.Cpt, 40), accountName: text(l.LibCpt), date: day(l.DteEcr), journal: text(l.Jnl, 40), piece: text(l.Piece), label: text(l.LibEcr),
  debit: round(l.DebE ?? l.DebOrg), credit: round(l.CreE ?? l.CreOrg), lettering: text(l.LetN, 40).trim(),
  dueDates: (l.Echeances ?? []).map(e => day(e.Date)).filter(Boolean).sort(),
});

const byMonth = ({ from, to }) => {
  const out = [];
  for (let a = from; a <= to && out.length < 36;) { const end = new Date(Date.UTC(Number(a.slice(0, 4)), Number(a.slice(5, 7)), 0)).toISOString().slice(0, 10), b = end < to ? end : to; out.push({ from: a, to: b }); a = addDays(b, 1); }
  return out;
};

export async function ledgerLines(acd, dossier, { ledger = 'general', prefix, periods, opening = true, dueDates = false, ids = false }) {
  let accounts = accountRange(ledger, prefix);
  if (ledger !== 'general' && !prefix) {
    // The customer and supplier ledgers only take accounts that exist: from the first to the last.
    const codes = (await acd.call(`GET /v1/compta/comptes/${LEDGERS[ledger]}`, { dossier }) ?? []).map(c => c.Code).filter(Boolean).sort();
    if (!codes.length) return [];
    accounts = { CptDebut: codes[0], CptFin: codes.at(-1) };
  }
  const lines = [];
  const read = async (p, withOpening, later) => {
    let list;
    try { list = rows(await acd.call(`POST /v2/compta/grandlivre/${LEDGERS[ledger]}`, { dossier, body: { ...filter(p, accounts, withOpening), RecupererEcheances: dueDates, RecupererEcritureId: ids } }), 'DebE', 'DebOrg', 'CreE', 'CreOrg'); } catch (e) {
      // The shared server bounds each answer: a large client file is then read month by month.
      const months = e.tooLarge ? byMonth(p) : [];
      if (months.length < 2 || months.at(-1).to < p.to) throw e;
      for (const [i, m] of months.entries()) await read(m, withOpening && !i, later);
      return;
    }
    if (list.some(l => l.Cpt && !day(l.DteEcr))) throw new AcdError('Some entry lines came without a date: the total would be wrong.');
    for (const l of list) { const x = entryLine(l); if (later && x.journal === 'AN') continue; if (x.account && x.date && x.date <= p.to && (withOpening || x.date >= p.from)) lines.push(x); }
  };
  // The second year opens with what the first one closed on: counting both would double it.
  for (const [i, p] of periods.entries()) await read(p, opening, i > 0);
  return lines;
}

/** Does this year hold its opening balances? Not until the year before is closed. */
async function openingCarried(acd, dossier, year) {
  const period = { from: year.start, to: year.start };
  const withThem = await trialBalance(acd, dossier, { period });
  let without;
  try { without = await trialBalance(acd, dossier, { period, opening: false }); } catch (e) {
    if (/refuses this period|Aucune valeur donn/.test(e.message)) return true; // refused on a closed year, so it was carried over
    throw e;
  }
  return JSON.stringify(withThem) !== JSON.stringify(without);
}

/** The year holding a date, preceded by those whose balances were not carried over yet. */
export async function chain(acd, dossier, years, to) {
  let i = years.findIndex(e => to >= e.start && to <= e.end);
  if (i < 0) throw new AcdError(`No fiscal year holds ${to}. ${range(years)}`);
  const parts = [{ from: years[i].start, to }];
  while (i > 0 && parts.length < 6 && !(await openingCarried(acd, dossier, years[i]))) { i--; parts.unshift({ from: years[i].start, to: years[i].end }); }
  return parts;
}

export const inClass = (list, ...prefixes) => list.filter(x => prefixes.some(p => x.account.startsWith(p)));
const CASH = ['512', '514', '517', '53'];

/** The last month typed, "YYYY-MM", from what each journal says ("MM/YYYY"); null when ACD does not tell. */
export async function lastMonthBooked(acd, dossier) {
  const journals = await acd.call('GET /v1/compta/journal', { dossier });
  if (!Array.isArray(journals)) return null;
  return journals.map(j => /^(\d{2})\/(\d{4})$/.exec(j?.PeriodeDerniereSaisie ?? '')).filter(Boolean).map(m => `${m[2]}-${m[1]}`).filter(m => m <= today().slice(0, 7)).sort().at(-1) ?? null;
}

export async function keyFigures(acd, dossier, count = 3) {
  const years = await fiscalYears(acd, dossier), now = today(), latest = defaultYear(years, now), out = [];
  for (const y of years.filter(x => x.start <= latest.start).slice(-count).reverse()) {
    const to = y.end < now ? y.end : now;
    const b = await trialBalance(acd, dossier, { period: { from: y.start, to } });
    let cash = inClass(b, ...CASH);
    for (const p of (await chain(acd, dossier, years, to)).slice(0, -1)) cash = cash.concat(inClass(await trialBalance(acd, dossier, { period: p, prefix: '5' }), ...CASH));
    const income = round(-sum(inClass(b, '7'), x => x.balance)), expenses = sum(inClass(b, '6'), x => x.balance);
    out.push({ fiscalYear: `${y.start} to ${y.end}`, asOf: to, revenue: round(-sum(inClass(b, '70'), x => x.balance)), totalIncome: income, totalExpenses: expenses, netResult: round(income - expenses), bankAndCash: sum(cash, x => x.balance) });
  }
  let last = null;
  try { last = await lastMonthBooked(acd, dossier); } catch (e) { if (!(e instanceof AcdError)) throw e; } // the figures do not depend on it
  return { accounts: 'revenue 70, income 7, expenses 6, bank and cash 512 514 517 53', lastMonthBooked: last, asOfMeans: 'Everything booked up to that day. Bookkeeping may have stopped earlier: see lastMonthBooked, and say so.', years: out };
}

/** `known`: the entry lines of the later period, when they were already read. */
export async function comparePeriods(acd, dossier, { prefix = '6', before, after, top = 10, known }) {
  const years = await fiscalYears(acd, dossier);
  // Movements only: opening balances explain no change.
  const read = async p => (await ledgerLines(acd, dossier, { prefix, periods: split(years, p.from, p.to), opening: false })).filter(l => l.journal !== 'AN');
  const lines = { before: await read(before), after: known ? known.filter(l => l.account.startsWith(prefix) && l.journal !== 'AN') : await read(after) };
  // Sales are booked in credit: turned round, so that a fall in sales reads as a fall.
  const way = prefix.startsWith('7') ? -1 : 1, net = l => way * (l.debit - l.credit), accounts = new Map();
  for (const side of ['before', 'after']) for (const l of lines[side]) {
    const a = accounts.get(l.account) ?? { account: l.account, name: l.accountName, before: 0, after: 0 };
    a[side] += net(l);
    accounts.set(l.account, a);
  }
  const changed = [...accounts.values()].map(a => ({ ...a, before: round(a.before), after: round(a.after), change: round(a.after - a.before) })).filter(a => a.change).sort((x, y) => Math.abs(y.change) - Math.abs(x.change));
  const largest = (side, account) => lines[side].filter(l => l.account === account).sort((x, y) => Math.abs(net(y)) - Math.abs(net(x))).slice(0, 3).map(({ date, journal, piece, label, debit, credit }) => ({ date, journal, piece, label, debit, credit }));
  const a = sum(lines.before, net), b = sum(lines.after, net);
  return {
    accountsCompared: prefix, before: split(years, before.from, before.to), after: split(years, after.from, after.to),
    sign: way < 0 ? 'Credit minus debit: income is positive, so a negative change is a fall.' : 'Debit minus credit: an expense is positive, income is negative.',
    total: { before: a, after: b, change: round(b - a), percent: a ? round(((b - a) / Math.abs(a)) * 100) : null },
    accounts: changed.slice(0, top).map((x, i) => (i < 5 ? { ...x, largestEntries: { before: largest('before', x.account), after: largest('after', x.account) } } : x)),
    otherAccounts: Math.max(0, changed.length - top),
  };
}

// An unpaid invoice of a past year comes back on 1 January in the opening journal, its own date kept at the start of the
// label ("15/01/2023 -VE- ..."). Read without it, a three-year-old debt would look a few months old.
const originalDate = l => (l.journal.startsWith('AN') && day(l.label) < l.date ? day(l.label) ?? l.date : l.date);

/** What is still open for each third party: unlettered lines, payments going to the oldest invoices first. */
export function openItems(lines, invoiceSide) {
  // ACD marks a partial lettering with a star in front of the code.
  const code = l => l.lettering.replace(/^\*/, ''), key = l => `${l.account}|${code(l)}`, groups = new Map();
  for (const l of lines) if (code(l)) groups.set(key(l), (groups.get(key(l)) ?? 0) + l.debit - l.credit);
  // A lettered group is settled only if it balances within what was read: a payment booked ahead does not count yet.
  const open = lines.filter(l => !(code(l) && Math.abs(groups.get(key(l))) < 0.005));
  const parties = groupBy(open, l => l.account);
  const amount = l => (invoiceSide === 'credit' ? l.credit - l.debit : l.debit - l.credit);
  return [...parties].map(([account, ls]) => {
    let paid = -ls.filter(l => amount(l) < 0).reduce((t, l) => t + amount(l), 0);
    const invoices = [];
    // Each date is read once: worked out at every comparison, a long ledger would hold up the shared server.
    for (const { l, date } of ls.filter(x => amount(x) > 0).map(l => ({ l, date: originalDate(l) })).sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : 0))) {
      const used = Math.min(paid, amount(l));
      paid -= used;
      const left = round(amount(l) - used);
      if (left > 0) invoices.push({ date, piece: l.piece, label: l.label, amount: round(amount(l)), left, dueDate: l.dueDates[0] ?? null });
    }
    return { account, name: ls[0].accountName, open: sum(invoices, f => f.left), advance: round(paid), invoices };
  });
}

export async function openInvoices(acd, dossier, { ledger, asOf, top = 12, each = 5 }) {
  const years = await fiscalYears(acd, dossier), now = today(), latest = defaultYear(years, now);
  // Until the past year is closed ACD still calls it current: what was paid since would look unpaid.
  const date = asOf ?? (years.some(y => now >= y.start && now <= y.end) || latest.end >= now ? now : latest.end);
  const lines = await ledgerLines(acd, dossier, { ledger, periods: await chain(acd, dossier, years, date), dueDates: true });
  // Some files keep one single account for everybody: an empty third-party ledger is then no proof that nothing is owed.
  const collective = lines.length ? 0 : sum(await trialBalance(acd, dossier, { prefix: ledger === 'suppliers' ? '401' : '411', period: { from: years.find(y => date >= y.start && date <= y.end).start, to: date } }), x => x.balance);
  const parties = openItems(lines, ledger === 'suppliers' ? 'credit' : 'debit');
  // The due date entered in ACD, else thirty days after the invoice (the legal default, art. L441-10 C. com.).
  const due = f => f.dueDate ?? addDays(f.date, 30), late = f => daysBetween(due(f), date);
  const ageing = { notDue: 0, days1to30: 0, days31to60: 0, over60days: 0 };
  for (const p of parties) for (const f of p.invoices) { const d = late(f); ageing[d <= 0 ? 'notDue' : d <= 30 ? 'days1to30' : d <= 60 ? 'days31to60' : 'over60days'] += f.left; }
  for (const k of Object.keys(ageing)) ageing[k] = round(ageing[k]);
  const owing = parties.filter(p => p.open > 0).sort((x, y) => y.open - x.open);
  return {
    asOf: date, ...(collective ? { warning: `The ${ledger} ledger is empty, but the general account ${ledger === 'suppliers' ? '401' : '411'} holds ${collective}: this file does not keep one account per third party. Do not say that nothing is owed; read that account with ledger.` } : {}), totalOpen: sum(owing, p => p.open), totalAdvances: sum(parties, p => p.advance), ageing,
    method: 'Unlettered lines; unlettered payments settle the oldest invoices first.', dueDatesAssumedAt30Days: owing.flatMap(p => p.invoices).filter(f => !f.dueDate).length,
    parties: owing.slice(0, top).map(p => ({ account: p.account, name: p.name, open: p.open, invoices: p.invoices.slice(0, each).map(f => ({ ...f, dueDate: due(f), dueDateAssumed: !f.dueDate, daysLate: Math.max(0, late(f)) })), otherInvoices: Math.max(0, p.invoices.length - each) })),
    otherParties: Math.max(0, owing.length - top),
  };
}

export async function possibleDuplicates(acd, dossier, { from, to, minimum = 50, top = 30 }) {
  const periods = split(await fiscalYears(acd, dossier), from, to);
  const lines = (await ledgerLines(acd, dossier, { ledger: 'suppliers', periods, opening: false })).filter(l => l.journal !== 'AN' && l.credit >= minimum && l.credit > 0);
  const groups = groupBy(lines, l => `${l.account}|${l.credit}`), found = [];
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    g.sort((x, y) => x.date.localeCompare(y.date));
    const pieces = g.map(l => l.piece).filter(Boolean), samePiece = new Set(pieces).size < pieces.length;
    // Rent or a subscription comes back every month for the same amount: only the same piece, or five days apart at most.
    const close = g.some((l, i) => i && daysBetween(g[i - 1].date, l.date) <= 5);
    if (samePiece || close) found.push({ supplier: g[0].accountName, account: g[0].account, amount: g[0].credit, count: g.length, clue: samePiece ? 'same piece number' : 'close dates', entries: g.slice(0, 6).map(({ date, journal, piece, label }) => ({ date, journal, piece, label })) });
  }
  found.sort((x, y) => y.amount - x.amount);
  return { periods, invoicesRead: lines.length, toCheck: found.slice(0, top), others: Math.max(0, found.length - top), warning: 'These are clues, not proven errors: an invoice booked over several lines can show up here. Open the documents before concluding.' };
}

export async function vatReturns(acd, dossier, { from, to }) {
  const periods = split(await fiscalYears(acd, dossier), from, to), returns = [];
  const answer = await acd.call('GET /v1/compta/declarations/tva', { dossier, query: { dateDebut: periods[0].from, dateFin: periods.at(-1).to } });
  const list = [answer ?? []].flat(); if (list.some(d => !d?.Annee || !d?.Mois)) throw new AcdError('ACD sent something other than VAT returns: nothing was read.'); // ACD's own description gives a single return, its server a list
  for (const d of list) returns.push({
    month: `${d.Annee}-${String(d.Mois).padStart(2, '0')}`, regime: d.Regime ?? '', salesExclVat: round(d.HorsTaxe), collected: round(d.TvaCollectee), deductible: round(d.TvaDeductible),
    toPay: round(d.APayer), creditCarried: round(d.AReporter), printed: Boolean(d.Edite), sent: Boolean(d.Teletransmis), booked: Boolean(d.Comptabilise),
  });
  return { periods, returns: returns.sort((a, b) => a.month.localeCompare(b.month)) };
}

export async function clientFiles(acd, search = '', limit = 50) {
  const plain = s => text(s, 800).normalize('NFD').replace(/\p{M}/gu, '').replace(/[’‘]/g, "'").toLowerCase();
  const card = d => ({ code: text(d.Code, 40), name: [text(d.Nom), text(d.Prenom)].filter(Boolean).join(' '), siret: text(d.SIRET, 40), city: text(d.Ville) });
  if (acd.singleFile) return { total: 1, files: [card(await acd.call('GET /v1/sessions/dossier'))], note: 'An ACD API key opens a single client file.' };
  // The card alone is kept: a page of 500 files holds far more than is shown.
  const cards = list => list.filter(d => d.Genre?.Client !== false).map(card);
  let all = [];
  try {
    for (let offset = 0; offset < 20_000; offset += 500) {
      const p = await acd.call('GET /v2/dossiers', { query: { limit: 500, offset } });
      all.push(...cards(p.Resultats));
      if (offset + 500 >= (p[TOTAL] ?? p.Pagination.Total)) break;
    }
  } catch { all = cards(await acd.call('GET /v1/dossiers') ?? []); } // an older i-Suite has no v2
  const words = plain(search).split(/\s+/).filter(Boolean);
  const seen = all.filter(d => { if (!words.length) return true; const card = plain(`${d.code} ${d.name} ${d.siret} ${d.city}`); return words.every(w => card.includes(w)); });
  return { total: seen.length, files: seen.slice(0, limit), ...(seen.length > limit ? { note: `First ${limit} only: narrow the search.` } : {}) };
}
