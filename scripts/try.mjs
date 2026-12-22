// Tries the server on a real client file, through the MCP protocol. Access comes from the environment (ACD_URL, ACD_API_KEY…).
//   node scripts/try.mjs                              a tour of the reading tools
//   node scripts/try.mjs ledger '{"account":"512"}'   one tool
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const client = new Client({ name: 'try', version: '1' });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [fileURLToPath(new URL('../server/index.js', import.meta.url))], env: process.env }));
const tour = [['list_client_files', {}], ['fiscal_years', {}], ['key_figures', {}], ['trial_balance', { accounts: '6' }], ['ledger', { account: '6', limit: 2 }], ['open_invoices', { ledger: 'customers' }], ['open_invoices', { ledger: 'suppliers' }], ['possible_duplicates', {}], ['vat_returns', {}], ['search_operations', { search: 'documents' }], ['read_operation', { operation: 'GET /v1/compta/journal' }]];
for (const [name, args] of process.argv[2] ? [[process.argv[2], JSON.parse(process.argv[3] ?? '{}')]] : tour) {
  const start = Date.now(), r = await client.callTool({ name, arguments: args }), text = r.content[0].text;
  console.log(`\n${r.isError ? 'ERROR ' : ''}${name} ${JSON.stringify(args).slice(0, 200)} (${Date.now() - start} ms, ${text.length} characters)\n${text.slice(0, Number(process.env.SHOW ?? 500))}`);
}
await client.close();
