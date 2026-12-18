// Standalone HTTP server wrapper for the Prisjakt MCP
// Exposes the MCP over HTTP on a configurable port

import { createServer } from "node:http";
import { handleMcp } from "./mcp.js";

const PORT = parseInt(process.env.PORT || "8002");
const MCP_PATH_TOKEN = process.env.MCP_PATH_TOKEN || "prisjakt-no-price-check";

const server = createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://${req.headers.host}`);
  
  // Only accept POST to /mcp/<token>
  if (req.method !== "POST" || url.pathname !== `/mcp/${MCP_PATH_TOKEN}`) {
    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ 
      jsonrpc: "2.0", 
      error: { code: -32000, message: "Not found" }, 
      id: null 
    }));
    return;
  }

  // Convert Node.js request to Web API Request
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(chunk);
  }
  const body = Buffer.concat(chunks).toString();
  
  const headers = {};
  for (const [key, value] of Object.entries(req.headers)) {
    if (typeof value === "string") {
      headers[key] = value;
    } else if (Array.isArray(value)) {
      headers[key] = value.join(", ");
    }
  }

  const webRequest = new Request(url.toString(), {
    method: req.method,
    headers,
    body
  });

  try {
    const response = await handleMcp(webRequest);
    
    // Convert Web API Response to Node.js response
    res.writeHead(response.status, {
      "Content-Type": response.headers.get("Content-Type") || "application/json"
    });
    
    const responseBody = await response.text();
    res.end(responseBody);
  } catch (error) {
    console.error("MCP error:", error);
    res.writeHead(500, { "Content-Type": "application/json" });
    res.end(JSON.stringify({
      jsonrpc: "2.0",
      error: { code: -32000, message: "Internal server error" },
      id: null
    }));
  }
});

server.listen(PORT, () => {
  console.log(`Prisjakt MCP HTTP server listening on port ${PORT}`);
  console.log(`Endpoint: http://localhost:${PORT}/mcp/${MCP_PATH_TOKEN}`);
});