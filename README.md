# Billigast

*Billigast* is Swedish for "cheapest". This MCP server queries Prisjakt.no (the Norwegian variant of the Swedish price comparison site) to find where products are cheapest. Prices come in SEK incl. VAT, and the site provides price history showing how prices move over time.

Read-only. No accounts or API keys.

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![MCP](https://img.shields.io/badge/MCP-server-black)](https://modelcontextprotocol.io)

## Tools

- `search` finds products on Prisjakt.no. It won't lump a 128 GB phone in with the 256 GB one, or Pro with Pro Max — variants stay separate.
- `compare` takes a search key, a Prisjakt.no product link or just a name, and lists every store's offer. It tells you how far today's price is from the 90-day low too.

In ChatGPT both show a small card view.

## Local

Claude Desktop installs the `.mcpb` from [Releases](https://github.com/idoo/billigast-mcp/releases) with a double-click.

Anything else can run it in Docker:

```sh
claude mcp add billigast -- docker run -i --rm ghcr.io/idoo/billigast-mcp
```

Without Docker, Node 20 or newer works too:

```sh
npm ci && npm run build:stdio
node dist/billigast-mcp.js
```

## ChatGPT, claude.ai

ChatGPT and claude.ai won't talk to your laptop. I host mine on a Cloudflare Worker, free plan:

```sh
npm ci && npx wrangler deploy
npx wrangler secret put MCP_PATH_TOKEN    # any long random string
```

My own Worker redeploys on every push to main from my home server (air-ci, see `.air.yml`); the commands above, from a clean committed checkout, are the manual fallback.

The URL to paste is then:

```
https://<your worker>.workers.dev/mcp/<token>
```

Anything else on that host gets a 404, so the token works as a password. In ChatGPT it goes under Plugins as a custom MCP server with no auth, in claude.ai under Settings, Connectors.

## Caveats

Prisjakt.no has no public API. It calls the JSON endpoints the site's own pages use and skips whatever robots.txt disallows. When the site changes something internally, this breaks until someone fixes it.

Not affiliated with Prisjakt. [MIT](LICENSE).
