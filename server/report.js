// The page a firm hands to its client: one self-contained HTML file, in French, that prints cleanly on A4. The figures
// and charts come from analyse(); the model only writes the message, the points and the questions. Nothing is loaded
// from elsewhere: the font, the logo and the script are inside the file, and its own security policy forbids the rest.
import { readFileSync } from 'node:fs';
import { AcdError } from './acd.js';
import { GEIST } from './font.js';

const INK = '#16181D', BLUE = '#2456E6', RED = '#C9372C', GREY = '#858B97', LOGO_MAX = 300 * 1024;

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
/** A text inside a style sheet: every character but plain letters and digits is written as its code, so none can close the string or the sheet. */
const cssText = s => `"${[...s].map(c => (/[A-Za-z0-9]/.test(c) ? c : `\\${c.codePointAt(0).toString(16)} `)).join('')}"`;
const clean = s => String(s ?? '').replace(/\s+/g, ' ').trim();
/** The paragraphs that say something, with the French spaces before ? ! : ; and inside amounts made unbreakable. */
const texts = l => (l ?? []).map(t => clean(t).replace(/ (?=[?!:;»%€])|(?<=«) |(?<=\d) (?=\d{3}(?!\d))/g, '\u00a0')).filter(Boolean);
const cut = (s, max) => ([...s].length > max ? `${[...s].slice(0, max - 1).join('').trimEnd()}…` : s);

// The narrow space French puts between thousands nearly vanishes in Geist: a plain unbreakable one keeps the groups apart.
const minus = s => s.replace(/-/g, '−').replace(/\u202f/g, '\u00a0');
// "+ 0" turns the -0 of a rounded -0.3 into a plain zero.
const euro = n => minus(`${(Math.round(n) + 0).toLocaleString('fr-FR')} €`);
const signed = n => (Math.round(n) > 0 ? `+${euro(n)}` : euro(n));
const percent = (n, sign = true) => minus(`${sign && n > 0 ? '+' : ''}${(Math.round(n * 10) / 10 + 0).toLocaleString('fr-FR', { minimumFractionDigits: 1 })} %`);
/** One unit for a whole axis or chart, chosen on its largest value. */
const scale = max => { const [k, unit, maximumFractionDigits] = max >= 1e6 ? [1e6, 'M€', 2] : max >= 1e5 ? [1e3, 'k€', 0] : max >= 1e4 ? [1e3, 'k€', 1] : [1, '€', 0]; return v => (!Math.round(v) ? '0' : minus(`${(v / k).toLocaleString('fr-FR', { maximumFractionDigits })} ${unit}`)); };

const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const SHORT = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
const monthOf = m => MONTHS[Number(m.slice(5, 7)) - 1], monthYear = m => `${monthOf(m)} ${m.slice(0, 4)}`;
const longDate = (d, year = true) => `${d.slice(8) === '01' ? '1er' : Number(d.slice(8))} ${monthOf(d)}${year ? ` ${d.slice(0, 4)}` : ''}`;
const slashes = d => d.split('-').reverse().join('/');

// ---- the firm: its name, its logo, its colour

const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const contrast = hex => { const [r, g, b] = rgb(hex).map(c => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4)); return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05); };
/** The same colour, darkened just enough to be read on white. Hue and saturation stay, so a pale brand colour does not turn muddy. */
function readable(hex, target) {
  if (contrast(hex) >= target) return hex;
  const c = rgb(hex).map(v => v / 255), high = Math.max(...c), low = Math.min(...c), light = (high + low) / 2, spread = high - low, sat = spread && spread / (1 - Math.abs(2 * light - 1));
  for (let l = light; ; l -= 0.01) {
    const s = sat * (1 - Math.abs(2 * l - 1)), out = `#${c.map(v => Math.round(Math.max(0, l + (spread ? ((v - light) / spread) * s : 0)) * 255).toString(16).padStart(2, '0')).join('')}`;
    if (contrast(out) >= target) return out;
  }
}
/** Losses are drawn in red, which says nothing next to a red brand: they turn grey there, still below the line. */
const reddish = hex => { const [r, g, b] = rgb(hex), high = Math.max(r, g, b), low = Math.min(r, g, b); return r === high && high - low > high * 0.25 && Math.abs(g - b) < (high - low) * 0.65; };

/** The firm's name, logo file and colour, on a computer or a server of its own. A hosted server has them in its list. */
export function readBrand(env = process.env) {
  const set = v => (v && !v.includes('${') ? v.trim() : ''), logo = set(env.ACD_FIRM_LOGO), type = { png: 'png', jpg: 'jpeg', jpeg: 'jpeg', webp: 'webp', svg: 'svg+xml' }[logo.split('.').at(-1).toLowerCase()];
  if (logo && !type) throw new AcdError('ACD_FIRM_LOGO must be a png, jpg, webp or svg file.');
  let data = '';
  try { data = logo && readFileSync(logo).toString('base64'); } catch { throw new AcdError('ACD_FIRM_LOGO: this file cannot be read.'); }
  const firm = { name: set(env.ACD_FIRM_NAME), logo: data && `data:image/${type};base64,${data}`, color: set(env.ACD_FIRM_COLOR) };
  return firm.name || firm.logo || firm.color ? readFirm(firm) : undefined;
}

/** Checks what a firm gives for its reports, and refuses what cannot be shown safely. All of it is optional. */
export function readFirm(firm, firmName) {
  const name = clean(firm?.name) || clean(firmName), logo = firm?.logo || null, color = firm?.color || null;
  if (logo) {
    const data = typeof logo === 'string' && /^data:image\/(?:png|jpeg|webp|svg\+xml);base64,((?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?)$/.exec(logo.slice(0, LOGO_MAX * 2))?.[1];
    if (!data) throw new AcdError('The logo must be a data:image address (png, jpeg, webp or svg+xml) in base64.');
    if (Buffer.byteLength(data, 'base64') > LOGO_MAX) throw new AcdError('The logo is too heavy: 300 KB at most.');
  }
  if (color && !(typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color))) throw new AcdError('The colour must be written #rrggbb.');
  return { name, logo, color };
}

// ---- charts

/** Round axis steps that cover the values, zero included. */
function ticks(low, high) {
  const span = Math.max(high, 0) - Math.min(low, 0) || 1, raw = span / 4, unit = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 5, 10].map(k => k * unit).find(s => s >= raw * 0.999);
  const from = Math.floor(Math.min(low, 0) / step + 1e-9), to = Math.ceil(Math.max(high, 0) / step - 1e-9);
  return Array.from({ length: Math.max(to, from + 1) - from + 1 }, (_, i) => (from + i) * step);
}

/** Columns over the months. Widths are in percent and heights in pixels, so that the text keeps its size on a phone. */
function columns(rows, key, title) {
  const values = rows.map(r => r[key]), axis = ticks(Math.min(...values), Math.max(...values)), low = axis[0], high = axis.at(-1), n = rows.length;
  const top = 22, plot = 148, floor = top + plot + (Math.min(...values) < 0 ? 16 : 0), years = new Set(rows.map(r => r.month.slice(0, 4))).size > 1, H = floor + (years ? 38 : 22);
  const y = v => Math.round((top + plot * (1 - (v - low) / (high - low))) * 10) / 10, at = v => `${Math.round(v * 1000) / 1000}%`, band = 100 / n, w = Math.min(band * 0.46, 3.5), show = scale(Math.max(...axis.map(Math.abs)));
  const best = Math.max(...values) > 0 ? values.indexOf(Math.max(...values)) : -1, worst = Math.min(...values) < 0 ? values.indexOf(Math.min(...values)) : -1;
  const bars = rows.map((r, i) => {
    const v = r[key], a = y(0), b = y(v), h = Math.round(Math.abs(a - b) * 10) / 10, middle = at(band * (i + 0.5)), when = monthYear(r.month);
    // The clipped inner drawing rounds the data end only, and leaves the baseline square.
    const bar = h < 0.3 ? '' : `<svg x="${at(band * (i + 0.5) - w / 2)}" y="${Math.min(a, b)}" width="${at(w)}" height="${h}"><rect y="${v > 0 ? 0 : -8}" width="100%" height="${h + 8}" rx="${Math.min(3, h)}" class="${v > 0 ? 'up' : 'down'}"/></svg>`;
    // At both ends the label starts or stops with its column, clear of the axis and of the edge of a phone.
    const [side, x] = n > 6 && i === 0 ? [' first', band / 2 - w / 2] : n > 6 && i === n - 1 ? [' last', 100 - band / 2 + w / 2] : ['', band * (i + 0.5)];
    const label = i === best || i === worst ? `<text class="v${side}" x="${at(x)}" y="${v > 0 ? b - 7 : b + 15}">${esc(show(v))}</text>` : '';
    const month = `<text class="m${n > 14 ? ' never' : ''}" x="${middle}" y="${floor + 17}">${SHORT[Number(r.month.slice(5)) - 1]}</text><text class="i${n > 14 ? ' always' : ''}" x="${middle}" y="${floor + 17}">${SHORT[Number(r.month.slice(5)) - 1][0].toUpperCase()}</text>`;
    const year = years && (r.month.endsWith('-01') || (i === 0 && !r.month.endsWith('-12'))) ? `<text x="${middle}" y="${floor + 33}">${r.month.slice(0, 4)}</text>` : '';
    return `<g class="hit" tabindex="0" role="img" aria-label="${esc(`${when} : ${euro(v)}`)}" data-tip="${esc(euro(v))}" data-sub="${esc(when)}"><rect x="${at(band * i)}" width="${at(band)}" height="${floor}" fill="transparent"/>${bar}${label}</g>${month}${year}`;
  }).join('');
  const line = v => `<line x1="0" x2="100%" y1="${y(v)}" y2="${y(v)}" class="${v === 0 ? 'zero' : 'grid'}"/>`;
  return `<figure><figcaption>${esc(title)}</figcaption><div class="chart"><svg height="${H}" aria-hidden="true">${axis.map(v => `<text x="100%" y="${y(v) + 4}">${esc(show(v))}</text>`).join('')}</svg><svg height="${H}" role="group" aria-label="${esc(`${title}, mois par mois`)}">${axis.filter(v => v !== 0).map(line).join('')}${bars}${line(0)}</svg></div></figure>`;
}

// ---- the page

const style = ({ accent, accentText, negative, foot }) => `/* Geist: copyright 2024 The Geist Project Authors (https://github.com/vercel/geist-font), SIL Open Font License 1.1, https://openfontlicense.org */
@font-face{font-family:Geist;font-weight:100 900;src:url(data:font/woff2;base64,${GEIST}) format("woff2")}
@page{size:A4;margin:15mm 17mm 18mm;@bottom-left{content:${cssText(foot)};font:8pt Geist,Arial,sans-serif;color:#5F6470;white-space:nowrap}@bottom-right{content:counter(page) " / " counter(pages);font:8pt Geist,Arial,sans-serif;color:#5F6470}}
:root{--accent:${accent};--accent-text:${accentText};--negative:${negative};--ink:${INK};--soft:#5F6470;--line:#E3E4E6;--side:196px;--gap:44px;color-scheme:light}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}
body{margin:0;background:#fff;color:var(--ink);font:16px/1.55 Geist,"Helvetica Neue",Arial,sans-serif;-webkit-font-smoothing:antialiased;overflow-wrap:break-word}
main{max-width:984px;margin:0 auto;padding:44px 32px 72px}
h1,h2,p,ul,ol,figure,table{margin:0;padding:0}
.firm{display:flex;align-items:center;justify-content:space-between;gap:12px 32px;min-height:48px}
.firm img{display:block;height:48px;width:auto;max-width:240px;object-fit:contain;object-position:left center}
.firm b{font-size:19px;line-height:1.25;font-weight:600;letter-spacing:-.015em;color:var(--accent-text);min-width:0;overflow-wrap:anywhere}
.firm span{flex:none;font-size:14px;color:var(--soft)}
.title{margin:72px 0 44px}
h1{font-size:46px;line-height:1.08;font-weight:600;letter-spacing:-.035em;text-wrap:balance;overflow-wrap:anywhere}
h1.long{font-size:32px;line-height:1.15;letter-spacing:-.028em}
.title p{margin-top:14px;font-size:18px;line-height:1.5;color:var(--soft);text-wrap:pretty}
.figures{display:grid;grid-template-columns:1fr 1.16fr 1fr 1fr;gap:0 28px;border-top:1px solid var(--ink);border-bottom:1px solid var(--line);padding:18px 0 22px}
.figures dt{font-size:14px;color:var(--soft)}.figures dd{margin:0}.figures .n{margin-top:8px;font-size:29px;line-height:1.15;font-weight:600;letter-spacing:-.03em;white-space:nowrap}
.figures.wide .n{font-size:23px}.figures .c{margin-top:8px;font-size:14px;line-height:1.45;color:var(--soft)}.figures .c b{display:block;font-weight:500;color:var(--ink)}
section{display:grid;grid-template-columns:var(--side) minmax(0,1fr);gap:0 var(--gap);margin-top:60px}
.figures+section{margin-top:44px}
h2{font-size:19px;line-height:1.3;font-weight:600;letter-spacing:-.015em;text-wrap:balance}
.side p{margin-top:8px;font-size:14px;line-height:1.5;color:var(--soft);text-wrap:pretty}
.letter p{text-wrap:pretty;max-width:64ch;font-size:17px;line-height:1.6}.letter p+p{margin-top:12px}
.list{list-style:none;counter-reset:q}.list li{text-wrap:pretty;padding:12px 0;border-top:1px solid var(--line);font-size:17px;line-height:1.5}.list li:first-child{border-top:0;padding-top:0}
.ask li{counter-increment:q;position:relative;padding-left:34px}.ask li:before{content:counter(q);position:absolute;left:0;font-weight:600;color:var(--accent-text)}
figure+figure{margin-top:28px}figcaption{font-size:15px;font-weight:500;margin-bottom:4px}
.chart{display:grid;grid-template-columns:56px minmax(0,1fr);gap:0 10px}.chart>svg{display:block;width:100%;overflow:visible}
svg text{font-size:12.5px;fill:var(--soft);text-anchor:middle;font-variant-numeric:tabular-nums}svg[aria-hidden] text{text-anchor:end}svg text.v{paint-order:stroke;stroke:#fff;stroke-width:4px;stroke-linejoin:round;fill:var(--ink);font-weight:600;font-variant-numeric:normal}
svg text.first{text-anchor:start}svg text.last{text-anchor:end}svg text.i,svg text.never{display:none}svg text.always{display:inline}.up{fill:var(--accent)}.down{fill:var(--negative)}.grid{stroke:#EAEBED}.zero{stroke:#A9ADB6}
.hit{outline:none}.hit:hover>svg,.hit:focus-visible>svg{opacity:.72}
table{width:100%;border-collapse:collapse;font-size:15px;line-height:1.4}figure+table{margin-top:32px}
th,td{padding:10px 0 10px 20px;border-bottom:1px solid var(--line);text-align:right;vertical-align:baseline;font-weight:400;font-variant-numeric:tabular-nums;white-space:nowrap}
th:first-child{padding-left:0;text-align:left;white-space:normal;overflow-wrap:anywhere}
thead th{padding-top:0;border-bottom-color:var(--ink);font-size:14px;color:var(--soft);vertical-align:bottom}thead small{display:block;font-size:13px}
tbody small{display:block;margin-top:1px;font-size:13.5px;font-weight:400;color:var(--soft)}
.strong th,.strong td{font-weight:600}.total th,.total td{font-weight:600;border-top:1px solid var(--ink);border-bottom:0}.muted{color:var(--soft)}
.months{font-size:14px}.months th,.months td{padding-top:6px;padding-bottom:6px}
.plain tr:first-child>*{padding-top:0}.who th:first-child{width:38%}.who .b{width:32%;vertical-align:middle}.who i{display:block;height:12px;min-width:2px;border-radius:0 3px 3px 0;background:var(--accent)}
footer{margin-top:64px;padding-top:16px;border-top:1px solid var(--line);font-size:13.5px;line-height:1.55;color:var(--soft)}
#tip{position:fixed;pointer-events:none;background:var(--ink);color:#fff;border-radius:6px;padding:7px 11px;font-size:13px;line-height:1.35}#tip b{display:block;font-size:15px;font-weight:600}[hidden]{display:none!important}
@media screen and (max-width:760px){
main{padding:24px 20px 48px}.firm{min-height:40px}.firm img{height:40px;max-width:180px}.firm b{font-size:17px}.title{margin:44px 0 30px}h1{font-size:34px}h1.long{font-size:25px}.title p{font-size:16px;margin-top:10px}
.figures,.figures.wide{display:block;padding:0}.figures>div{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:2px 14px;align-items:baseline;padding:13px 0}.figures>div+div{border-top:1px solid var(--line)}
.figures dt{font-size:15px;line-height:1.35}.figures .n,.figures.wide .n{margin:0;font-size:21px}.figures .c{grid-column:1/-1;margin:0;font-size:14px}.figures .c b{display:inline}
section{display:block;margin-top:48px}.figures+section{margin-top:36px}h2{font-size:21px}.side{margin-bottom:18px}.side p{margin-top:4px}.letter p,.list li{font-size:16px}
.chart{grid-template-columns:48px minmax(0,1fr);gap:0 8px}svg text{font-size:12px}svg text.m{display:none}svg text.i{display:inline}
.compare thead,.compare tr{display:grid;grid-template-columns:repeat(3,minmax(0,1fr))}.compare thead{display:block}.compare tr>*{border:0;padding:0 0 0 6px}.compare tr>:nth-child(2){padding-left:0;text-align:left}.compare tr>:first-child{grid-column:1/-1;padding:0 0 3px}.compare tbody tr{padding:11px 0;border-bottom:1px solid var(--line)}
.compare thead tr{padding-bottom:9px;border-bottom:1px solid var(--ink)}.compare thead th:first-child{display:none}.compare tbody .total{border-top:1px solid var(--ink);border-bottom:0}.compare td{font-size:15px}
.who tr{display:grid;grid-template-columns:minmax(0,1fr) auto 62px;padding:11px 0 13px;border-bottom:1px solid var(--line)}.who tr>*{padding:0 0 0 12px;border:0}.who tr>:first-child{width:auto;padding:0}.who .b{order:9;grid-column:1/-1;width:auto;padding:8px 0 0}.who thead tr{padding:0 0 9px;border-color:var(--ink)}.who thead .b{display:none}
}
@media print{
:root{--side:37mm;--gap:6mm}body{font-size:10pt;line-height:1.5}main{max-width:none;padding:0}
.firm{min-height:12mm}.firm img{height:12mm;max-width:60mm}.firm b{font-size:13pt}.firm span{font-size:9pt}
.title{margin:17mm 0 11mm}h1{font-size:30pt}h1.long{font-size:20pt}.title p{margin-top:3mm;font-size:11.5pt}
.figures{gap:0 5mm;padding:4mm 0 5mm}.figures dt{font-size:9pt}.figures .n{margin-top:1.5mm;font-size:17.5pt}.figures.wide .n{font-size:14pt}.figures .c{margin-top:1.5mm;font-size:8.5pt}
section{margin-top:8.5mm}.figures+section{margin-top:10mm}h2{font-size:11.5pt}.side p{margin-top:1.5mm;font-size:8.5pt}.letter p,.list li{font-size:10.5pt}.list li{padding:2.4mm 0}.ask li{padding-left:7mm}
figcaption{font-size:10pt}figure+figure{margin-top:6mm}figure+table{margin-top:7mm}svg text{font-size:8pt}.chart{grid-template-columns:13mm minmax(0,1fr);gap:0 2mm}
table{font-size:9.5pt}th,td{padding:1.4mm 0 1.4mm 4mm}.who i{height:2.6mm}thead th{font-size:8.5pt}thead small,tbody small{font-size:8.5pt}.months{font-size:9pt}.months th,.months td{padding-top:1.15mm;padding-bottom:1.15mm}
footer{margin-top:8mm;padding-top:3mm;font-size:8.5pt}
figure,tr,li,.figures,.keep,.short,footer{break-inside:avoid}footer{break-before:avoid}p{orphans:3;widows:3}.page{break-before:page;margin-top:0}#tip{display:none}
*{print-color-adjust:exact;-webkit-print-color-adjust:exact}
}`;

const TIP = `const t=document.getElementById('tip');for(const g of document.querySelectorAll('.hit')){const s=()=>{t.children[0].textContent=g.dataset.tip;t.children[1].textContent=g.dataset.sub;t.hidden=false;const r=g.getBoundingClientRect();t.style.left=Math.max(8,Math.min(document.documentElement.clientWidth-t.offsetWidth-8,r.left+r.width/2-t.offsetWidth/2))+'px';t.style.top=Math.max(8,r.top-t.offsetHeight-4)+'px'};const h=()=>{t.hidden=true};g.addEventListener('pointerenter',s);g.addEventListener('pointerleave',h);g.addEventListener('focus',s);g.addEventListener('blur',h)}addEventListener('scroll',()=>{t.hidden=true},{passive:true})`;

// What each line means to an owner who is not an accountant. "sum" marks the intermediate results.
const LINES = [
  ['revenue', 'Chiffre d’affaires', '', true], ['valueAdded', 'Valeur ajoutée', 'Après les achats et les services extérieurs', true], ['payroll', 'Charges de personnel', 'Salaires et cotisations'],
  ['ebitda', 'Excédent brut d’exploitation', 'Après les salaires, les impôts et les taxes', true], ['operatingResult', 'Résultat d’exploitation', 'Après les amortissements et les provisions', true], ['financialResult', 'Résultat financier', 'Produits de placement moins intérêts'],
  ['assetDisposals', 'Cessions d’immobilisations', 'Prix de vente moins valeur dans les comptes'], ['exceptionalResult', 'Résultat exceptionnel', ''], ['incomeTaxAndProfitSharing', 'Impôt et participation', ''], ['netResult', 'Résultat net', '', true],
];

/** How a figure moved. A percentage across zero, or above 1,000 %, says nothing: the two amounts do. */
function trend(line) {
  const p = line.before && line.now * line.before > 0 && Math.abs(line.change / line.before) < 10 ? (line.change / Math.abs(line.before)) * 100 : null;
  return `${p === null ? '' : `<b>${percent(p)} sur un an</b> `}${p === null ? 'Contre' : 'contre'} ${euro(line.before)}`;
}

/** The months without any sale, in words: a hole in the books must not read as a collapse. */
function silence(months) {
  const l = months.filter(m => !m.revenue).map(m => m.month);
  if (!l.length || l.length === months.length) return '';
  return `Aucun chiffre d’affaires n’est enregistré ${l.length > 3 ? `sur ${l.length} des ${months.length} mois` : `en ${l.map(monthYear).join(', ').replace(/, ([^,]*)$/, ' et $1')}`} : des écritures peuvent manquer.`;
}

export function renderReport(a, { clientName, firmName, firm, message, points, questions, showCustomers = true, madeOn }) {
  const { name: by, logo, color } = readFirm(firm, firmName), s = a.incomeStatement, p = a.position, compared = Boolean(a.comparedWith), { from, to } = a.period;
  const client = clean(clientName) || 'Votre entreprise', letter = texts(message), keep = texts(points), ask = texts(questions);
  const accent = readable(color ?? BLUE, 3), period = `Du ${longDate(from, from.slice(0, 4) !== to.slice(0, 4))} au ${longDate(to)}`;

  const share = k => (s.revenue.now > 0 ? `${percent((s[k].now / s.revenue.now) * 100, false)} du chiffre d’affaires` : '');
  const figures = [['Chiffre d’affaires', s.revenue.now, compared ? trend(s.revenue) : 'Hors taxes'], ['Excédent brut d’exploitation', s.ebitda.now, compared ? trend(s.ebitda) : share('ebitda')], ['Résultat net', s.netResult.now, compared ? trend(s.netResult) : share('netResult')], ['Banque et caisse', p.cash, `Au ${longDate(to)}`]];
  const wide = figures.some(([, v]) => euro(v).length > 12);

  // Roughly how many millimetres the words take on paper. The charts open a new page when the first one is well filled,
  // but not when the words run over it: that page would hold two lines.
  const fill = letter.reduce((t, l) => t + Math.ceil(l.length / 74) * 6 + 4, 0) + keep.reduce((t, l) => t + Math.ceil(l.length / 74) * 5.6 + 5, 0) + (letter.length && keep.length ? 8 : 0);

  const section = (title, note, body, kind = '') => `<section${kind ? ` class="${kind}"` : ''}><div class="side"><h2>${esc(title)}</h2>${note ? `<p>${esc(note)}</p>` : ''}</div><div>${body}</div></section>`;
  const items = (l, kind) => `<${kind === 'ask' ? 'ol' : 'ul'} class="list ${kind}">${l.map(i => `<li>${esc(i)}</li>`).join('')}</${kind === 'ask' ? 'ol' : 'ul'}>`;

  // One or two columns are not a chart: the table says it better. A single month is already the key figures.
  const drawn = a.months.length > 2 ? [['revenue', 'Chiffre d’affaires hors taxes'], ['result', 'Résultat']].filter(([k]) => a.months.some(m => Math.round(m[k]))) : [];
  const totals = ['revenue', 'result'].map(k => a.months.reduce((t, m) => t + m[k], 0)), whole = Math.abs(totals[0] - s.revenue.now) < 1 && Math.abs(totals[1] - s.netResult.now) < 1;
  const monthly = `<table class="months${a.months.length > 14 ? '' : ' short'}"><thead><tr><th scope="col">Mois</th><th scope="col">Chiffre d’affaires</th><th scope="col">Résultat</th></tr></thead><tbody>${a.months.map(m => `<tr><th scope="row">${esc(monthYear(m.month).replace(/^./, c => c.toUpperCase()))}</th><td>${euro(m.revenue)}</td><td>${euro(m.result)}</td></tr>`).join('')}${whole ? `<tr class="total"><th scope="row">Total</th><td>${euro(s.revenue.now)}</td><td>${euro(s.netResult.now)}</td></tr>` : ''}</tbody></table>`;

  const lines = LINES.filter(([k]) => Math.round(s[k].now) || Math.round(s[k].before ?? 0) || k === 'netResult' || k === 'revenue');
  const statement = `<table${compared ? ' class="compare"' : ''}><thead><tr><th scope="col"></th><th scope="col">${compared ? `Cette année<small>au ${slashes(to)}</small>` : 'Montant'}</th>${compared ? `<th scope="col">Un an plus tôt<small>au ${slashes(a.comparedWith.to)}</small></th><th scope="col">Écart</th>` : ''}</tr></thead><tbody>${lines.map(([k, label, hint, strong]) => `<tr${k === 'netResult' ? ' class="total"' : strong ? ' class="strong"' : ''}><th scope="row">${label}${hint ? `<small>${hint}</small>` : ''}</th><td>${euro(s[k].now)}</td>${compared ? `<td class="muted">${euro(s[k].before)}</td><td>${signed(s[k].change)}</td>` : ''}</tr>`).join('')}</tbody></table>`;

  const top = showCustomers === false ? [] : a.customers.top.filter(c => c.billed > 0), most = Math.max(...top.map(c => c.billed));
  const who = `<table class="who"><thead><tr><th scope="col">Client</th><th class="b"></th><th scope="col">Facturé TTC</th><th scope="col">Part</th></tr></thead><tbody>${top.map(c => `<tr><th scope="row">${esc(clean(c.name) || 'Client sans nom')}</th><td class="b"><i style="width:${((c.billed / most) * 100).toFixed(1)}%"></i></td><td>${euro(c.billed)}</td><td class="muted">${percent(c.share, false)}</td></tr>`).join('')}</tbody></table>`;

  // Past two years of costs the figure only says that the company has few costs, a property company for instance.
  const cover = a.ratios?.monthsOfCostsCoveredByCash, row = (label, value, hint) => `<tr><th scope="row">${label}${hint ? `<small>${hint}</small>` : ''}</th><td>${euro(value)}</td></tr>`;
  const position = `<table class="plain"><tbody>${row('Banque et caisse', p.cash, p.cash < 0 ? 'Solde négatif : compte à découvert' : cover >= 0.1 && cover <= 24 ? `De quoi couvrir environ ${cover.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} mois de charges` : '')}${row('Vos clients vous doivent', p.customersOwe)}${row('Vous devez à vos fournisseurs', p.owedToSuppliers)}${p.bankLoans > 0 ? row('Vous devez sur vos emprunts', p.bankLoans) : ''}</tbody></table>`;

  return `<!doctype html>
<html lang="fr"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(client)} : point d’activité au ${slashes(to)}</title>
<style>
${style({ accent, accentText: color ? readable(color, 4.5) : INK, negative: reddish(accent) ? GREY : RED, foot: `${cut(client, 60)} · Point d’activité au ${slashes(to)}` })}
</style></head><body><main>
<div class="firm">${logo ? `<img src="${logo}" alt="${esc(by || 'Logo du cabinet')}">` : by ? `<b>${esc(by)}</b>` : ''}<span>Point d’activité</span></div>
<div class="title"><h1${[...client].length > 38 ? ' class="long"' : ''}>${esc(client)}</h1><p>${period}${compared ? ', comparé à la même période un an plus tôt' : ''}. Situation provisoire.</p></div>
<dl class="figures${wide ? ' wide' : ''}">${figures.map(([label, value, note]) => `<div><dt>${label}</dt><dd class="n">${euro(value)}</dd><dd class="c">${note}</dd></div>`).join('')}</dl>
${letter.length ? section(by ? 'Le mot de votre cabinet' : 'En bref', '', letter.map(t => `<p>${esc(t)}</p>`).join(''), 'letter') : ''}
${keep.length ? section('À retenir', '', items(keep, 'points')) : ''}
${a.months.length > 1 ? section('Mois par mois', silence(a.months), drawn.map(([k, title]) => columns(a.months, k, title)).join('') + monthly, drawn.length && fill > 40 && fill < 145 ? 'page' : '') : ''}
${section('Du chiffre d’affaires au résultat', 'Ce qui reste à chaque étape, une fois les charges retirées.', statement, 'keep')}
${top.length ? section('Vos principaux clients', 'Montants facturés toutes taxes comprises. La part est calculée sur les clients suivis nommément.', who, 'keep') : ''}
${section('Ce que vous avez, ce que vous devez', `Au ${longDate(to)}. Les dettes fiscales et sociales n’y figurent pas.`, position, 'keep')}
${ask.length ? section('Questions pour notre rendez-vous', '', items(ask, 'ask'), 'keep') : ''}
<footer>${by ? `Établi par ${esc(by)} le ${slashes(madeOn)}` : `Établi le ${slashes(madeOn)}`}, à partir de la comptabilité arrêtée au ${slashes(to)}. Situation provisoire, sans valeur de comptes annuels.</footer>
</main><div id="tip" hidden><b></b><span></span></div>
<script>${TIP}</script>
</body></html>
`;
}
