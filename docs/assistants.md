# Connecting your assistant

Find yours, then follow its steps.

| On your computer, 2 minutes | In the browser, needs a server |
|---|---|
| [Claude Desktop](#claude-desktop) | [ChatGPT](#chatgpt) |
| [Claude Code](#claude-code) | [Mistral](#mistral) |
| [GitHub Copilot in VS Code](#github-copilot-in-vs-code) | [Microsoft Copilot Studio](#microsoft-copilot-studio) |
| [GitHub Copilot CLI](#github-copilot-cli) | [Claude on the web](#claude-on-the-web) |
| [Codex](#codex) | |
| [Cursor](#cursor) | |
| [Gemini CLI and others](#gemini-cli-and-others) | |

**Before you start**, have two things ready:

1. Your ACD address with its connection reference, such as `https://isuite.your-firm.fr/cnx1225`.
2. An API key, created in ACD's client portal: *profil › Mes clés API*. It opens one client file. For the whole firm, use an [API user](../README.md#which-access-to-use): set `ACD_USER` and `ACD_PASSWORD` instead of `ACD_API_KEY`.

Except for Claude Desktop, the computer also needs [Node.js](https://nodejs.org) 20.10 or later.

Writing stays off unless you add the setting `ACD_WRITE=true`. To exchange files, add `ACD_FOLDER` with a folder path.

---

## On your computer

### Claude Desktop

1. Download [mcp-acd.mcpb](https://github.com/maxencelobry/mcp-acd/releases/latest/download/mcp-acd.mcpb).
2. Double-click it and confirm.
3. Fill in the address and the key.

### Claude Code

1. Type these two lines, one after the other:

   ```
   /plugin marketplace add maxencelobry/mcp-acd
   ```
   ```
   /plugin install mcp-acd@mcp-acd
   ```
2. Fill in the address and the key when asked.

### GitHub Copilot in VS Code

1. Click **[Install in VS Code](https://vscode.dev/redirect?url=vscode%3Amcp%2Finstall%3F%257B%2522name%2522%253A%2522acd%2522%252C%2522type%2522%253A%2522stdio%2522%252C%2522command%2522%253A%2522npx%2522%252C%2522args%2522%253A%255B%2522-y%2522%252C%2522https%253A%252F%252Fgithub.com%252Fmaxencelobry%252Fmcp-acd%252Freleases%252Flatest%252Fdownload%252Fmcp-acd.tgz%2522%255D%252C%2522env%2522%253A%257B%2522ACD_URL%2522%253A%2522%2524%257Binput%253Aacd-url%257D%2522%252C%2522ACD_API_KEY%2522%253A%2522%2524%257Binput%253Aacd-key%257D%2522%257D%252C%2522inputs%2522%253A%255B%257B%2522type%2522%253A%2522promptString%2522%252C%2522id%2522%253A%2522acd-url%2522%252C%2522description%2522%253A%2522ACD%2520address%2520with%2520its%2520reference%252C%2520such%2520as%2520https%253A%252F%252Fisuite.your-firm.fr%252Fcnx1225%2522%257D%252C%257B%2522type%2522%253A%2522promptString%2522%252C%2522id%2522%253A%2522acd-key%2522%252C%2522description%2522%253A%2522ACD%2520API%2520key%2522%252C%2522password%2522%253Atrue%257D%255D%257D)** and confirm.
2. Type the address and the key when VS Code asks. The key is hidden.
3. Open Copilot Chat in **Agent** mode.

<details><summary>The button does nothing? Set it up by hand</summary>

Create `.vscode/mcp.json` in your folder:

```json
{
  "inputs": [
    {
      "type": "promptString",
      "id": "acd-url",
      "description": "ACD address with its reference, such as https://isuite.your-firm.fr/cnx1225"
    },
    {
      "type": "promptString",
      "id": "acd-key",
      "description": "ACD API key",
      "password": true
    }
  ],
  "servers": {
    "acd": {
      "type": "stdio",
      "command": "npx",
      "args": [
        "-y",
        "https://github.com/maxencelobry/mcp-acd/releases/latest/download/mcp-acd.tgz"
      ],
      "env": {
        "ACD_URL": "${input:acd-url}",
        "ACD_API_KEY": "${input:acd-key}"
      }
    }
  }
}
```

</details>

### GitHub Copilot CLI

1. Run this in a terminal, with your own address and key:

   ```
   copilot mcp add acd --env ACD_URL=https://isuite.your-firm.fr/cnx1225 --env ACD_API_KEY=your-key -- npx -y https://github.com/maxencelobry/mcp-acd/releases/latest/download/mcp-acd.tgz
   ```
2. Start `copilot` and ask your question.

### Codex

1. Run this in a terminal, with your own address and key:

   ```
   codex mcp add acd --env ACD_URL=https://isuite.your-firm.fr/cnx1225 --env ACD_API_KEY=your-key -- npx -y https://github.com/maxencelobry/mcp-acd/releases/latest/download/mcp-acd.tgz
   ```
2. Start `codex` and ask your question.

A long analysis can take over a minute on a big file. If Codex gives up, add `tool_timeout_sec = 180` under `[mcp_servers.acd]` in `~/.codex/config.toml`.

### Cursor

1. Click **[Install in Cursor](https://cursor.com/en/install-mcp?name=acd&config=eyJjb21tYW5kIjoibnB4IiwiYXJncyI6WyIteSIsImh0dHBzOi8vZ2l0aHViLmNvbS9tYXhlbmNlbG9icnkvbWNwLWFjZC9yZWxlYXNlcy9sYXRlc3QvZG93bmxvYWQvbWNwLWFjZC50Z3oiXSwiZW52Ijp7IkFDRF9VUkwiOiJodHRwczovL2lzdWl0ZS55b3VyLWZpcm0uZnIvY254MTIyNSIsIkFDRF9BUElfS0VZIjoieW91ci1rZXkifX0%3D)**.
2. Replace the address and the key with yours, then confirm.

### Gemini CLI and others

1. Open your client's settings file. For Gemini CLI: `~/.gemini/settings.json`.
2. Add this, with your own address and key:

   ```json
   {
     "mcpServers": {
       "acd": {
         "command": "npx",
         "args": [
           "-y",
           "https://github.com/maxencelobry/mcp-acd/releases/latest/download/mcp-acd.tgz"
         ],
         "env": {
           "ACD_URL": "https://isuite.your-firm.fr/cnx1225",
           "ACD_API_KEY": "your-key"
         }
       }
     }
   }
   ```
3. Restart it.

These files hold your key in plain text: never share or commit them.

### Check that it works

Ask: *"Which fiscal years are in my ACD file?"* You should get dates from your own books.

---

## In the browser

ChatGPT, Mistral and the others below cannot start a program on your computer. Your firm needs its own small server, set up **once**. After that, each person only signs in.

### Step 1: start the server

You need a machine that stays on, with an `https` address.

> **Anyone holding the access key can read the accounting this server opens.** Use a long random key, start with one client file, and leave writing off until you need it.

1. Create a file named `.env`:

   ```
   ACD_URL=https://isuite.your-firm.fr/cnx1225
   ACD_API_KEY=your-key
   ACD_PUBLIC_URL=https://acd.your-firm.fr
   ACD_ACCESS_KEY=a-long-random-secret-of-24-characters-or-more
   ```
2. Start it with Docker:

   ```
   docker build -t mcp-acd https://github.com/maxencelobry/mcp-acd.git
   docker run -d --restart unless-stopped --env-file .env -p 127.0.0.1:3000:3000 mcp-acd
   ```
3. Put HTTPS in front. With [Caddy](https://caddyserver.com), this is the whole configuration:

   ```
   acd.your-firm.fr {
     reverse_proxy 127.0.0.1:3000
   }
   ```
4. Open `https://acd.your-firm.fr`. The page should say *mcp-acd is running*.

<details><summary>Without Docker, and other details</summary>

Download `mcp-acd.mjs` from the [latest release](https://github.com/maxencelobry/mcp-acd/releases/latest), then run `node --env-file=.env mcp-acd.mjs --http`.

`HOST` and `PORT` set where it listens, `127.0.0.1` and `3000` by default.

Run a single process: write confirmations are kept in memory, so serverless hosting does not fit.

Reports and exports come back as a download link that works for one hour.

To put your name on the reports, set `ACD_FIRM_NAME`, `ACD_FIRM_LOGO` (the path of a png, jpg, webp or svg file, 300 KB at most) and `ACD_FIRM_COLOR` (for example `#1a5276`).

To cut everyone off, change `ACD_ACCESS_KEY` and restart.

Sign-in only goes back to Claude, ChatGPT, Mistral, Copilot Studio, Cursor, or a program on the same computer. For another assistant, put its exact redirect address in `ACD_RETURN_TO`.

</details>

<details><summary>One server for several firms</summary>

`--hosted` instead of `--http` lets several firms share one server, each with its own ACD access. It only reads: the writing tools are not there at all.

```
ACD_PUBLIC_URL=https://acd.example.fr
ACD_SECRET=the-output-of-openssl-rand-base64-48
ACD_FIRMS=/etc/mcp-acd/firms.json
```

- `node scripts/firm.mjs firms.json add "Firm name"` prints the firm's access code, once. Add the firm's ACD address after the name, and the code opens that ACD only. Add a number of days, and it ends by itself, for a trial. `until <id> <days|always>` extends it, `renew <id>` gives a new code and signs everyone out, for a lost computer or someone who left. `brand <id> logo.png #1a5276` puts the firm's logo and colour on its reports, and `remove <id>` cuts it off at once.
- `block <id> DURAND LEFEBVRE` closes client files whose owner refused: the assistant can neither open them nor see them in the list. With an API user, engagements, contacts, documents, payroll and the firm's own invoices close too, since ACD does not always say which client they belong to. `unblock` reopens.
- `only <id> mistral copilot` accepts these assistants and cuts the others off. It goes by the address the sign-in returns to, so a program on the user's own computer counts as `local`, whichever it is. `only <id> all` lifts it.
- Payroll files are closed until you type `payroll <id> on`. `documents <id> off` closes the documents. A payslip stored among the documents is a document: close both to keep them all away.
- These rules apply from the next question. They do not take back what was already read.
- Each person types the firm's code, the ACD address and an ACD access on the sign-in page. That access travels encrypted (AES-256-GCM) inside the assistant's token, and is never written to disk.
- The server refuses private addresses and redirects, and only sends people back to known assistants.
- The log says which firm connected, when, from which assistant and address, and how many calls it made each hour. It holds no question and no accounting data.
- `ACD_DEMO_URL` adds a button that opens a demo ACD without a code. Its visitors reach that address only.
- Put HTTPS directly in front of it. If a proxy stands in between, check that it also speaks HTTPS to your server.

The [license](../LICENSE) does not let you host it for others for a fee.

</details>

### Step 2: add it to your assistant

The address to give is always `https://acd.your-firm.fr/mcp`.

#### ChatGPT

Custom servers are for ChatGPT Business, Enterprise and Edu, and an administrator adds them ([OpenAI's guide](https://help.openai.com/en/articles/12584461-developer-mode-apps-and-full-mcp-connectors-in-chatgpt-beta)).

1. Open **Plugins**, select **+**, then **Add custom MCP server**.
2. Name it `ACD` and paste the address under **Server URL**.
3. Choose **OAuth**, read the warning, then select **Create as a plugin**.
4. A page of your own server opens. Type the access key.
5. Install the plugin, then ask your question in a new chat.

#### Mistral

An administrator does this ([Mistral's guide](https://docs.mistral.ai/le-chat/knowledge-integrations/connectors/mcp-connectors)).

1. Open **Connectors**, select **+ Add Connector**, then the **Custom MCP Connector** tab.
2. Name it `ACD`, without spaces, and paste the address.
3. Select **Connect** and type the access key on the page that opens.

#### Microsoft Copilot Studio

This gives you an agent to use in Microsoft 365 ([Microsoft's guide](https://learn.microsoft.com/en-us/microsoft-copilot-studio/mcp-add-existing-server-to-agent)).

1. Open your agent, then **Tools › Add a tool › New tool › Model Context Protocol**.
2. Fill in the name, a short description and the address.
3. Choose **API key**, type **Header**, and name it `X-API-Key`.
4. Select **Create**, then create the connection with your access key.

#### Claude on the web

([Anthropic's guide](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp))

1. Open **Connectors**, then **Add custom connector**.
2. Paste the address and confirm.
3. Select **Connect** and type the access key on the page that opens.

Menus change often. If a name differs, the guide linked above has the last word.
