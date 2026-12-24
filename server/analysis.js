// The heavy analysis, done here rather than by the model: a small model then gets the same figures as a large one, and
// only has to explain them. Accounts follow the French chart of accounts (plan comptable général).
import { clientFiles, comparePeriods, day, defaultYear, fiscalYears, chain, groupBy, inClass, lastMonthBooked, ledgerLines, openInvoices, possibleDuplicates, round, sum, today, trialBalance, vatReturns } from './accounting.js';
import { AcdError } from './acd.js';

// What accounting.js reads of an entry line and of a balance. ACD sends twice as much, and an analysis keeps every
// answer until it ends.
const lighten = (operation, data) => {
  if (!Array.isArray(data)) return data;
  if (/ \/v2\/compta\/grandlivre\//.test(operation)) return data.filter(l => l?.Cpt).map(l => ({ LigneEcritureId: l.LigneEcritureId, Cpt: l.Cpt, LibCpt: l.LibCpt, DteEcr: l.DteEcr, Jnl: l.Jnl, Piece: l.Piece, LibEcr: l.LibEcr, DebE: l.DebE ?? l.DebOrg, CreE: l.CreE ?? l.CreOrg, LetN: l.LetN, Echeances: l.Echeances?.slice(0, 60).map(e => ({ Date: e?.Date })) }));
  if (/ \/v1\/compta\/balance\//.test(operation)) return data.filter(a => a?.Code).map(a => ({ Code: a.Code, Lib: a.Lib, Deb: a.Deb, Cre: a.Cre }));
  return data;
};

/** The same client, answering a reading it already made from memory: one analysis asks for the same ledgers many times. */
export function remember(acd) {
  const seen = new Map();
  return { ...acd, call: (operation, options = {}) => {
    const key = JSON.stringify([operation, options]);
    if (!seen.has(key)) seen.set(key, acd.call(operation, options).then(data => lighten(operation, data)));
    return seen.get(key);
  } };
}

const monthEnd = m => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).toISOString().slice(0, 10);
const monthsOf = (from, to) => { const out = []; for (let m = from.slice(0, 7); m <= to.slice(0, 7) && out.length < 36;) { out.push(m); const [y, n] = m.split('-').map(Number); m = n === 12 ? `${y + 1}-01` : `${y}-${String(n + 1).padStart(2, '0')}`; } return out; };
const yearBefore = d => { const y = Number(d.slice(0, 4)) - 1, m = d.slice(0, 7); return d === monthEnd(m) ? monthEnd(`${y}${m.slice(4)}`) : `${y}${d.slice(4)}`; };
// A return is filed by the 24th of the next month at the latest: before that, it is not late.
const dueFor = m => { const [y, n] = m.split('-').map(Number); return new Date(Date.UTC(y, n, 24)).toISOString().slice(0, 10); };
const isOpening = l => l.journal === 'AN';

/** The year studied, and how far its bookkeeping really goes. */
async function frame(acd, dossier, date) {
  const years = await fiscalYears(acd, dossier), now = today();
  const year = date ? years.find(y => date >= y.start && date <= y.end) : defaultYear(years, now);
  if (!year) throw new AcdError('No fiscal year holds this date.');
  const end = [year.end, date ?? year.end, now].sort()[0];
  if (end < year.start) throw new AcdError('This fiscal year has not started yet.');
  const lines = (await ledgerLines(acd, dossier, { periods: [{ from: year.start, to: year.end }], opening: false })).filter(l => !isOpening(l));
  // Books often run weeks behind: stopping at the last month holding sales or purchases keeps an empty month from
  // reading as a collapse.
  const active = lines.filter(l => l.date <= end && /^(60|61|62|70)/.test(l.account)).map(l => l.date.slice(0, 7)).sort().at(-1);
  const to = active && monthEnd(active) < end ? monthEnd(active) : end;
  return { years, year, to, end, active, lines: lines.filter(l => l.date <= to), allLines: lines };
}

/** Balances on a date, with the years whose opening balances were not carried over yet added in. */
async function position(acd, dossier, years, to, ledger = 'general') {
  const total = new Map();
  for (const p of await chain(acd, dossier, years, to)) for (const a of await trialBalance(acd, dossier, { ledger, period: p })) {
    const t = total.get(a.account) ?? { account: a.account, name: a.name, balance: 0 };
    t.balance = round(t.balance + a.balance);
    total.set(a.account, t);
  }
  return [...total.values()];
}

/** The French intermediate results (soldes intermédiaires de gestion). */
function statement(balances) {
  const income = (...p) => round(-sum(inClass(balances, ...p), x => x.balance)), cost = (...p) => sum(inClass(balances, ...p), x => x.balance);
  const revenue = income('70'), goods = income('707', '7097'), goodsCost = cost('607', '6037', '6097');
  const production = round(revenue - goods + income('71', '72')), outside = round(cost('60', '61', '62') - goodsCost);
  const valueAdded = round(goods - goodsCost + production - outside), payroll = cost('64');
  const ebitda = round(valueAdded + income('74') - cost('63') - payroll);
  const disposals = round(income('757', '775') - cost('657', '675'));
  const operating = round(ebitda + income('75', '781', '791') - income('757') - cost('65', '681') + cost('657'));
  const financial = round(income('76', '786', '796') - cost('66', '686'));
  const exceptional = round(income('77', '787', '797') - income('775') - cost('67', '687') + cost('675'));
  const net = round(income('7') - cost('6'));
  return { revenue, goodsMargin: round(goods - goodsCost), outsidePurchases: outside, valueAdded, payroll, ebitda, operatingResult: operating, financialResult: financial, exceptionalResult: exceptional, assetDisposals: disposals, incomeTaxAndProfitSharing: cost('69'), netResult: net };
}

const change = (now, before) => ({ now, before, change: round(now - before), percent: before ? round(((now - before) / Math.abs(before)) * 100) : null });

export async function analyse(source, dossier, { date } = {}) {
  const acd = remember(source), { years, year, to, end, active, lines } = await frame(acd, dossier, date);
  const balances = await trialBalance(acd, dossier, { period: { from: year.start, to } }), current = statement(balances);
  const pastTo = yearBefore(to), past = years.find(y => pastTo >= y.start && pastTo <= y.end);
  const before = past ? statement(await trialBalance(acd, dossier, { period: { from: past.start, to: pastTo } })) : null;
  const comparable = past && monthsOf(past.start, pastTo).length === monthsOf(year.start, to).length;

  const general = await position(acd, dossier, years, to), customers = await position(acd, dossier, years, to, 'customers'), suppliers = await position(acd, dossier, years, to, 'suppliers');
  const cash = sum(inClass(general, '512', '514', '517', '53'), x => x.balance), days = Math.round((Date.parse(to) - Date.parse(year.start)) / 86_400_000) + 1;
  const receivables = sum(customers.filter(c => c.balance > 0), c => c.balance), payables = round(-sum(suppliers.filter(c => c.balance < 0), c => c.balance));
  const monthlyCosts = (sum(inClass(balances, '6'), x => x.balance) - sum(inClass(balances, '68', '675', '657', '69', '603'), x => x.balance)) / (days / 30.4);

  const months = monthsOf(year.start, to).map(month => {
    const of = lines.filter(l => l.date.startsWith(month)), revenue = round(-sum(of.filter(l => l.account.startsWith('70')), l => l.debit - l.credit)), result = round(-sum(of.filter(l => /^[67]/.test(l.account)), l => l.debit - l.credit));
    return { month, revenue, result };
  });

  // Invoices and credit notes, not payments nor cheques sent back: the journals that hold sales and never touch the bank.
  const bank = new Set(lines.filter(l => /^5[13]/.test(l.account)).map(l => l.journal)), sales = new Set(lines.filter(l => l.account.startsWith('70') && !bank.has(l.journal)).map(l => l.journal));
  const billed = l => (sales.size ? (sales.has(l.journal) ? l.debit - l.credit : 0) : l.debit);
  const turnover = async p => {
    const by = new Map();
    for (const l of await ledgerLines(acd, dossier, { ledger: 'customers', periods: [p], opening: false })) if (!isOpening(l) && billed(l)) by.set(l.account, { name: l.accountName, total: (by.get(l.account)?.total ?? 0) + billed(l) });
    const all = [...by.values()].filter(c => round(c.total) > 0).sort((a, b) => b.total - a.total), total = all.reduce((t, c) => t + c.total, 0);
    return { invoicedToNamedCustomers: round(total), top: all.slice(0, 5).map(c => ({ name: c.name, billed: round(c.total), share: round((c.total / total) * 100) })) };
  };
  const moves = comparable ? await comparePeriods(acd, dossier, { prefix: '6', before: { from: past.start, to: pastTo }, after: { from: year.start, to }, top: 5, known: lines }) : null;

  const silent = current.revenue > 0 ? months.filter(m => !m.revenue).map(m => m.month) : [];
  const notes = [!active ? 'No sale nor purchase is booked in this period: this is an empty file or late bookkeeping, not a company without activity.' : to < end ? `Books are kept up to ${to}; the year ends on ${year.end}.` : to < year.end && `Studied up to ${to}; the year ends on ${year.end}.`, silent.length && `No revenue is booked in ${silent.join(', ')}: missing entries or a real stop? Say so before comparing with last year.`].filter(Boolean);
  return {
    period: { from: year.start, to }, ...(notes.length ? { notes } : {}),
    comparedWith: comparable ? { from: past.start, to: pastTo } : null,
    incomeStatement: Object.fromEntries(Object.entries(current).map(([k, v]) => [k, comparable ? change(v, before[k]) : { now: v }])),
    months,
    position: { cash, customersOwe: receivables, owedToSuppliers: payables, bankLoans: round(-sum(inClass(general, '164'), x => x.balance)), equity: round(-sum(inClass(general, '10', '11', '12', '13', '14'), x => x.balance) - sum(inClass(general, '6', '7'), x => x.balance)) },
    ratios: {
      valueAddedMargin: current.revenue > 0 ? round((current.valueAdded / current.revenue) * 100) : null, ebitdaMargin: current.revenue > 0 ? round((current.ebitda / current.revenue) * 100) : null,
      payrollShareOfValueAdded: current.valueAdded > 0 ? round((current.payroll / current.valueAdded) * 100) : null,
      customerPaymentDays: current.revenue > 0 ? Math.round((receivables / current.revenue) * days) : null, monthsOfCostsCoveredByCash: monthlyCosts > 0 ? round(cash / monthlyCosts) : null,
    },
    customers: await turnover({ from: year.start, to }),
    largestExpenseChanges: moves?.accounts.map(({ largestEntries: e, ...x }) => ({ ...x, largestEntries: [...e.before, ...e.after].sort((p, q) => Math.abs(q.debit - q.credit) - Math.abs(p.debit - p.credit)).filter((v, i, l) => l.findIndex(o => o.date === v.date && o.piece === v.piece && o.debit === v.debit) === i).slice(0, 3) })) ?? null,
    howToRead: 'Amounts in euros. valueAdded = valeur ajoutée, ebitda = excédent brut d’exploitation, valueAddedMargin = value added over revenue, in %. customerPaymentDays divides receivables with VAT by revenue without VAT, so it runs a little high. monthsOfCostsCoveredByCash leaves out depreciation and tax. equity includes the result of the period. Explain a change only from largestExpenseChanges or from entries read with ledger.',
  };
}

// Enough to open the file at the right place; the rest is one ledger call away.
const EVIDENCE = 5;
const RANK = { high: 0, medium: 1, low: 2 };
const euros = n => `€${Math.abs(round(n)).toLocaleString('en-US', { minimumFractionDigits: 2 })}`;
const median = l => { const s = [...l].sort((a, b) => a - b); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };

/** The checks an accountant runs before closing a file. Each finding carries its evidence and what to look at. */
export async function review(source, dossier, { date } = {}) {
  const acd = remember(source), { years, year, to, lines, allLines } = await frame(acd, dossier, date);
  const general = await position(acd, dossier, years, to), findings = [], checks = [], missed = [];
  const add = (severity, topic, amount, finding, evidence, toCheck) => findings.push({ severity, topic, amount: round(amount), finding, evidence, toCheck });
  const check = async (name, run) => { try { await run(); checks.push(name); } catch (e) { missed.push(`${name}: ${e instanceof AcdError ? e.message : 'unexpected answer from ACD'}`); } };
  const show = l => ({ date: l.date, journal: l.journal, piece: l.piece, account: l.account, label: l.label, debit: l.debit, credit: l.credit });
  const list = l => l.sort((a, b) => Math.abs(b.balance) - Math.abs(a.balance)).slice(0, EVIDENCE);

  await check('suspense and transfer accounts', () => {
    const l = inClass(general, '47', '58').filter(a => Math.abs(a.balance) >= 1 && !/^47[678]/.test(a.account));
    if (l.length) add(l.some(a => Math.abs(a.balance) > 1000) ? 'high' : 'medium', 'Suspense accounts not cleared', l.reduce((t, a) => t + Math.abs(a.balance), 0), `${l.length} suspense or internal transfer account(s) still hold a balance.`, list(l), 'Find the document behind each line and move it to its real account.');
  });
  await check('cash in hand', () => {
    const moves = groupBy(lines.filter(l => l.account.startsWith('53')), l => l.account);
    for (const a of general.filter(x => x.account.startsWith('53'))) {
      const own = moves.get(a.account) ?? [];
      let running = round(a.balance - sum(own, l => l.debit - l.credit)), low = running, when = year.start;
      const days = new Map();
      for (const l of own) days.set(l.date, (days.get(l.date) ?? 0) + l.debit - l.credit);
      for (const [d, v] of [...days].sort()) { running = round(running + v); if (running < low) { low = running; when = d; } }
      if (low < -0.01) add('high', 'Cash box below zero', low, `${a.account} ${a.name} goes down to -${euros(low)} on ${when}. A cash box cannot be negative.`, [{ account: a.account, lowest: low, on: when, balance: a.balance }], 'Missing takings, or an expense paid another way. A tax auditor looks at this first.');
    }
  });
  await check('bank overdraft', () => { const l = inClass(general, '512').filter(a => a.balance < -1); if (l.length) add('medium', 'Bank account in credit', sum(l, a => a.balance), `${l.length} bank account(s) show an overdraft in the books.`, list(l), 'Compare with the bank statement: real overdraft, or a missing receipt.'); });
  await check('shareholder current accounts', () => { const l = inClass(general, '455').filter(a => a.balance > 1); if (l.length) add('high', 'Shareholder current account overdrawn', sum(l, a => a.balance), 'A shareholder current account (455) is in debit: the company is lending to a shareholder.', list(l), 'For an individual who runs or owns the company, this is generally forbidden in a SARL (art. L223-21 C. com.) and in an SAS for its officers (L227-12). Check who holds it.'); });
  await check('payroll and social accounts', () => { const l = inClass(general, '421', '431', '437').filter(a => a.balance > 1); if (l.length) add('medium', 'Payroll accounts the wrong way round', sum(l, a => a.balance), 'Wages or social bodies show as owing the company money.', list(l), 'A payment booked without its payslip entry, or paid twice.'); });
  await check('expenses in credit, income in debit', () => {
    const l = general.filter(a => (/^6/.test(a.account) && !/^(603|609|6\d{2}9)/.test(a.account) && a.balance < -1) || (/^7/.test(a.account) && !/^(709|71)/.test(a.account) && a.balance > 1));
    if (l.length) add('medium', 'Expense or income the wrong way round', l.reduce((t, a) => t + Math.abs(a.balance), 0), `${l.length} expense account(s) in credit or income account(s) in debit.`, list(l), 'Accrual reversed twice, credit note, or wrong account.');
  });
  await check('third parties the wrong way round', async () => {
    for (const [ledger, wrong, text, advice] of [['customers', a => a.balance < -1, 'customers in credit', 'Payment without its invoice, or a deposit to move to 4191.'], ['suppliers', a => a.balance > 1, 'suppliers in debit', 'Payment without its invoice (missing document), credit note, or an advance to move to 4091.']]) {
      const l = (await position(acd, dossier, years, to, ledger)).filter(wrong);
      if (l.length) add('medium', `${text[0].toUpperCase()}${text.slice(1)}`, l.reduce((t, a) => t + Math.abs(a.balance), 0), `${l.length} ${text}.`, list(l), advice);
    }
  });
  await check('old unpaid invoices', async () => {
    for (const [ledger, topic, advice] of [['customers', 'Customer invoices over 90 days late', 'Chase, or move to doubtful debts (416) and consider a provision.'], ['suppliers', 'Supplier invoices over 90 days late', 'Dispute, missing lettering, or a real debt. Late payment also carries penalties.']]) {
      const o = await openInvoices(acd, dossier, { ledger, asOf: to, top: 1000, each: 1000 }), old = o.parties.flatMap(p => p.invoices.filter(i => i.daysLate > 90).map(i => ({ name: p.name, account: p.account, date: i.date, piece: i.piece, left: i.left, daysLate: i.daysLate }))).sort((a, b) => b.left - a.left);
      if (old.length) add(sum(old, i => i.left) >= 100 ? 'high' : 'low', topic, sum(old, i => i.left), `${old.length} invoice(s), ${euros(sum(old, i => i.left))} in all.`, old.slice(0, EVIDENCE), advice);
    }
  });
  await check('possible duplicate purchases', async () => {
    const d = await possibleDuplicates(acd, dossier, { from: year.start, to, top: 1000 }), risk = sum(d.toCheck, g => g.amount * (g.count - 1));
    if (d.toCheck.length) add('high', 'Possible duplicate supplier invoices', risk, `${d.toCheck.length} group(s) of identical amounts for the same supplier.`, d.toCheck.slice(0, EVIDENCE).map(g => ({ supplier: g.supplier, account: g.account, amount: g.amount, times: g.count, clue: g.clue, pieces: [...new Set(g.entries.map(e => e.piece))], dates: [...new Set(g.entries.map(e => e.date))] })), 'Open the documents: an invoice split over several lines also shows up here.');
  });
  await check('missing months in regular expenses', () => {
    // A month still running is not missing anything: salaries come on the 28th, subscriptions on the 25th.
    const months = monthsOf(year.start, to).filter(m => monthEnd(m) <= to), gaps = [];
    if (months.length >= 6) for (const prefix of ['6061', '613', '616', '6226', '626', '627', '641', '645', '70']) {
      const by = groupBy(lines.filter(x => x.account.startsWith(prefix)), l => l.account);
      for (const [account, ls] of by) {
        const present = new Map();
        for (const l of ls) { const m = l.date.slice(0, 7); present.set(m, (present.get(m) ?? 0) + l.debit - l.credit); }
        const missing = months.filter(m => !present.has(m));
        if (missing.length && missing.length <= Math.max(1, Math.floor(months.length / 5))) gaps.push({ account, name: ls[0].accountName, missing, usualMonth: round(median([...present.values()].map(v => Math.abs(round(v))))) });
      }
    }
    if (gaps.length) add('medium', 'A month is missing', gaps.reduce((t, g) => t + g.usualMonth * g.missing.length, 0), `${gaps.length} account(s) used nearly every month skip one or two.`, gaps.sort((a, b) => b.usualMonth - a.usualMonth).slice(0, EVIDENCE), 'Ask the client for the missing invoice, or book an accrual.');
  });
  await check('purchases that may be fixed assets', () => {
    const l = lines.filter(x => /^(6063|6064|6068|615)/.test(x.account) && x.debit > 500).sort((a, b) => b.debit - a.debit);
    if (l.length) add('low', 'Expenses that may be fixed assets', sum(l, x => x.debit), `${l.length} line(s) above €500 before VAT in small equipment, supplies or repairs.`, l.slice(0, EVIDENCE).map(show), 'Equipment above €500 before VAT normally goes to class 2. Below, the expense is tolerated by the tax office.');
  });
  await check('fines and penalties', () => { const l = lines.filter(x => /^(6711|6712|658)/.test(x.account) && x.debit && /amende|p[ée]nal|major|contravention/i.test(`${x.label} ${x.accountName}`)); if (l.length) add('low', 'Fines and penalties', sum(l, x => x.debit), `${l.length} line(s) of fines or penalties.`, l.slice(0, EVIDENCE).map(show), 'Often not deductible: check the tax return add-back.'); });
  await check('unusual amounts', () => {
    const by = groupBy(lines.filter(x => /^6(0|1|2)/.test(x.account) && x.debit), l => l.account), odd = [];
    for (const ls of by.values()) if (ls.length >= 8) { const m = median(ls.map(l => l.debit)); for (const l of ls) if (l.debit > 1000 && l.debit > 8 * m) odd.push({ ...show(l), usual: round(m) }); }
    if (odd.length) add('low', 'Amounts far above the usual', sum(odd, x => x.debit), `${odd.length} line(s) more than 8 times the usual amount of their account.`, odd.sort((a, b) => b.debit - a.debit).slice(0, EVIDENCE), 'Typing error, yearly invoice, or an exceptional purchase to explain.');
  });
  await check('entries dated in the future', () => { const now = today(), l = allLines.filter(x => x.date > now); if (l.length) add('low', 'Entries dated in the future', sum(l, x => x.debit), `${l.length} line(s) after today.`, l.slice(0, 5).map(show), 'Booked ahead on purpose, or a wrong date.'); });
  await check('VAT returns', async () => { const v = (await vatReturns(acd, dossier, { from: year.start, to })).returns.filter(r => (!r.sent || !r.booked) && today() > dueFor(r.month)); if (v.length) add('high', 'VAT returns not sent or not booked', sum(v, r => r.toPay), `${v.length} return(s) are not marked as sent, or not booked.`, v.slice(0, 12), 'Check the filing receipt on impots.gouv.fr or with the filing portal.'); });

  findings.sort((a, b) => RANK[a.severity] - RANK[b.severity] || Math.abs(b.amount) - Math.abs(a.amount));
  return {
    period: { from: year.start, to }, summary: { high: findings.filter(f => f.severity === 'high').length, medium: findings.filter(f => f.severity === 'medium').length, low: findings.filter(f => f.severity === 'low').length, ...(missed.length ? { checksFailed: missed.length } : {}) }, ...(missed.length ? { notChecked: missed } : {}), findings, checksRun: checks,
    howToRead: 'Findings are clues for an accountant to confirm, ranked by severity then amount. Present the most serious first, with account, amount and what to do. Do not call any of them an error or a fraud before the document was seen. If notChecked is there, name those checks as not done: they are not clean.',
  };
}

/** A quick look at many client files, to see which ones need a call. Needs an API user; a page at a time. */
export async function scan(source, { search, offset = 0, count = 10 }) {
  const all = await clientFiles(source, search, 100_000), rows = [];
  let longest = 0;
  for (const f of all.files.slice(offset, offset + count)) {
    // The shared server gives each question a limited time: better a shorter page than files left unread.
    if (rows.length && source.timeLeft?.() < 2 * longest + 5000) break;
    const began = Date.now();
    try {
      const acd = remember(source), code = source.singleFile ? undefined : f.code, years = await fiscalYears(acd, code), now = today(), year = defaultYear(years, now);
      const to = year.end < now ? year.end : now, b = await trialBalance(acd, code, { period: { from: year.start, to } }), s = statement(b), pastTo = yearBefore(to), past = years.find(y => pastTo >= y.start && pastTo <= y.end);
      const before = past && monthsOf(past.start, pastTo).length === monthsOf(year.start, to).length ? statement(await trialBalance(acd, code, { period: { from: past.start, to: pastTo } })) : null, position_ = await position(acd, code, years, to);
      const last = await lastMonthBooked(acd, code), cash = sum(inClass(position_, '512', '514', '517', '53'), x => x.balance);
      const drop = before?.revenue > 0 ? round(((s.revenue - before.revenue) / before.revenue) * 100) : null, suspense = round(inClass(position_, '471', '472', '473', '474', '475').reduce((t, a) => t + Math.abs(a.balance), 0));
      const signals = [cash < 0 && 'negative cash', s.netResult < 0 && 'loss', drop !== null && drop <= -20 && 'revenue down 20% or more', suspense > 1000 && 'suspense accounts', inClass(position_, '455').some(a => a.balance > 1) && 'shareholder account overdrawn'].filter(Boolean);
      rows.push({ code: f.code, name: f.name, period: { from: year.start, to }, lastMonthBooked: last, revenue: s.revenue, revenueChangePercent: drop, netResult: s.netResult, cash, suspense, signals });
    } catch (e) { rows.push({ code: f.code, name: f.name, unread: e instanceof AcdError ? e.message : 'Unexpected answer from ACD.' }); } // one odd file must not hide the others
    longest = Math.max(longest, Date.now() - began);
  }
  const next = offset + (rows.length || count);
  rows.sort((a, b) => (b.signals?.length ?? -1) - (a.signals?.length ?? -1));
  return { files: all.total, scanned: `${Math.min(offset + 1, all.total)} to ${Math.min(next, all.total)}`, ...(next < all.total ? { nextOffset: next } : {}), rows, howToRead: 'Most signals first. When lastMonthBooked is old, a drop in revenue may only mean late bookkeeping. Continue with nextOffset until it disappears before ranking the whole portfolio.' };
}
