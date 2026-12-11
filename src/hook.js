import { createCache } from './cache.js';
import { checkTargets } from './checks.js';
import { loadConfig } from './config.js';
import { hookReason } from './report.js';
import { targetsFromCommand, targetsFromFileTool } from './targets.js';

export const SHELL_TOOLS = new Set(['Bash', 'PowerShell']);
export const FILE_TOOLS = new Set(['Edit', 'Write', 'MultiEdit']);

export function decisionOutput(decision, reason, { additionalContext, systemMessage } = {}) {
  const out = {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: decision,
      permissionDecisionReason: reason,
    },
  };
  if (additionalContext) out.hookSpecificOutput.additionalContext = additionalContext;
  if (systemMessage) out.systemMessage = systemMessage;
  return out;
}

// Returns the JSON object to print, or null to stay silent (no decision, so
// Claude Code's normal permission flow applies).
export async function runHook(input, ctx = {}) {
  const env = ctx.env || process.env;
  if (env.SLOPGUARD_DISABLE === '1') return null;
  if (!input || typeof input !== 'object') return null;
  const tool = input.tool_name;
  const toolInput = input.tool_input || {};
  const cwd = typeof input.cwd === 'string' && input.cwd ? input.cwd : process.cwd();

  let found;
  if (SHELL_TOOLS.has(tool)) found = targetsFromCommand(String(toolInput.command || ''), cwd);
  else if (FILE_TOOLS.has(tool)) found = targetsFromFileTool(tool, toolInput, cwd);
  else return null;
  if (!found.targets.length) return null;

  const { config, warnings: configWarnings } = loadConfig(cwd, { env });
  const cache = ctx.cache || createCache();
  const outcome = await checkTargets(found.targets, {
    config,
    cache,
    fetchImpl: ctx.fetchImpl,
    timeoutMs: ctx.timeoutMs,
    now: ctx.now,
    env,
  });
  const warnings = [...configWarnings, ...outcome.warnings];
  const systemMessage = warnings.length ? warnings.join('\n') : undefined;

  if (outcome.decision === 'deny') {
    return decisionOutput('deny', hookReason(outcome), { systemMessage });
  }
  if (outcome.decision === 'ask') {
    const reason = hookReason(outcome);
    return decisionOutput('ask', reason, { systemMessage, additionalContext: reason });
  }
  return systemMessage ? { systemMessage } : null;
}
