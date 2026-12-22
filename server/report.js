// The page a firm hands to its client: one self-contained HTML file, in French, that prints cleanly. The figures and
// charts come from analyse(); the model only writes the message, the points and the questions.
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const euro = n => `${Math.round(n).toLocaleString('fr-FR')} €`.replace(/-/g, '−');
const short = n => (Math.abs(n) >= 1e6 ? `${(n / 1e6).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} M€` : Math.abs(n) >= 1e4 ? `${Math.round(n / 1e3).toLocaleString('fr-FR')} k€` : euro(n)).replace(/-/g, '−');
const percent = n => `${n > 0 ? '+' : ''}${n.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %`.replace(/-/g, '−');
const MONTHS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
const monthName = m => MONTHS[Number(m.slice(5, 7)) - 1];
const frDate = d => d.split('-').reverse().join('/');

/** Round axis steps that cover the values, zero included. */
function ticks(low, high) {
  const span = Math.max(high, 0) - Math.min(low, 0) || 1, raw = span / 4, unit = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 5, 10].map(k => k * unit).find(s => s >= raw);
  const out = [];
  for (let v = Math.floor(Math.min(low, 0) / step) * step; v < Math.max(high, 0) + step; v += step) out.push(v);
  return out;
}

function columns(rows, key, title, signed) {
  const W = 760, H = signed ? 250 : 230, left = 62, top = 22, bottom = signed ? 48 : 28, values = rows.map(r => r[key]), axis = ticks(Math.min(...values), Math.max(...values)), low = axis[0], high = axis.at(-1);
  const y = v => top + (H - top - bottom) * (1 - (v - low) / (high - low)), band = (W - left) / rows.length, w = Math.min(24, band * 0.6);
  const best = values.indexOf(Math.max(...values)), worst = signed && Math.min(...values) < 0 ? values.indexOf(Math.min(...values)) : -1;
  const bars = rows.map((r, i) => {
    const v = r[key], x = left + band * i + (band - w) / 2, a = y(0), b = y(v), up = v >= 0, h = Math.abs(a - b), k = Math.min(4, h, w / 2);
    // Rounded at the data end only, square on the baseline.
    const d = up ? `M${x},${a}V${b + k}Q${x},${b} ${x + k},${b}H${x + w - k}Q${x + w},${b} ${x + w},${b + k}V${a}Z` : `M${x},${a}V${b - k}Q${x},${b} ${x + k},${b}H${x + w - k}Q${x + w},${b} ${x + w},${b - k}V${a}Z`;
    const label = i === best || i === worst ? `<text class="v" x="${x + w / 2}" y="${up ? b - 6 : b + 15}" text-anchor="middle">${esc(short(v))}</text>` : '';
    return `<g class="hit" tabindex="0" data-tip="${esc(euro(v))}" data-sub="${esc(`${monthName(r.month)} ${r.month.slice(0, 4)}`)}"><rect x="${left + band * i}" y="${top}" width="${band}" height="${H - top - bottom}" fill="transparent"/>${h > 0.2 ? `<path d="${d}" fill="var(${up ? '--blue' : '--red'})"/>` : ''}${label}</g><text class="t" x="${x + w / 2}" y="${H - 8}" text-anchor="middle">${monthName(r.month)}</text>`;
  }).join('');
  const grid = axis.map(v => `<line x1="${left}" x2="${W}" y1="${y(v)}" y2="${y(v)}" stroke="var(${v === 0 ? '--axis' : '--grid'})"/><text class="t" x="${left - 8}" y="${y(v) + 4}" text-anchor="end">${esc(short(v))}</text>`).join('');
  return `<figure><figcaption>${esc(title)}</figcaption><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}">${grid}${bars}</svg></figure>`;
}

const LINES = [['revenue', 'Chiffre d’affaires'], ['valueAdded', 'Valeur ajoutée'], ['payroll', 'Charges de personnel'], ['ebitda', 'Excédent brut d’exploitation'], ['operatingResult', 'Résultat d’exploitation'], ['financialResult', 'Résultat financier'], ['assetDisposals', 'Cessions d’immobilisations'], ['exceptionalResult', 'Résultat exceptionnel'], ['incomeTaxAndProfitSharing', 'Impôt et participation'], ['netResult', 'Résultat net']];

export function renderReport(a, { clientName, firmName, message = [], points = [], questions = [], showCustomers = true, madeOn }) {
  const s = a.incomeStatement, compared = Boolean(a.comparedWith);
  const tile = (label, value, line) => `<div class="tile"><span>${esc(label)}</span><strong>${esc(euro(value))}</strong><small>${line && compared && line.percent !== null ? `${esc(percent(line.percent))} sur un an` : '&nbsp;'}</small></div>`;
  const list = (title, items) => (items.length ? `<section><h2>${esc(title)}</h2><ul>${items.map(i => `<li>${esc(i)}</li>`).join('')}</ul></section>` : '');
  const top = a.customers.top.filter(c => c.billed > 0), max = Math.max(1, ...top.map(c => c.billed));
  const rows = LINES.filter(([k]) => s[k].now || s[k].before || k === 'netResult');
  return `<!doctype html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(clientName)} : point d’activité au ${frDate(a.period.to)}</title>
<style>
:root{--blue:#257de0;--red:#ec4647;--ink:#191919;--soft:#5f6470;--grid:#e9ebef;--axis:#b9bec8;--line:#dfe2e8;--wash:#f5f7fa;color-scheme:light}
*{box-sizing:border-box}body{margin:0;background:#fff;color:var(--ink);font:16px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:820px;margin:0 auto;padding:48px 20px 64px}header{border-bottom:3px solid var(--ink);padding-bottom:18px;margin-bottom:28px}
h1{font-size:32px;line-height:1.15;margin:4px 0 6px;text-wrap:balance}h2{font-size:19px;margin:0 0 12px}p{margin:0 0 12px;max-width:68ch}.soft,small,figcaption{color:var(--soft)}
section{margin:36px 0 0}.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px}.tile{background:var(--wash);border-radius:10px;padding:14px 16px;display:flex;flex-direction:column}
.tile span{font-size:14px;color:var(--soft)}.tile strong{margin-top:auto;font-size:24px;font-variant-numeric:tabular-nums;white-space:nowrap}.tile small{font-size:13px}
figure{margin:0 0 22px}figcaption{font-size:14px;margin-bottom:6px}svg{width:100%;height:auto;display:block}svg text{font:12px system-ui,-apple-system,"Segoe UI",sans-serif}.t{fill:var(--soft)}.v{fill:var(--ink);font-weight:600}
.hit{outline:none}.hit:hover path,.hit:focus path{opacity:.78}.scroll{overflow-x:auto}table{width:100%;border-collapse:collapse;font-size:15px}th,td{padding:8px 10px;border-bottom:1px solid var(--line);text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
th:first-child,td:first-child{text-align:left;white-space:normal;padding-left:0}thead th{font-size:13px;color:var(--soft);font-weight:500}tr.total td{font-weight:700}
.bar{display:grid;grid-template-columns:minmax(0,190px) minmax(0,1fr) 110px;gap:12px;align-items:center;margin:8px 0;font-size:15px}.bar i{display:block;height:16px;background:var(--blue);border-radius:0 4px 4px 0}.bar b{font-weight:500;text-align:right;font-variant-numeric:tabular-nums}
ul{margin:0;padding-left:20px}li{margin:6px 0;max-width:68ch}details{margin-top:4px}summary{cursor:pointer;color:var(--soft);font-size:14px}footer{margin-top:44px;padding-top:14px;border-top:1px solid var(--line);font-size:13px;color:var(--soft)}
#tip{position:fixed;pointer-events:none;background:#191919;color:#fff;border-radius:6px;padding:6px 10px;font-size:13px;line-height:1.35}#tip b{display:block;font-size:15px}[hidden]{display:none!important}
@media print{main{padding:0;max-width:none}figure,.tile,tr,.bar,li{break-inside:avoid}h2,figcaption{break-after:avoid}section{margin-top:26px}details,#tip{display:none}*{print-color-adjust:exact;-webkit-print-color-adjust:exact}}
</style></head><body><main>
<header>${firmName ? `<div class="soft">${esc(firmName)}</div>` : ''}<h1>${esc(clientName)}</h1><div class="soft">Point d’activité du ${frDate(a.period.from)} au ${frDate(a.period.to)}${compared ? `, comparé à la même période de l’exercice précédent` : ''}</div></header>
${message.map(p => `<p>${esc(p)}</p>`).join('')}
<section class="tiles">${tile('Chiffre d’affaires', s.revenue.now, s.revenue)}${tile('Excédent brut d’exploitation', s.ebitda.now, s.ebitda)}${tile('Résultat net', s.netResult.now, s.netResult)}${tile('Banque et caisse', a.position.cash)}</section>
${list('À retenir', points)}
<section><h2>Mois par mois</h2>${columns(a.months, 'revenue', 'Chiffre d’affaires hors taxes', false)}${columns(a.months, 'result', 'Résultat', true)}
<details><summary>Voir les chiffres</summary><div class="scroll"><table><thead><tr><th>Mois</th><th>Chiffre d’affaires</th><th>Résultat</th></tr></thead><tbody>${a.months.map(m => `<tr><td>${monthName(m.month)} ${m.month.slice(0, 4)}</td><td>${euro(m.revenue)}</td><td>${euro(m.result)}</td></tr>`).join('')}</tbody></table></div></details></section>
<section><h2>Du chiffre d’affaires au résultat</h2><div class="scroll"><table><thead><tr><th></th><th>Cette année</th>${compared ? '<th>Année précédente</th><th>Écart</th>' : ''}</tr></thead><tbody>${rows.map(([k, name]) => `<tr${k === 'netResult' ? ' class="total"' : ''}><td>${name}</td><td>${euro(s[k].now)}</td>${compared ? `<td>${euro(s[k].before)}</td><td>${euro(s[k].change)}</td>` : ''}</tr>`).join('')}</tbody></table></div></section>
${showCustomers && top.length ? `<section><h2>Vos principaux clients</h2>${top.map(c => `<div class="bar"><span>${esc(c.name)}</span><i style="width:${Math.max(1, (c.billed / max) * 100).toFixed(1)}%"></i><b>${euro(c.billed)}</b></div>`).join('')}<small>Montants facturés toutes taxes comprises, clients suivis nommément.</small></section>` : ''}
<section><h2>Ce que vous avez, ce que vous devez</h2><div class="scroll"><table><tbody><tr><td>Banque et caisse</td><td>${euro(a.position.cash)}</td></tr><tr><td>Vos clients vous doivent</td><td>${euro(a.position.customersOwe)}</td></tr><tr><td>Vous devez à vos fournisseurs</td><td>${euro(a.position.owedToSuppliers)}</td></tr></tbody></table></div></section>
${list('Questions pour notre rendez-vous', questions)}
<footer>Chiffres tirés de la comptabilité au ${frDate(a.period.to)}, établis le ${frDate(madeOn)}. Situation provisoire, sans valeur de comptes annuels.</footer>
</main><div id="tip" hidden><b></b><span></span></div>
<script>const t=document.getElementById('tip');for(const g of document.querySelectorAll('.hit')){const s=()=>{t.children[0].textContent=g.dataset.tip;t.children[1].textContent=g.dataset.sub;t.hidden=false;const r=g.getBoundingClientRect();t.style.left=Math.max(8,Math.min(innerWidth-t.offsetWidth-8,r.left+r.width/2-t.offsetWidth/2))+'px';t.style.top=Math.max(8,r.top-t.offsetHeight-4)+'px'};const h=()=>{t.hidden=true};g.addEventListener('pointerenter',s);g.addEventListener('pointerleave',h);g.addEventListener('focus',s);g.addEventListener('blur',h)}</script>
</body></html>
`;
}
