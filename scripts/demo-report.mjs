// Renders the client report with made-up figures, for the picture of the README: node scripts/demo-report.mjs out.html
import { writeFileSync } from 'node:fs';
import { renderReport } from '../server/report.js';

const line = (now, before) => ({ now, before, change: now - before, percent: Math.round(((now - before) / Math.abs(before)) * 1000) / 10 });
const revenue = [38200, 36900, 41800, 43100, 45600, 44200, 39800, 21400, 46900, 49300, 51200], result = [2100, 900, 3900, 4400, 5200, 4100, 1200, -7800, 5600, 6900, 7700];
const total = l => l.reduce((a, b) => a + b, 0);
const html = renderReport({
  period: { from: '2026-01-01', to: '2026-11-30' }, comparedWith: {},
  incomeStatement: { revenue: line(total(revenue), 421300), valueAdded: line(247600, 231900), payroll: line(181200, 169800), ebitda: line(58700, 55400), operatingResult: line(43900, 41200), financialResult: line(-2400, -2900), assetDisposals: line(0, 0.0001), exceptionalResult: line(0, 0.0001), incomeTaxAndProfitSharing: line(7300, 6500), netResult: line(total(result), 31800) },
  months: revenue.map((r, i) => ({ month: `2026-${String(i + 1).padStart(2, '0')}`, revenue: r, result: result[i] })),
  position: { cash: 64300, customersOwe: 28700, owedToSuppliers: 31900 },
  customers: { top: [{ name: 'Hôtel des Tilleuls', billed: 61200 }, { name: 'Traiteur Marceau', billed: 48900 }, { name: 'École Saint-Exupéry', billed: 27400 }, { name: 'Café du Port', billed: 19800 }] },
}, {
  clientName: 'Boulangerie Exemple', firmName: 'Cabinet Exemple', madeOn: '2026-12-22',
  message: ['Une bonne année : les ventes progressent de 8,8 % et le résultat suit. Le mois d’août reste le point faible.'],
  points: ['Octobre et novembre sont vos deux meilleurs mois.', 'Le mois d’août vous coûte 7 800 €, surtout en salaires.', 'Vos deux premiers clients représentent une part importante des ventes en compte.'],
  questions: ['Fermez-vous deux semaines en août l’an prochain ?', 'Le contrat avec l’Hôtel des Tilleuls est-il reconduit ?'],
});
writeFileSync(process.argv[2], html.replace(/<tr><td>(Cessions|Résultat exceptionnel).*?<\/tr>/g, ''));
