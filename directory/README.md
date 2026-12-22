# File review for ACD users

A skill for French accounting firms. Give Claude an export of a client file and ask for a review before closing. It looks for what a reviewer looks for, shows the entries behind each finding, and says which document to ask for.

> **Unofficial.** This project is not made, reviewed or supported by ACD. "ACD" and "i-Suite Expert" belong to their owner.

## Install

**[Add it to Claude](https://claude.ai/customize/plugins/id/859b777f-192e-4abd-9e71-acf2c168d4fe%40anthropic-plugin-directory?via=directory)** from Claude's plugin directory, or in Claude Code:

```
/plugin install acd-file-review --marketplace maxencelobry/mcp-acd
```

## How to use it

1. In ACD, export the FEC of the year. A trial balance or a ledger also works, with fewer checks.
2. Attach the file to your conversation.
3. Ask, in French or in any other language.

Examples:

- "Review this file before closing."
- "Which supplier invoices may be booked twice? Show me the piece numbers."
- "Write the list of documents I should ask this client for."

If accents look wrong or a total seems off, tell Claude which software made the file, or export it again: a cut file does not balance, and the review says so.

## What it checks

- Cash box below zero, on any day of the year
- Suspense and internal transfer accounts that are not cleared
- Shareholder current accounts in debit
- Supplier invoices that may be booked twice
- Old unpaid invoices, customers in credit, suppliers in debit
- Expenses in credit, income in debit, payroll accounts the wrong way round
- Months without sales or without a usual expense
- Purchases that may be fixed assets, fines, unusual amounts

Findings are clues for an accountant to confirm, not errors.

## Privacy policy

- **What it handles.** The accounting file you attach. It may hold names of customers, suppliers or employees, and amounts.
- **What it does with it.** The instructions tell Claude how to review the file. The plugin has no program, connects to no service, stores nothing and sends nothing to its author.
- **Who processes the file.** Anthropic, through your own Claude account and under the terms of your plan. How long it is kept depends on that plan. Check your professional secrecy duties before you use a real client file.
- **Questions.** [Open an issue](https://github.com/maxencelobry/mcp-acd/issues), without any client data in it. For a security problem, open an issue that says so without the details, and the author will arrange a private exchange.

## Skip the export

The same author publishes a free connector that reads ACD directly. It is a separate program that you install yourself: see the [mcp-acd project](https://github.com/maxencelobry/mcp-acd).

## License

MIT
