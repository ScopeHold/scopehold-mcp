export interface ScopeHoldMcpConfig {
  apiUrl: string;
  agentToken: string;
}

function readRequiredEnv(name: string, env: NodeJS.ProcessEnv): string {
  const value = env[name]?.trim();

  if (!value) {
    throw new Error(`${name} is required.`);
  }

  return value;
}

export function readScopeHoldMcpConfig(env: NodeJS.ProcessEnv = process.env): ScopeHoldMcpConfig {
  return {
    apiUrl: readRequiredEnv("SCOPEHOLD_API_URL", env).replace(/\/+$/, ""),
    agentToken: readRequiredEnv("SCOPEHOLD_AGENT_TOKEN", env)
  };
}
