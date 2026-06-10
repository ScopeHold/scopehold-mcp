import assert from "node:assert/strict";
import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

function readRequestBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];

    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", () => {
      const body = Buffer.concat(chunks).toString("utf8");
      resolve(body ? JSON.parse(body) : {});
    });
    request.on("error", reject);
  });
}

function jsonResponse(response, status, payload) {
  response.writeHead(status, {
    "Content-Type": "application/json"
  });
  response.end(JSON.stringify(payload));
}

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      const address = server.address();

      if (!address || typeof address === "string") {
        reject(new Error("Mock API did not bind to a TCP port."));
        return;
      }

      resolve(address.port);
    });
  });
}

async function closeServer(server) {
  await new Promise((resolve, reject) => {
    server.close((error) => {
      if (error) {
        reject(error);
        return;
      }

      resolve();
    });
  });
}

function parseTextResult(result) {
  const first = result.content?.[0];

  assert.equal(first?.type, "text");
  return JSON.parse(first.text);
}

const requests = [];
const secretValue = "sk_mcp_secret_value";
const inventoryLeakValue = "sk_inventory_should_not_leak";
const server = createServer(async (request, response) => {
  try {
    requests.push({
      method: request.method,
      url: request.url,
      authorization: request.headers.authorization,
      userAgent: request.headers["user-agent"]
    });

    if (request.headers.authorization !== "Bearer agt_mcp_test") {
      jsonResponse(response, 401, { error: "Authentication failed." });
      return;
    }

    if (request.method === "GET" && request.url === "/resolve/inventory") {
      jsonResponse(response, 200, {
        agent: {
          id: "agent_1",
          workspaceId: "workspace_1",
          projectId: "project_1"
        },
        secrets: [
          {
            id: "secret_1",
            kind: "api_key",
            provider: "stripe",
            providerDisplayName: "Stripe",
            name: "api_key",
            environment: "test",
            scopeKind: "project",
            currentVersionNumber: 3,
            updatedAt: "2026-06-10T16:00:00.000Z",
            value: inventoryLeakValue,
            credentials: {
              username: "should-not-return",
              password: "should-not-return",
              loginUrl: "https://login.example.test"
            }
          }
        ]
      });
      return;
    }

    if (request.method === "POST" && request.url === "/resolve") {
      const body = await readRequestBody(request);

      if (body.name === "denied") {
        jsonResponse(response, 403, { error: "Secret could not be resolved." });
        return;
      }

      assert.deepEqual(body, {
        provider: "stripe",
        name: "api_key",
        environment: "test"
      });

      jsonResponse(response, 200, {
        credentialType: "api_key",
        value: secretValue,
        referenceId: "rk_test",
        secret: {
          id: "secret_1",
          kind: "api_key",
          name: "api_key",
          environment: "test",
          scopeKind: "project",
          providerId: "provider_1",
          providerName: "stripe",
          providerDisplayName: "Stripe",
          version: 3
        }
      });
      return;
    }

    jsonResponse(response, 404, { error: "Not found." });
  } catch (error) {
    jsonResponse(response, 500, {
      error: error instanceof Error ? error.message : "Mock API failed."
    });
  }
});

const port = await listen(server);
const stderrChunks = [];
const transport = new StdioClientTransport({
  command: process.execPath,
  args: ["dist/bin/scopehold-mcp.js"],
  cwd: fileURLToPath(new URL("..", import.meta.url)),
  env: {
    PATH: process.env.PATH ?? "",
    NODE_ENV: "test",
    SCOPEHOLD_API_URL: `http://127.0.0.1:${port}`,
    SCOPEHOLD_AGENT_TOKEN: "agt_mcp_test"
  },
  stderr: "pipe"
});

transport.stderr?.on("data", (chunk) => {
  stderrChunks.push(Buffer.from(chunk));
});

const client = new Client({
  name: "scopehold-mcp-smoke",
  version: "0.1.0"
});

try {
  await client.connect(transport);

  const tools = await client.listTools();
  const toolNames = tools.tools.map((tool) => tool.name).sort();

  assert.deepEqual(toolNames, ["list_available_secrets", "resolve_secret"]);

  const inventory = parseTextResult(
    await client.callTool({
      name: "list_available_secrets",
      arguments: {}
    })
  );

  assert.equal(inventory.agent.id, "agent_1");
  assert.deepEqual(inventory.secrets, [
    {
      id: "secret_1",
      kind: "api_key",
      provider: "stripe",
      providerDisplayName: "Stripe",
      name: "api_key",
      environment: "test",
      scopeKind: "project",
      currentVersionNumber: 3,
      updatedAt: "2026-06-10T16:00:00.000Z"
    }
  ]);
  assert.equal(JSON.stringify(inventory).includes(inventoryLeakValue), false);
  assert.equal(JSON.stringify(inventory).includes("should-not-return"), false);

  const denied = await client.callTool({
    name: "resolve_secret",
    arguments: {
      provider: "stripe",
      name: "denied"
    }
  });
  const deniedText = denied.content?.[0]?.type === "text" ? denied.content[0].text : "";

  assert.equal(denied.isError, true);
  assert.match(deniedText, /Secret could not be resolved/);

  const resolved = parseTextResult(
    await client.callTool({
      name: "resolve_secret",
      arguments: {
        provider: "stripe",
        name: "api_key",
        environment: "test"
      }
    })
  );

  assert.equal(resolved.credentialType, "api_key");
  assert.equal(resolved.value, secretValue);
  assert.equal(resolved.secret.providerName, "stripe");

  await client.close();
  await delay(50);

  const stderr = Buffer.concat(stderrChunks).toString("utf8");
  assert.equal(stderr.includes(secretValue), false);
  assert.equal(stderr.includes(inventoryLeakValue), false);
  assert.equal(requests.some((entry) => entry.url === "/resolve/inventory" && entry.method === "GET"), true);
  assert.equal(requests.some((entry) => entry.url === "/resolve" && entry.method === "POST"), true);
  assert.equal(requests.every((entry) => entry.authorization === "Bearer agt_mcp_test"), true);
} finally {
  await client.close().catch(() => {});
  await closeServer(server);
}

console.log("mcp server smoke tests passed");
