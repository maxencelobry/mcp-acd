// The report handed to a client, on its own: what a firm may give, what must never get through, and the odd cases of
// real books. Run by mcp-acd.test.js, which imports it.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFirm, renderReport } from '../server/report.js';

const KEYS = ['revenue', 'valueAdded', 'payroll', 'ebitda', 'operatingResult', 'financialResult', 'assetDisposals', 'exceptionalResult', 'incomeTaxAndProfitSharing', 'netResult'];
/** An answer of analyse(), with the values a test cares about. */
function analysis({ now = {}, before = null, months = 12, cash = 1000, customers = [] } = {}) {
  const line = k => { const n = now[k] ?? 0, b = before?.[k] ?? 0; return before ? { now: n, before: b, change: n - b, percent: b ? ((n - b) / Math.abs(b)) * 100 : null } : { now: n }; };
  const list = Array.from({ length: months }, (_, i) => ({ month: `${2025 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`, revenue: (now.revenue ?? 0) / months, result: (now.netResult ?? 0) / months }));
  return { period: { from: '2025-01-01', to: `${list.at(-1).month}-28` }, comparedWith: before ? { from: '2024-01-01', to: '2024-12-28' } : null, incomeStatement: Object.fromEntries(KEYS.map(k => [k, line(k)])), months: list, position: { cash, customersOwe: 0, owedToSuppliers: 0, bankLoans: 0, equity: 0 }, ratios: {}, customers: { invoicedToNamedCustomers: 0, top: customers } };
}
const render = (a, more = {}) => renderReport(a, { clientName: 'Atlas', madeOn: '2026-01-05', ...more });
const words = html => html.replace(/<style>[\s\S]*?<\/style>|<script>[\s\S]*?<\/script>/g, '').replace(/<[^>]*>/g, ' ').replace(/[\s\u00a0]+/g, ' ');
const png = bytes => `data:image/png;base64,${Buffer.alloc(bytes, 1).toString('base64')}`;

test('report: the firm may give a name, a logo and a colour, or nothing', () => {
  assert.deepEqual(readFirm(undefined, 'Cabinet A'), { name: 'Cabinet A', logo: null, color: null });
  assert.equal(readFirm({ name: 'Cabinet B' }, 'Cabinet A').name, 'Cabinet B');
  const html = render(analysis(), { firm: { name: 'A "B" & <C>', logo: png(200), color: '#0F6B4F' } });
  assert.match(html, /<img src="data:image\/png;base64,[A-Za-z0-9+/=]+" alt="A &quot;B&quot; &amp; &lt;C&gt;">/);
  assert.ok(html.includes('--accent:#0F6B4F'));
  assert.match(render(analysis(), { firm: { logo: png(200) } }), /alt="Logo du cabinet"/);
  assert.ok(!render(analysis()).includes('<img') && words(render(analysis(), { firmName: 'Cabinet A' })).includes('Établi par Cabinet A le 05/01/2026'));
});

test('report: a logo or a colour that is not one is refused', () => {
  for (const logo of ['https://x.test/a.png', 'data:text/html;base64,PGI+', 'data:image/gif;base64,AAAA', 'data:image/png,AAAA', 'data:image/svg+xml;utf8,<svg/>', 'data:image/png;base64,AAAA" onerror="x', 'data:image/png;base64,AAAA\n', 'data:image/png;base64,', 'data:image/png;base64,AAA', { a: 1 }]) assert.throws(() => readFirm({ logo }), /logo/, String(logo));
  assert.doesNotThrow(() => readFirm({ logo: png(300 * 1024) }));
  assert.throws(() => readFirm({ logo: png(300 * 1024 + 1) }), /heavy/);
  assert.throws(() => readFirm({ logo: png(2_000_000) }), /logo/i);
  for (const color of ['red', '#fff', '#12345g', '#123456;}', 'url(x)', 5]) assert.throws(() => readFirm({ color }), /colour/, String(color));
});

test('report: a pale colour is darkened until it can be read', () => {
  const light = hex => { const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)); return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05); };
  for (const color of ['#FFFFFF', '#FFEE00', '#FFB3A0', '#CCCCCC', '#00FF00', '#2456E6', '#000000']) {
    const html = render(analysis(), { firm: { color } }), of = name => new RegExp(`--${name}:(#[0-9a-fA-F]{6});`).exec(html)[1];
    assert.ok(light(of('accent')) >= 3 && light(of('accent-text')) >= 4.5, color);
  }
});

test('report: hostile texts stay texts, and nothing is loaded from elsewhere', () => {
  const bad = '</style></title><script>alert(1)</script><img src=https://x.test onerror="a"> \' \\";} @import';
  const html = render(analysis({ now: { revenue: 100 }, customers: [{ name: bad, billed: 5, share: 100 }] }), { clientName: bad, firm: { name: bad }, message: [bad], points: [bad], questions: [bad] });
  assert.equal(html.match(/<script/g).length, 1);
  assert.equal(html.match(/<\/style>/g).length, 1);
  assert.ok(!html.includes('<img'));
  assert.match(html, /Content-Security-Policy" content="default-src 'none'/);
  // What is left once the texts are taken out: the tags and the style sheet.
  assert.ok(!/(?:src|href)="?https?:|url\((?!data:)|@import/.test(html.replace(/>[^<]*(?=<(?!\/style))/g, '>')));
});

test('report: losses, no year before, one month, no named customer, empty texts', () => {
  const loss = { revenue: 1_234_567, netResult: -2_345_678, ebitda: -0.3 }, alone = render(analysis({ now: loss, months: 1, cash: -1_500_000 }), { message: ['', '  '], points: [null], questions: [] }), text = words(alone);
  assert.ok(text.includes('1 234 567 €') && text.includes('−2 345 678 €') && text.includes('−1 500 000 €') && !text.includes('−0 €'));
  for (const absent of ['À retenir', 'Le mot de', 'Questions', 'principaux clients', 'Un an plus tôt', 'Mois par mois']) assert.ok(!text.includes(absent), absent);
  assert.ok(!alone.includes('<figure'));
  assert.ok(text.includes('Situation provisoire, sans valeur de comptes annuels.'));
  for (const a of [analysis(), analysis({ months: 2 }), analysis({ now: loss, months: 24 }), analysis({ now: loss, before: {} }), analysis({ now: loss, before: { revenue: 1_000_000, netResult: 50_000 } })]) assert.ok(!/NaN|undefined|Infinity|null/.test(render(a).replace(/base64,[^)]*/, '')));
});

test('report: a percentage is only given when it means something', () => {
  const text = words(render(analysis({ now: { revenue: 110, netResult: -50, ebitda: 900 }, before: { revenue: 100, netResult: 50, ebitda: 1 } })));
  assert.ok(text.includes('+10,0 % sur un an contre 100 €'));
  assert.equal(text.match(/sur un an/g).length, 1);
});

test('report: the drawing follows the figures', () => {
  const a = analysis({ now: { revenue: 1200, netResult: 0 } });
  a.months.forEach((m, i) => { m.revenue = i === 7 ? 0 : 100; m.result = i === 2 ? -200 : 100; });
  const html = render(a), [, revenue, result] = html.split('<figure>');
  assert.equal(revenue.match(/class="up"/g).length, 11);
  assert.equal(result.match(/class="down"/g).length, 1);
  const height = (part, kind) => Number(new RegExp(`height="([\\d.]+)"><rect y="-?\\d+" width="100%" height="[\\d.]+" rx="3" class="${kind}"`).exec(part)[1]);
  assert.ok(Math.abs(height(result, 'down') - 2 * height(result, 'up')) < 0.3);
  assert.ok(words(html).includes('Aucun chiffre d’affaires n’est enregistré en août 2025'));
});
