import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import type { ScopeHoldMcpConfig } from "./config.js";
import {
  listAvailableSecrets,
  resolveSecret,
  type ResolveSecretToolInput,
  type ScopeHoldMcpFetch
} from "./client.js";

export interface ScopeHoldMcpServerOptions {
  config: ScopeHoldMcpConfig;
  fetchImpl?: ScopeHoldMcpFetch;
}

const resolveSecretSchema = {
  provider: z.string().min(1).describe("Exact provider slug from list_available_secrets."),
  name: z.string().min(1).describe("Exact secret name from list_available_secrets."),
  environment: z.string().min(1).optional().describe("Optional exact environment from list_available_secrets.")
};

function asJsonToolResult(payload: unknown) {
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(payload, null, 2)
      }
    ]
  };
}

function sanitizeToolError(error: unknown, fallback: string): Error {
  if (error instanceof Error && error.message.trim()) {
    return new Error(error.message);
  }

  return new Error(fallback);
}

export function createScopeHoldMcpServer(options: ScopeHoldMcpServerOptions): McpServer {
  const server = new McpServer({
    name: "scopehold",
    version: "0.1.0"
  });

  server.registerTool(
    "list_available_secrets",
    {
      title: "List available secrets",
      description:
        "List metadata for secrets this ScopeHold Agent Key can resolve. This never returns secret values, usernames, passwords, or login URLs.",
      inputSchema: {}
    },
    async () => {
      try {
        return asJsonToolResult(
          await listAvailableSecrets({
            config: options.config,
            fetchImpl: options.fetchImpl
          })
        );
      } catch (error) {
        throw sanitizeToolError(error, "ScopeHold inventory request failed.");
      }
    }
  );

  server.registerTool(
    "resolve_secret",
    {
      title: "Resolve secret",
      description:
        "Resolve one directly granted ScopeHold secret through the ScopeHold API. Use only exact provider, name, and environment values returned by list_available_secrets.",
      inputSchema: resolveSecretSchema
    },
    async (args) => {
      try {
        return asJsonToolResult(
          await resolveSecret({
            config: options.config,
            args: args as ResolveSecretToolInput,
            fetchImpl: options.fetchImpl
          })
        );
      } catch (error) {
        throw sanitizeToolError(error, "ScopeHold resolve request failed.");
      }
    }
  );

  return server;
}
