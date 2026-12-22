# File review for ACD users

A skill for French accounting firms. Give Claude an export of a client file and ask for a review before closing. It looks for what a reviewer looks for, shows the entries behind each finding, and says which document to ask for.

> **Unofficial.** This project is not made, reviewed or supported by ACD. "ACD" and "i-Suite Expert" belong to their owner.

## Install

```
/plugin install mcp-acd-review --marketplace maxencelobry/mcp-acd
```

## How to use it

1. In ACD, export the FEC of the year. A trial balance or a ledger also works, with fewer checks.
2. Attach the file to your conversation.
3. Ask, in French or in any other language: "Review this file before closing."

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

## Your data

This plugin holds instructions only. It has no program, connects to nothing and stores nothing. The file you attach is handled by Claude under your own account and plan, so check your professional secrecy duties before you use a real client file.

## Skip the export

The same author publishes a free connector that reads ACD directly. It is a separate program that you install yourself: see the [mcp-acd project](https://github.com/maxencelobry/mcp-acd).

## License

MIT
