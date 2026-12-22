# Connecting an assistant

There are two ways in:

- **On your computer.** The assistant starts the program itself. Simplest, and nothing is exposed to the internet.
- **Online.** Assistants that live in the browser cannot start a program, so you host the server and give them its address.

## On your computer

You need [Node.js](https://nodejs.org) 20.10 or later. Replace the address and the key with yours. To allow writing, add `ACD_WRITE=true`; to exchange files, add `ACD_FOLDER` with a folder path.

### GitHub Copilot (VS Code)

Put this in `.vscode/mcp.json`. VS Code asks for the key and hides it.

```json
{
  "inputs": [
    { "type": "promptString", "id": "acd-key", "description": "ACD API key", "password": true }
  ],
  "servers": {
    "acd": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "https://github.com/maxencelobry/mcp-acd/releases/download/v0.2.0/mcp-acd.tgz"],
      "env": { "ACD_URL": "https://isuite.your-firm.fr/cnx1225", "ACD_API_KEY": "${input:acd-key}" }
    }
  }
}
```

### Codex

In `~/.codex/config.toml`:

```toml
[mcp_servers.acd]
command = "npx"
args = ["-y", "https://github.com/maxencelobry/mcp-acd/releases/download/v0.2.0/mcp-acd.tgz"]
tool_timeout_sec = 180

[mcp_servers.acd.env]
ACD_URL = "https://isuite.your-firm.fr/cnx1225"
ACD_API_KEY = "your-key"
```

### Cursor, Gemini CLI and most others

In `~/.cursor/mcp.json`, `~/.gemini/settings.json`, or your client's own file:

```json
{
  "mcpServers": {
    "acd": {
      "command": "npx",
      "args": ["-y", "https://github.com/maxencelobry/mcp-acd/releases/download/v0.2.0/mcp-acd.tgz"],
      "env": { "ACD_URL": "https://isuite.your-firm.fr/cnx1225", "ACD_API_KEY": "your-key" }
    }
  }
}
```

These files hold your key in plain text: never share or commit them.

## Online

You run one server per firm, on a machine that stays on and has an `https` address.

> **Anyone holding the access key can read the accounting this server opens.** Use a long random key, start with one client file, and leave writing off until you need it.

### 1. Start the server

| Variable | Meaning |
|---|---|
| `ACD_PUBLIC_URL` | The `https` address people reach it at, such as `https://acd.your-firm.fr` |
| `ACD_ACCESS_KEY` | A secret of at least 24 characters, asked when an assistant connects |
| `HOST`, `PORT` | Where it listens: `127.0.0.1` and `3000` by default |

Put them in a file named `.env` with your `ACD_URL` and `ACD_API_KEY`, then:

```
docker build -t mcp-acd https://github.com/maxencelobry/mcp-acd.git
docker run -d --restart unless-stopped --env-file .env -p 127.0.0.1:3000:3000 mcp-acd
```

Without Docker, download `mcp-acd.mjs` from the [latest release](https://github.com/maxencelobry/mcp-acd/releases/latest) and run:

```
node --env-file=.env mcp-acd.mjs --http
```

Then put an HTTPS proxy in front. With Caddy, this is the whole configuration:

```
acd.your-firm.fr {
  reverse_proxy 127.0.0.1:3000
}
```

Run a single process: write confirmations are kept in memory, so serverless hosting does not fit.

### 2. Connect the assistant

The address to give is `https://acd.your-firm.fr/mcp`.

| Assistant | Where | Sign-in |
|---|---|---|
| **ChatGPT** | Turn on developer mode, then *Add custom MCP server* ([guide](https://developers.openai.com/api/docs/guides/developer-mode)) | OAuth |
| **Mistral** | *Connectors › Add Connector*, as an administrator ([guide](https://docs.mistral.ai/le-chat/knowledge-integrations/connectors/mcp-connectors)) | detected automatically |
| **Microsoft Copilot Studio** | Add an MCP server to your agent ([guide](https://learn.microsoft.com/en-us/microsoft-copilot-studio/mcp-add-existing-server-to-agent)) | OAuth 2.0 with dynamic discovery, or API key in the header `X-API-Key` |
| **Claude on the web** | *Connectors › Add custom connector* ([guide](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp)) | OAuth |

With OAuth, a page of your own server opens: type the access key there, once. Menus and the plans that include custom servers change often, so the linked guides have the last word.

Reports and exports come back as a download link that works for one hour.

To cut everyone off, change `ACD_ACCESS_KEY` and restart.
