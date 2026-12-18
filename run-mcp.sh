#!/bin/bash
# Run the Prisjakt MCP server (stdio mode)
# Usage: ./run-mcp.sh
# The server communicates via stdin/stdout using MCP protocol

cd "$(dirname "$0")"
exec node dist/billigast-mcp.js "$@"