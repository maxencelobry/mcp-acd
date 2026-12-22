// Builds server/catalog.json from the OpenAPI files an i-Suite Expert server publishes at
// {base}/api/swagger/v1/swagger.json and v2/swagger.json:
//   node scripts/build-catalog.mjs v1.json v2.json
// Only facts are kept (paths, parameter names, field names and types). The labels below are ours.
import { readFileSync, writeFileSync } from 'node:fs';

const LABELS = {
  'GET /v1/sessions/dossier': 'Current client file (dossier)',
  'POST /v1/compta/balance/clients': 'Trial balance, customers', 'POST /v1/compta/balance/generaux': 'Trial balance, general accounts', 'POST /v1/compta/balance/fournisseurs': 'Trial balance, suppliers',
  'POST /v1/compta/cerfatva': 'VAT return forms (cerfa), box by box', 'GET /v1/compta/declarations/tva': 'VAT returns with amounts',
  'GET /v1/compta/comptes/clients': 'Customer accounts', 'GET /v1/compta/comptes/fournisseurs': 'Supplier accounts', 'GET /v1/compta/comptes/generaux': 'General accounts', 'GET /v1/compta/comptes/collectifs': 'Control accounts',
  'POST /v1/compta/comptes/generaux': 'Create a general account', 'POST /v1/compta/comptes/client': 'Create a customer account', 'POST /v1/compta/comptes/fournisseur': 'Create a supplier account',
  'GET /v1/compta/cycles': 'Review cycles', 'GET /v1/compta/dossier': 'Accounting settings of the client file',
  'POST /v1/compta/ecriture': 'Create an accounting entry', 'POST /v1/compta/ecritures': 'Create accounting entries in a batch', 'POST /v1/compta/ecriture/lettrage': 'Letter (match) entry lines', 'GET /v1/compta/ecriture/supprimees': 'Deleted entries',
  'POST /v1/compta/encours/clients': 'Outstanding customer balances', 'POST /v1/compta/encours/fournisseurs': 'Outstanding supplier balances',
  'GET /v1/compta/exercices': 'Fiscal years (dates)', 'POST /v1/compta/fec': 'FEC export (tax audit file)',
  'POST /v1/compta/grandlivre': 'General ledger, all accounts', 'POST /v1/compta/grandlivre/clients': 'Ledger, customers', 'POST /v1/compta/grandlivre/fournisseurs': 'Ledger, suppliers', 'POST /v1/compta/grandlivre/generaux': 'Ledger, general accounts',
  'GET /v1/compta/journal': 'Journals', 'POST /v1/compta/journal': 'Create a journal',
  'GET /v1/compta/paramètres/codesTVA': 'VAT codes', 'GET /v1/compta/paramètres/comptesperiodiques': 'Accounts with accrued or deferred periods', 'GET /v1/compta/paramètres/analytique': 'Cost accounting sections (analytique)', 'POST /v1/compta/paramètres/analytique': 'Create a cost accounting section', 'GET /v1/compta/paramètres/quantite': 'Quantity units',
  'GET /v1/compta/devise': 'Currencies', 'GET /v1/compta/planClassementEcriture/{codeJournal}': 'Document folder used by a journal', 'POST /v1/compta/tiers': 'Create a third party (tiers)', 'GET /v1/compta/tiers': 'Third parties (tiers) with address and SIRET',
  'POST /v2/compta/grandlivre': 'General ledger, all accounts, exact dates', 'POST /v2/compta/grandlivre/clients': 'Ledger, customers, exact dates', 'POST /v2/compta/grandlivre/fournisseurs': 'Ledger, suppliers, exact dates', 'POST /v2/compta/grandlivre/generaux': 'Ledger, general accounts, exact dates',
  'GET /v2/compta/parametres/codesTVA': 'VAT codes', 'GET /v2/compta/parametres/comptesperiodiques': 'Accounts with accrued or deferred periods', 'GET /v2/compta/parametres/analytique': 'Cost accounting sections (analytique)', 'POST /v2/compta/parametres/analytique': 'Create a cost accounting section', 'GET /v2/compta/parametres/quantite': 'Quantity units', 'POST /v2/compta/tiers': 'Create a third party (tiers)', 'GET /v2/compta/tiers': 'Third parties (tiers) with address and SIRET',
  'GET /v1/correspondants/{id}': 'Contact by id', 'PATCH /v1/correspondants/{id}': 'Update a contact by id', 'DELETE /v1/correspondants/{id}': 'Delete a contact by id', 'GET /v1/correspondants/{code}': 'Contact by code', 'PATCH /v1/correspondants/{code}': 'Update a contact by code', 'DELETE /v1/correspondants/{code}': 'Delete a contact by code', 'POST /v1/correspondants/filtrer': 'Search contacts',
  'GET /v1/dossiers': 'Client files open to this access', 'POST /v1/dossiers': 'Create a client file', 'POST /v1/dossiers/filtrer': 'Search client files', 'GET /v1/dossiers/{code}': 'Client file details', 'PATCH /v1/dossiers/{code}': 'Update a client file',
  'PUT /v1/dossiers/{code}/facturation/{codeDossier}': 'Set the billing address of a client file', 'PUT /v1/dossiers/{code}/facturation': 'Update billing details', 'DELETE /v1/dossiers/{code}/facturation': 'Delete billing details',
  'GET /v1/dossiers/{code}/infosplus': 'Custom fields', 'PATCH /v1/dossiers/{code}/infosplus': 'Update custom fields', 'GET /v1/dossiers/{code}/chiffres-cles': 'Key figures stored by ACD', 'GET /v1/dossiers/{code}/collaborateurs': 'Staff assigned to a client file', 'PATCH /v1/dossiers/{code}/collaborateurs': 'Assign staff to a client file',
  'GET /v1/dossiers/{code}/correspondants': 'Contacts of a client file', 'POST /v1/dossiers/{code}/correspondants': 'Create a contact on a client file', 'POST /v1/dossiers/{code}/correspondants/{idCorrespondant}': 'Link a contact by id', 'DELETE /v1/dossiers/{code}/correspondants/{idCorrespondant}': 'Unlink a contact by id', 'POST /v1/dossiers/{code}/correspondants/{codeCorrespondant}': 'Link a contact by code', 'DELETE /v1/dossiers/{code}/correspondants/{codeCorrespondant}': 'Unlink a contact by code',
  'GET /v1/dossiers/{code}/relations': 'Relations: officers, shareholders, banks', 'POST /v1/dossiers/{code}/relations/dossiers/{codeDossier}': 'Add a relation to a client file', 'POST /v1/dossiers/{code}/relations/associe/dossiers/{codeDossier}': 'Add a shareholder relation to a client file',
  'POST /v1/dossiers/{code}/relations/correspondants/{idCorrespondant}': 'Add a relation to a contact by id', 'POST /v1/dossiers/{code}/relations/associe/correspondants/{idCorrespondant}': 'Add a shareholder relation to a contact by id', 'POST /v1/dossiers/{code}/relations/correspondants/{codeCorrespondant}': 'Add a relation to a contact by code', 'POST /v1/dossiers/{code}/relations/associe/correspondants/{codeCorrespondant}': 'Add a shareholder relation to a contact by code',
  'POST /v1/dossiers/{code}/relations/banque/dossiers/{codeDossier}': 'Add a bank relation to a bank file', 'POST /v1/dossiers/{code}/relations/banque/propre-au-dossier': 'Add a bank of its own to a client file', 'DELETE /v1/relations/{id}': 'Delete a relation', 'GET /v1/relations/types': 'Relation types',
  'GET /v2/dossiers': 'Client files open to this access, paged', 'POST /v2/dossiers/filtrer': 'Search client files, paged',
  'GET /v1/exercices': 'Fiscal years of the practice management file', 'POST /v1/exercices': 'Add a fiscal year', 'PUT /v1/exercices': 'Replace a fiscal year', 'GET /v1/exercices/{code}': 'Fiscal year by code', 'PATCH /v1/exercices/{code}': 'Update a fiscal year',
  'POST /v1/panieres/documents': 'Upload a document to an inbox tray (panière)', 'DELETE /v1/panieres/documents': 'Delete tray documents', 'GET /v1/panieres/documents': 'Documents in the inbox trays', 'GET /v1/panieres/documents/{id}': 'Tray document details', 'GET /v1/panieres/documents/{id}/fichier': 'Download a tray document', 'PATCH /v1/panieres/documents/{id}/reserver': 'Reserve a tray document', 'PATCH /v1/panieres/documents/{id}/liberer': 'Release a tray document', 'POST /v1/panieres/documents/{id}/transferer': 'Move a tray document to the document store',
  'GET /v1/panieres/types': 'Inbox tray types', 'GET /v1/panieres/types/{id}': 'Documents of one tray', 'GET /v1/panieres/types/nombre': 'Number of documents per tray', 'GET /v1/panieres/documents/{id}/ocr': 'OCR status of a tray document', 'GET /v1/panieres/documents/{id}/ocr/facture': 'Invoice data read by OCR (old)', 'GET /v2/panieres/documents/{id}/lad/facture': 'Invoice data read by OCR',
  'GET /v1/ged/arborescence': 'Document store (GED) folders', 'GET /v1/ged/criteres': 'Document store criteria', 'GET /v1/ged/documents/criteres/{code}': 'Values of a document criterion', 'GET /v1/ged/documents/{id}': 'Document details', 'GET /v1/ged/documents/{id}/fichier': 'Download a document', 'PUT /v1/ged/documents/{id}/fichier': 'Replace the file of a document', 'GET /v1/ged/documents/{id}/apercu': 'Preview a document', 'POST /v1/ged/documents/filtrer': 'Search documents', 'POST /v1/ged/documents': 'Upload a document', 'DELETE /v1/ged/documents': 'Delete documents', 'POST /v1/ged/documents/emails': 'Store an e-mail', 'PATCH /v1/ged/documents/{id}/liberer': 'Release a reserved document',
  'GET /v1/Paie/Etablissements': 'Payroll establishments', 'POST /v1/Paie/FichiersDsn': 'Search DSN payroll files', 'GET /v1/Paie/FichiersDsn/{id}': 'Download a DSN payroll file',
  'POST /v1/factures': 'Invoices issued by the firm', 'GET /v1/missions': 'Engagements (missions)', 'POST /v1/missions': 'Add an engagement', 'PUT /v1/missions': 'Replace an engagement', 'POST /v1/missions/modele': 'Add an engagement from a template', 'GET /v1/missions/{id}': 'Engagement details', 'PATCH /v1/missions/{id}': 'Update an engagement', 'POST /v1/missions/filtrer': 'Search engagements', 'GET /v1/missions/{id}/prestations': 'Services of an engagement',
  'POST /v1/plannings/filtrer': 'Search schedules', 'GET /v1/plannings/feries/cabinet/{code}': 'Public holidays of an office', 'GET /v1/prestations': 'Services (prestations)', 'GET /v1/activites': 'Business activities', 'GET /v1/cabinets': 'Offices', 'GET /v1/collaborateurs': 'Staff', 'GET /v1/collaborateurs/{code}': 'Staff member', 'GET /v1/formes_juridiques': 'Legal forms', 'GET /v1/genres': 'File kinds', 'GET /v1/titres': 'Titles', 'GET /v1/utilisateurs': 'Users of the client file',
};
// Left out on purpose: anything that logs in, makes, renews or deletes a key, or opens access to someone; private links;
// ACD's payroll archiving webhooks; and the entry-with-attachment form, whose nested fields we could not prove.
const LEFT_OUT = /authentification|^POST \/v\d\/sessions|docavie|\/public\/|^POST \/v1\/utilisateurs|iCalendar|^POST \/v2\/compta\/ecriture$/;
const READING_POST = /\/(balance|grandlivre|encours)(\/|$)|cerfatva|\/fec$|\/filtrer$|\/factures$|FichiersDsn$/;

const docs = process.argv.slice(2, 4).map(f => JSON.parse(readFileSync(f, 'utf8')));
const catalog = {}, unlabelled = [], seen = new Set();
for (const d of docs) {
  const shape = (s, depth = 0, path = []) => {
    if (!s) return 'any';
    if (s.$ref) { const n = s.$ref.split('/').pop(); return path.includes(n) || depth > 4 ? 'object' : shape(d.components.schemas[n], depth, [...path, n]); }
    if (s.allOf) return shape(s.allOf[0], depth, path);
    if (s.enum) return s.enum.join(' | ');
    if (s.type === 'array') return [shape(s.items, depth + 1, path)];
    if (s.properties) return Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k + (s.required?.includes(k) ? '*' : ''), shape(v, depth + 1, path)]));
    return (s.format === 'date-time' ? 'date-time' : s.format === 'binary' ? 'file' : s.type ?? 'any') + (s.maxLength ? ` (max ${s.maxLength})` : '');
  };
  for (const [path, methods] of Object.entries(d.paths)) for (const [m, o] of Object.entries(methods)) {
    const id = `${m.toUpperCase()} ${path}`;
    if (LEFT_OUT.test(id)) { console.log('left out', id); continue; }
    seen.add(id);
    if (!LABELS[id]) unlabelled.push(id);
    const query = (o.parameters ?? []).filter(p => p.in === 'query' && !/^(uuid|apikey)$/i.test(p.name)).map(p => p.name + (p.required ? '*' : ''));
    const [type, content] = Object.entries(o.requestBody?.content ?? {})[0] ?? [];
    catalog[id] = { label: LABELS[id] ?? '', write: !(m === 'get' || (m === 'post' && READING_POST.test(path))), ...(query.length ? { query } : {}), ...(content ? { body: shape(content.schema) } : {}), ...(/multipart/.test(type ?? '') ? { form: true } : {}), ...(o.deprecated ? { deprecated: true } : {}) };
  }
}
if (unlabelled.length) { console.error('No label for:\n' + unlabelled.join('\n')); process.exitCode = 1; }
const stale = Object.keys(LABELS).filter(k => !seen.has(k));
if (stale.length) { console.error('Label without an operation:\n' + stale.join('\n')); process.exitCode = 1; }
writeFileSync(new URL('../server/catalog.json', import.meta.url), '{\n' + Object.entries(catalog).map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(',\n') + '\n}\n');
const all = Object.values(catalog);
console.log(`${all.length} operations: ${all.filter(o => !o.write).length} read, ${all.filter(o => o.write).length} write`);
