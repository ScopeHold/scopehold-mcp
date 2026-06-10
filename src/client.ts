import {
  ScopeHoldResolveError,
  resolveScopeHoldSecret,
  type ResolveSecretResult
} from "./resolve-client.js";

import type { ScopeHoldMcpConfig } from "./config.js";

export type ScopeHoldMcpFetchResponse = {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
  text(): Promise<string>;
};

export type ScopeHoldMcpFetch = (
  url: string,
  init: {
    method: "GET" | "POST";
    headers: Record<string, string>;
    body?: string;
  }
) => Promise<ScopeHoldMcpFetchResponse>;

type InventorySecretPayload = {
  id: string;
  kind: "api_key" | "login_credential";
  provider: string;
  providerDisplayName: string;
  name: string;
  environment: string | null;
  scopeKind: "workspace" | "project" | "agent";
  currentVersionNumber: number;
  updatedAt: string;
};

export interface AvailableSecret {
  id: string;
  kind: "api_key" | "login_credential";
  provider: string;
  providerDisplayName: string;
  name: string;
  environment: string | null;
  scopeKind: "workspace" | "project" | "agent";
  currentVersionNumber: number;
  updatedAt: string;
}

export interface SecretInventoryResult {
  agent: {
    id: string;
    workspaceId: string;
    projectId: string | null;
  };
  secrets: AvailableSecret[];
}

export interface ResolveSecretToolInput {
  provider: string;
  name: string;
  environment?: string;
}

function globalFetch(): ScopeHoldMcpFetch | undefined {
  return (globalThis as { fetch?: ScopeHoldMcpFetch }).fetch;
}

function required(value: string | undefined, label: string): string {
  const trimmed = value?.trim();

  if (!trimmed) {
    throw new ScopeHoldResolveError(400, `${label} is required.`);
  }

  return trimmed;
}

function optional(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

function readErrorMessage(payload: unknown): string | null {
  if (typeof payload !== "object" || payload === null || !("error" in payload)) {
    return null;
  }

  const error = (payload as { error?: unknown }).error;
  if (typeof error === "string" && error.trim()) {
    return error;
  }

  if (typeof error === "object" && error !== null && "message" in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string" && message.trim()) {
      return message;
    }
  }

  return null;
}

async function readApiError(response: ScopeHoldMcpFetchResponse): Promise<ScopeHoldResolveError> {
  try {
    return new ScopeHoldResolveError(
      response.status,
      readErrorMessage(await response.json()) ?? fallbackErrorMessage(response.status)
    );
  } catch {
    return new ScopeHoldResolveError(response.status, fallbackErrorMessage(response.status));
  }
}

function fallbackErrorMessage(status: number): string {
  if (status === 401) {
    return "Authentication failed.";
  }

  if (status === 403) {
    return "The Agent Key is not allowed to inspect available secrets.";
  }

  if (status === 503) {
    return "ScopeHold API is unavailable.";
  }

  return "ScopeHold inventory request failed.";
}

function assertString(value: unknown, label: string): string {
  if (typeof value !== "string") {
    throw new ScopeHoldResolveError(502, `${label} was missing from the inventory response.`);
  }

  return value;
}

function assertNullableString(value: unknown, label: string): string | null {
  if (typeof value === "string" || value === null) {
    return value;
  }

  throw new ScopeHoldResolveError(502, `${label} was invalid in the inventory response.`);
}

function assertSecretKind(value: unknown): "api_key" | "login_credential" {
  if (value === "api_key" || value === "login_credential") {
    return value;
  }

  throw new ScopeHoldResolveError(502, "secret kind was invalid in the inventory response.");
}

function assertScopeKind(value: unknown): "workspace" | "project" | "agent" {
  if (value === "workspace" || value === "project" || value === "agent") {
    return value;
  }

  throw new ScopeHoldResolveError(502, "scope kind was invalid in the inventory response.");
}

function assertNumber(value: unknown, label: string): number {
  if (typeof value === "number") {
    return value;
  }

  throw new ScopeHoldResolveError(502, `${label} was invalid in the inventory response.`);
}

function sanitizeInventorySecret(secret: unknown): AvailableSecret {
  if (typeof secret !== "object" || secret === null) {
    throw new ScopeHoldResolveError(502, "Inventory response contained an invalid secret.");
  }

  const payload = secret as Partial<InventorySecretPayload>;

  return {
    id: assertString(payload.id, "secret id"),
    kind: assertSecretKind(payload.kind),
    provider: assertString(payload.provider, "provider"),
    providerDisplayName: assertString(payload.providerDisplayName, "providerDisplayName"),
    name: assertString(payload.name, "secret name"),
    environment: assertNullableString(payload.environment, "environment"),
    scopeKind: assertScopeKind(payload.scopeKind),
    currentVersionNumber: assertNumber(payload.currentVersionNumber, "currentVersionNumber"),
    updatedAt: assertString(payload.updatedAt, "updatedAt")
  };
}

function assertInventoryResult(payload: unknown): SecretInventoryResult {
  if (typeof payload !== "object" || payload === null) {
    throw new ScopeHoldResolveError(502, "Inventory response was invalid.");
  }

  const result = payload as {
    agent?: {
      id?: unknown;
      workspaceId?: unknown;
      projectId?: unknown;
    };
    secrets?: unknown;
  };

  if (typeof result.agent !== "object" || result.agent === null || !Array.isArray(result.secrets)) {
    throw new ScopeHoldResolveError(502, "Inventory response was invalid.");
  }

  return {
    agent: {
      id: assertString(result.agent.id, "agent id"),
      workspaceId: assertString(result.agent.workspaceId, "agent workspaceId"),
      projectId: assertNullableString(result.agent.projectId, "agent projectId")
    },
    secrets: result.secrets.map(sanitizeInventorySecret)
  };
}

export async function listAvailableSecrets(input: {
  config: ScopeHoldMcpConfig;
  fetchImpl?: ScopeHoldMcpFetch;
}): Promise<SecretInventoryResult> {
  const fetchImpl = input.fetchImpl ?? globalFetch();

  if (!fetchImpl) {
    throw new ScopeHoldResolveError(500, "fetch is not available in this runtime.");
  }

  const response = await fetchImpl(`${required(input.config.apiUrl, "apiUrl").replace(/\/+$/, "")}/resolve/inventory`, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${required(input.config.agentToken, "agentToken")}`,
      Accept: "application/json",
      "User-Agent": "@scopehold/mcp"
    }
  });

  if (!response.ok) {
    throw await readApiError(response);
  }

  return assertInventoryResult(await response.json());
}

export async function resolveSecret(input: {
  config: ScopeHoldMcpConfig;
  args: ResolveSecretToolInput;
  fetchImpl?: ScopeHoldMcpFetch;
}): Promise<ResolveSecretResult> {
  return resolveScopeHoldSecret({
    apiUrl: input.config.apiUrl,
    token: input.config.agentToken,
    provider: required(input.args.provider, "provider"),
    name: required(input.args.name, "name"),
    environment: optional(input.args.environment),
    fetchImpl: input.fetchImpl
  });
}
