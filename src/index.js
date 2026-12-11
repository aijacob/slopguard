// Programmatic API.
export { checkTargets, evaluate, combine, denyMessage } from './checks.js';
export { parseCommand } from './parse-command.js';
export { parseManifest, diffManifest } from './parse-manifest.js';
export { findTyposquat, damerauLevenshtein } from './typosquat.js';
export { loadConfig, validateConfig, DEFAULTS as CONFIG_DEFAULTS } from './config.js';
export { createCache, cacheRoot } from './cache.js';
export { runHook } from './hook.js';
export { lookup } from './registries/index.js';
export { targetsFromCommand, targetsFromFileTool } from './targets.js';
