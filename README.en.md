# mcp-acd

An unofficial [MCP](https://modelcontextprotocol.io) server for ACD (i-Suite Expert), the French accounting suite. It lets an AI assistant analyse a client file, look for anomalies, write the client's report and, if you allow it, book entries.

*[Version française](README.md)*

> **Independent project**, not made, reviewed or supported by ACD.

![A client report made by mcp-acd, with made-up data](docs/report.png)

## Tools

The figures are worked out by the server, not by the model, so a small model gets the same numbers as a large one and only has to explain them.

| Tool | What it does |
|---|---|
| `analyse_client` | Income statement down to net result against the same months last year, month by month, cash, debts, ratios, main customers, expenses that moved |
| `review_file` | 15 checks an accountant makes before closing, ranked, with evidence |
| `scan_portfolio` | Which client files need a call (needs an API user) |
| `create_client_report` | A printable report in French, with charts (HTML) |
| `list_client_files`, `fiscal_years` | Find a client file and its fiscal years |
| `key_figures` | Revenue, expenses, net result, cash over several years |
| `trial_balance`, `ledger` | Balances and entry lines |
| `compare_periods` | Which accounts moved between two periods, and the entries behind it |
| `open_invoices` | Unpaid customer or supplier invoices, with ageing |
| `possible_duplicates` | Supplier invoices perhaps booked twice |
| `vat_returns` | VAT returns with their amounts |
| `export_fec`, `download_file` | Save the FEC or a document in the exchange folder |
| `create_entries`, `letter_lines`, `create_account` | Write, after a checked preview |
| `search_operations`, `read_operation`, `write_operation` | The rest of the API: 142 operations (89 read, 53 write) |

Seven ready-made questions, in French, show in clients that support MCP prompts.

## Setup

**Claude Desktop**: open the `.mcpb` file from the [releases](https://github.com/maxencelobry/mcp-acd/releases) and fill in the settings.

**Any other client that can start a local (stdio) MCP server**, Node 20 or later. ChatGPT in the browser needs a remote server, so it does not work with this version.

```sh
git clone https://github.com/maxencelobry/mcp-acd.git
cd mcp-acd
npm install
```

```json
{
  "mcpServers": {
    "acd": {
      "command": "node",
      "args": ["/path/to/mcp-acd/server/index.js"],
      "env": { "ACD_URL": "https://isuite.your-firm.fr/cnx1225", "ACD_API_KEY": "…" }
    }
  }
}
```

| Variable | Meaning |
|---|---|
| `ACD_URL` | Server address with the connection reference (CNX). Required, https only |
| `ACD_API_KEY` | API key: opens one client file (i-Suite 25.29 or later) |
| `ACD_USER`, `ACD_PASSWORD` | API user: opens every client file it was given. Used when there is no key |
| `ACD_WRITE` | `true` to allow writing. Off by default |
| `ACD_FOLDER` | The only folder files are read from and saved to |

## Optional skill

[`skill/acd-comptabilite`](skill/acd-comptabilite/SKILL.md) is a short skill for Claude: which tool to use first, how to answer, what never to do. It is only loaded when a question calls for it. The server works without it.

## How it stays safe

- **Closed list.** Only the operations of [`server/catalog.json`](server/catalog.json) can be called, each marked read or write. Logging in elsewhere, creating or deleting API keys, and giving users access are left out.
- **Writing is off by default**, and checked in the HTTP client itself.
- **Two steps.** A write returns a preview and a code. The code serves once, and only for the exact values previewed. The model holds that code, so it is a safeguard against mistakes, not a proof that a person agreed: keep your client's approval prompt on for writing tools.
- **No blind retry.** A read is retried; a write that got no answer is not, since it may have gone through.
- **Read back.** Entries that carry a piece number are looked up in the ledger after being written.
- **One folder.** Files outside the exchange folder cannot be read, sent or overwritten.

What the tools return is sent to the AI provider behind your MCP client. ACD's API cannot delete an entry.

## What was tested

Version 0.1.0 was tried on a fictitious file of the ACD sandbox with an API key: analysis, review, report, creating entries, lettering, creating an account, uploading a document, exporting the FEC. Only Claude was used while building it, not other assistants. The API user login, the portfolio scan over several files and document downloads are only covered by the offline tests so far, not by a real server. Most of the operations reached through `read_operation` and `write_operation` have not been tried one by one.

## Development

```sh
npm test        # offline, against a fake ACD server
npm run pack    # builds mcp-acd.mcpb
node scripts/try.mjs    # a tour of the reading tools on a real file (settings from the environment)
```

| File | Role |
|---|---|
| `server/acd.js` | HTTP client: access, session, queue, retries, closed list |
| `server/accounting.js` | Figures worked out from balances and ledgers |
| `server/analysis.js` | Financial analysis, review, portfolio scan |
| `server/report.js` | The client report page |
| `server/writing.js` | Checks, previews and writes |
| `server/files.js` | Exchange folder |
| `server/index.js` | MCP tools and prompts |
| `scripts/build-catalog.mjs` | Rebuilds the catalogue from an i-Suite server's OpenAPI files |

Three things to know about the ACD API: a balance or ledger period must stay within one fiscal year; a year has no opening balances until the previous one is closed; an overloaded server may answer 400 to a valid request.

## License

[MIT](LICENSE)
