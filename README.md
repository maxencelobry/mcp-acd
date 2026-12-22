<div align="center">

# mcp-acd

**Connect any AI assistant to ACD (i-Suite Expert), the French accounting suite.**

Analyse a client file, review it before closing, scan a whole portfolio, and book entries once you allow it.

[![Tests](https://github.com/maxencelobry/mcp-acd/actions/workflows/test.yml/badge.svg)](https://github.com/maxencelobry/mcp-acd/actions/workflows/test.yml)
[![Release](https://img.shields.io/github/v/release/maxencelobry/mcp-acd)](https://github.com/maxencelobry/mcp-acd/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

[Install](#install) · [What you can ask](#what-you-can-ask) · [Tools](#tools) · [Safety](#safety) · [Other assistants](docs/assistants.md)

</div>

> **Unofficial.** This project is not made, reviewed or supported by ACD. "ACD" and "i-Suite Expert" belong to their owner.

## Install

### Claude Desktop

1. Download **[mcp-acd.mcpb](https://github.com/maxencelobry/mcp-acd/releases/latest/download/mcp-acd.mcpb)**.
2. Double-click it and confirm.
3. Fill in your ACD address and an API key.

### Claude Code

```
/plugin marketplace add maxencelobry/mcp-acd
/plugin install mcp-acd@mcp-acd
```

Claude then asks for your ACD address and key. The plugin also brings a [skill](skills/acd-accounting/SKILL.md) that teaches Claude which tool to use first, which saves tokens. It needs Node.js 20.10 or later.

### Everything else

| Assistant | How it connects |
|---|---|
| GitHub Copilot, Codex, Gemini CLI, Cursor | [On your computer](docs/assistants.md#on-your-computer) |
| ChatGPT, Mistral, Microsoft Copilot Studio, Claude on the web | [Through a server you host](docs/assistants.md#online) |

### Which access to use

| Access | Opens | Good for |
|---|---|---|
| API key | one client file | a first try (i-Suite 25.29 or later) |
| API user and password | every file you gave this user | the whole portfolio |

You create the API key in ACD's client portal: *profil › Mes clés API*.

## What you can ask

Ask in French or in any other language.

- "Review this file before closing."
- "Which clients should I call this week?"
- "Prepare my meeting with this client, with a report to hand over."
- "Why did expenses go up compared with last year?"
- "Which customers have owed money for more than 60 days?"
- "Were any supplier invoices booked twice?"
- "Match the open invoices with their payments and suggest the lettering."
- "Book this phone bill: €120 including 20% VAT, supplier Orange."

## Tools

Figures are worked out by the server, not by the model. The assistant explains them.

| | Tools |
|---|---|
| **Analyse** | `analyse_client` `review_file` `scan_portfolio` `compare_periods` `key_figures` |
| **Look up** | `list_client_files` `fiscal_years` `trial_balance` `ledger` `open_invoices` `possible_duplicates` `vat_returns` |
| **Produce** | `create_client_report` `export_fec` `download_file` |
| **Write** | `create_entries` `letter_lines` `create_account` |
| **Rest of the API** | `search_operations` `read_operation` `write_operation` |

`review_file` runs 15 checks: suspense accounts, negative cash, overdrawn shareholder accounts, duplicates, missing months, old invoices, fixed assets booked as expenses, unusual amounts, VAT and more. Each finding comes with its severity, its evidence and what to check.

The last row covers 142 operations of the ACD API: 89 that read and 53 that write. Creating users, API keys and public links is left out on purpose.

## Safety

- **Writing is off by default.** Until you turn it on, no write request leaves for ACD.
- **Every write is previewed.** The server checks balance, accounts, journal, fiscal year and duplicates, then waits for a one-use code tied to those exact values.
- **ACD's API cannot delete an entry.** Keep your assistant's own approval prompt on for the writing tools.
- **Files stay in one folder**, the one you choose. Writes are logged there in `mcp-acd-writes.jsonl`.
- **What the assistant reads is sent to its provider** (Anthropic, OpenAI, Mistral, Microsoft…) under your account. Check your plan's terms and your professional secrecy duties before opening a real file. Nothing goes through the author.

## Settings

| Variable | Meaning |
|---|---|
| `ACD_URL` | Your ACD address with its connection reference, such as `https://isuite.your-firm.fr/cnx1225` |
| `ACD_API_KEY` | API key, for one client file |
| `ACD_USER`, `ACD_PASSWORD` | API user, for several client files |
| `ACD_WRITE` | `true` to allow writing |
| `ACD_FOLDER` | The only folder files are read from and saved to |

[Online mode](docs/assistants.md#online) adds `ACD_ACCESS_KEY`, `ACD_PUBLIC_URL`, `HOST` and `PORT`.

## Status

Early version: start with a test file, and check what the assistant says before relying on it.

- **Tried on ACD's sandbox with an API key:** analysis, review, client report, entries, lettering, account creation, document upload, FEC export.
- **Not yet tried on a real server:** the API user access, so the portfolio scan over several files, and document download.
- **Assistants:** the sign-in and the tools are covered by automated tests that follow the MCP standard. Each assistant's own screens have not been tried one by one yet.

## Development

```
npm install
npm test
npm run bundle
```

`server/` holds the source and `dist/mcp-acd.mjs` the single file that gets installed. `node scripts/try.mjs` runs a tour on a file of your own, with the settings above.

Found a bug? [Open an issue](https://github.com/maxencelobry/mcp-acd/issues), without any client data in it.

## Setup and training

The software is free. For help installing it in your firm and training your team on your own cases, contact [Maxence Lobry on LinkedIn](https://www.linkedin.com/in/maxencelobry).

## License

[MIT](LICENSE), without warranty.
