<div align="center">

# mcp-acd

**Connect any AI assistant to ACD (i-Suite Expert), the French accounting suite.**

Analyse a client file, review it before closing, scan a whole portfolio, and book entries once you allow it.

[![Tests](https://github.com/maxencelobry/mcp-acd/actions/workflows/test.yml/badge.svg)](https://github.com/maxencelobry/mcp-acd/actions/workflows/test.yml)
[![Release](https://img.shields.io/github/v/release/maxencelobry/mcp-acd)](https://github.com/maxencelobry/mcp-acd/releases/latest)
[![License: MIT with Commons Clause](https://img.shields.io/badge/license-MIT%20%2B%20Commons%20Clause-blue)](LICENSE)

[Website](https://maxencelobry.tech/acd/) · [Install](#install) · [What you can ask](#what-you-can-ask) · [Tools](#tools) · [Safety](#safety) · [Other assistants](docs/assistants.md)

</div>

> **Unofficial.** This project is not made, reviewed or supported by ACD. "ACD" and "i-Suite Expert" belong to their owner.

## Install

| | For | What it takes |
|---|---|---|
| **[Hosted](#hosted-nothing-to-install)** | firms that want it running today | one link to paste, and an access code |
| **[On your computer](#claude-desktop)** | trying it, or working alone | one file to open, free |
| **[On your firm's server](docs/assistants.md#in-the-browser)** | teams that keep everything in house | a small server, free, or installed for you |

### Hosted, nothing to install

The connector already runs at `https://acd.maxencelobry.tech/mcp`.

**[Try it on an invented firm](https://acd.maxencelobry.tech/demo)** first: no code and no ACD needed (page in French).

1. Get an access code: [see the offer and book a call](https://maxencelobry.tech/acd/) (page in French).
2. **[Add it to Claude](https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=ACD&connectorUrl=https%3A%2F%2Facd.maxencelobry.tech%2Fmcp)**, or paste the address in your assistant's connector settings.
3. A sign-in page opens. Type your access code, the address of your ACD (copy it from your browser when ACD is open), and an [API user or an API key](#which-access-to-use).
4. Ask your first question, for example *"Review this file before closing."*

New to ACD's API? [This guide](https://acd.maxencelobry.tech/guide) shows how to create the access, step by step (in French).

The access code belongs to your firm and only opens the service: it gives no access to any ACD by itself. Each person also needs an ACD access of their own, and sees only what that access opens. If the subscription ends, the code is removed and the connection stops at once.

It is read only, hosted in France, and keeps neither your ACD access nor your accounting data on disk. [How your data is handled](https://acd.maxencelobry.tech/confidentialite) (in French). It is a paid service: the code in this repository stays free to run yourself.

### Try it in one minute

**[Add "File review for ACD users" to Claude](https://claude.ai/customize/plugins/id/859b777f-192e-4abd-9e71-acf2c168d4fe%40anthropic-plugin-directory?via=directory)**, from Claude's plugin directory. Then attach an FEC exported from ACD and ask *"Review this file before closing."* No API key, nothing to install on your computer. This skill works on the file you attach: to let Claude read ACD directly, install the connector below.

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

### Other assistants

| Assistant | Install |
|---|---|
| **GitHub Copilot** (VS Code) | [Install in one click](https://vscode.dev/redirect?url=vscode%3Amcp%2Finstall%3F%257B%2522name%2522%253A%2522acd%2522%252C%2522type%2522%253A%2522stdio%2522%252C%2522command%2522%253A%2522npx%2522%252C%2522args%2522%253A%255B%2522-y%2522%252C%2522https%253A%252F%252Fgithub.com%252Fmaxencelobry%252Fmcp-acd%252Freleases%252Flatest%252Fdownload%252Fmcp-acd.tgz%2522%255D%252C%2522env%2522%253A%257B%2522ACD_URL%2522%253A%2522%2524%257Binput%253Aacd-url%257D%2522%252C%2522ACD_API_KEY%2522%253A%2522%2524%257Binput%253Aacd-key%257D%2522%257D%252C%2522inputs%2522%253A%255B%257B%2522type%2522%253A%2522promptString%2522%252C%2522id%2522%253A%2522acd-url%2522%252C%2522description%2522%253A%2522ACD%2520address%2520with%2520its%2520reference%252C%2520such%2520as%2520https%253A%252F%252Fisuite.your-firm.fr%252Fcnx1225%2522%257D%252C%257B%2522type%2522%253A%2522promptString%2522%252C%2522id%2522%253A%2522acd-key%2522%252C%2522description%2522%253A%2522ACD%2520API%2520key%2522%252C%2522password%2522%253Atrue%257D%255D%257D) · [steps](docs/assistants.md#github-copilot-in-vs-code) |
| **Cursor** | [Install in one click](https://cursor.com/en/install-mcp?name=acd&config=eyJjb21tYW5kIjoibnB4IiwiYXJncyI6WyIteSIsImh0dHBzOi8vZ2l0aHViLmNvbS9tYXhlbmNlbG9icnkvbWNwLWFjZC9yZWxlYXNlcy9sYXRlc3QvZG93bmxvYWQvbWNwLWFjZC50Z3oiXSwiZW52Ijp7IkFDRF9VUkwiOiJodHRwczovL2lzdWl0ZS55b3VyLWZpcm0uZnIvY254MTIyNSIsIkFDRF9BUElfS0VZIjoieW91ci1rZXkifX0%3D) · [steps](docs/assistants.md#cursor) |
| **Codex** | [One command](docs/assistants.md#codex) |
| **GitHub Copilot CLI** | [One command](docs/assistants.md#github-copilot-cli) |
| **Gemini CLI and others** | [One settings file](docs/assistants.md#gemini-cli-and-others) |
| **ChatGPT** | [Steps](docs/assistants.md#chatgpt), with [a server for your firm](docs/assistants.md#in-the-browser) |
| **Mistral** | [Steps](docs/assistants.md#mistral), with [a server for your firm](docs/assistants.md#in-the-browser) |
| **Microsoft Copilot Studio** | [Steps](docs/assistants.md#microsoft-copilot-studio), with [a server for your firm](docs/assistants.md#in-the-browser) |

### Which access to use

| Access | Opens | Good for |
|---|---|---|
| API user and password | every file you gave this user | the whole firm |
| API key | one client file | a first try (i-Suite 25.29 or later) |

The firm creates the API user in ACD: *Administration › Outils i-Suite Expert › Gestion des Accès API*, and picks the client files it may see. Once one exists, ordinary staff accounts can no longer use the API: warn any other software that reads your ACD that way.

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
- **A client refuses? Close their file.** `ACD_BLOCKED` lists the client files the assistant can neither open nor see. `ACD_CLOSED` closes the payroll files, the documents, or both.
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
| `ACD_BLOCKED` | Codes of the client files closed to the assistant, such as `DURAND, LEFEBVRE`. With an API user, engagements, contacts, documents, payroll and the firm's own invoices close too, since ACD does not always say which client they belong to |
| `ACD_CLOSED` | `payroll`, `documents`, or both |

[Online mode](docs/assistants.md#in-the-browser) adds `ACD_ACCESS_KEY`, `ACD_PUBLIC_URL`, `HOST` and `PORT`. A server shared by several firms has [its own settings](docs/assistants.md#in-the-browser).

## Status

Early version: start with a test file, and check what the assistant says before relying on it.

- **Tried on ACD's sandbox with an API key:** analysis, review, client report, entries, lettering, account creation, document upload, FEC export.
- **Not yet tried on a real server:** the API user access, so the portfolio scan over several files, and document download.
- **Assistants:** Codex and GitHub Copilot CLI each answered a full review question on the sandbox file, with the right revenue, net result and findings. The browser sign-in was run in full with the official MCP client on the sandbox file, but ChatGPT, Mistral and Copilot Studio have not been tried for real yet.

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

[MIT with the Commons Clause](LICENSE), without warranty.

- **You may** use it for free in your firm, on as many client files as you want, read the code and change it.
- **You may not** sell it, host it for others for a fee, or sell a product or a service built mostly on it, setup and support included.

For anything else, [ask the author](https://github.com/maxencelobry/mcp-acd/issues). The small file review skill in [`directory/`](directory) stays under the plain MIT license.
