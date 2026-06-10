#!/usr/bin/env node

import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import { readScopeHoldMcpConfig } from "../config.js";
import { createScopeHoldMcpServer } from "../server.js";

async function main(): Promise<void> {
  const server = createScopeHoldMcpServer({
    config: readScopeHoldMcpConfig()
  });
  const transport = new StdioServerTransport();

  await server.connect(transport);
}

main().catch((error: unknown) => {
  const message = error instanceof Error && error.message ? error.message : "ScopeHold MCP server failed to start.";
  console.error(message);
  process.exit(1);
});
