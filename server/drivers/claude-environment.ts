import { stripCredentialEnv, stripWorkspaceCredentialEnv } from "../config.ts";
import { augmentedPath } from "../env-path.ts";
import { BASH_MAX_TIMEOUT_MS } from "../system-prompt.ts";
import { engineHomes } from "../engine-homes/engine-homes.ts";
import { AWS_CREDENTIAL_ENV_KEYS } from "./claude-bedrock-aws.ts";
import { resolveClaudeConfigDir } from "./claude-hooks.ts";
import { withoutSessionNaming } from "./claude-session-naming.ts";
import { applyClaudeInject } from "./local-inject.ts";

/** Parent-session credentials/routing a named account must not inherit. */
export const CLAUDE_ACCOUNT_ENV_KEYS = [
  "CLAUDE_CODE_OAUTH_TOKEN",
  "CLAUDE_CODE_OAUTH_REFRESH_TOKEN",
  "CLAUDE_CODE_OAUTH_SCOPES",
  "CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR",
  "CLAUDE_CODE_API_KEY_FILE_DESCRIPTOR",
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_BASE_URL",
  "ANTHROPIC_CUSTOM_HEADERS",
  "CLAUDE_CODE_USE_BEDROCK",
  "CLAUDE_CODE_USE_VERTEX",
  "CLAUDE_CODE_USE_FOUNDRY",
] as const;

/** The CLI environment shared by auth probes and turns, so a probe never reports an API-key login
 * that the turn would strip. */
export function claudeEnvironment(
  model?: string | null,
  source: NodeJS.ProcessEnv = process.env,
  configDir?: string,
  instanceEnvironment: NodeJS.ProcessEnv = {},
  endpoint = false, bedrock = false, teamHomes = engineHomes.active(),
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { BASH_MAX_TIMEOUT_MS: String(BASH_MAX_TIMEOUT_MS), ...source, PATH: augmentedPath(), NPM_CONFIG_LOGLEVEL: "error" };
  if (configDir?.trim()) env.CLAUDE_CONFIG_DIR = resolveClaudeConfigDir(configDir, env);
  else if (env.CLAUDE_CONFIG_DIR) env.CLAUDE_CONFIG_DIR = resolveClaudeConfigDir(undefined, env);
  if (configDir?.trim() || endpoint || bedrock) {
    for (const key of bedrock ? [...CLAUDE_ACCOUNT_ENV_KEYS, ...AWS_CREDENTIAL_ENV_KEYS] : CLAUDE_ACCOUNT_ENV_KEYS) {
      // Subscription OAuth always comes from this account's own login, never the parent's.
      if (key.startsWith("CLAUDE_CODE_OAUTH_") || key.endsWith("_FILE_DESCRIPTOR") || !Object.hasOwn(instanceEnvironment, key)) {
        delete env[key];
      }
    }
  }
  // Security: on a Team Cloud each person's turns run on their own sign-in in their own engine home; a subscription
  // token from the environment would run every member on one person's plan.
  if (teamHomes) for (const key of CLAUDE_ACCOUNT_ENV_KEYS) if (key.startsWith("CLAUDE_CODE_OAUTH_")) delete env[key];
  delete env.CLAUDECODE;
  delete env.CLAUDE_CODE_ENTRYPOINT; withoutSessionNaming(env);
  stripWorkspaceCredentialEnv(env);
  const applied = applyClaudeInject(env, model);
  // An inherited ANTHROPIC_API_KEY would flip a subscription login to pay-as-you-go.
  if (!applied.injected && !instanceEnvironment.ANTHROPIC_API_KEY) stripCredentialEnv(env, ["ANTHROPIC_API_KEY"]);
  return env;
}
