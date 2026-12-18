# Prisjakt MCP

This MCP server queries **Prisjakt.no** (Norwegian locale of the Swedish price comparison site) to find where products are cheapest. Prices come in NOK (Norwegian Krone) including VAT, and the site provides price history showing how prices move over time.

Read-only. No accounts or API keys required.

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![MCP](https://img.shields.io/badge/MCP-server-black)](https://modelcontextprotocol.io)

## Tools

- `search` finds products on Prisjakt.no. It keeps variants separate — a 128 GB phone won't get lumped with the 256 GB one, nor Pro with Pro Max.
- `compare` takes a search key, a Prisjakt.no product link, or just a product name, and lists every store's offer. It also shows how far today's price is from the 90-day low.

In ChatGPT both tools render a compact card view.

## Deployment Options

### Docker (HTTP mode) — recommended for LAN/network access

Build and run as a containerized HTTP service:

```sh
docker compose up -d
```

This starts the server on the configured port (set via `PORT` env var or `.env` file). The endpoint becomes:

```
http://<host>:<PORT>/mcp/<MCP_PATH_TOKEN>
```

Where `MCP_PATH_TOKEN` is set in your environment (default: `prisjakt-no-price-check`).

For OpenCode integration, register locally per-repo:

```sh
opencode mcp add prisjakt --url http://localhost:<PORT>/mcp/prisjakt-no-price-check
```

Or globally:

```sh
opencode mcp add prisjakt --global --url http://localhost:<PORT>/mcp/prisjakt-no-price-check
```

### Stdio Mode (local development / Claude Desktop)

Without Docker, Node.js 20+ works:

```sh
npm ci && npm run build:stdio
node dist/billigast-mcp.js
```

For Claude Desktop, install the `.mcpb` package from [Releases](https://github.com/tmiland-labs/prisjakt-mpc/releases) with a double-click.

### Cloudflare Workers (remote deployment)

For remote access (ChatGPT, claude.ai), deploy as a Cloudflare Worker:

```sh
npm ci && npx wrangler deploy
npx wrangler secret put MCP_PATH_TOKEN    # any long random string
```

The endpoint URL becomes:

```
https://<your-worker>.workers.dev/mcp/<token>
```

The path token acts as access control — anything else on that host returns 404. In ChatGPT, configure under Plugins as a custom MCP server with no auth; in claude.ai, go to Settings → Connectors.

## Configuration

Environment variables for HTTP mode:

- `PORT` — listening port (default: varies by deployment)
- `MCP_PATH_TOKEN` — URL path segment for access control (required in HTTP mode)

## Caveats

Prisjakt.no has no public API. This server calls the JSON endpoints the site's own pages use and respects robots.txt restrictions. When the site changes its internal APIs, this server will break until updated.

Not affiliated with Prisjakt. [MIT](LICENSE).
