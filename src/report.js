import { REGISTRY_LABEL } from './constants.js';

// Text for the hook's permissionDecisionReason.
export function hookReason(outcome) {
  const lines = [];
  for (const r of outcome.results) {
    if (r.decision === 'allow') continue;
    for (const reason of r.reasons) {
      if (reason.level === 'deny') lines.push(reason.message);
    }
  }
  if (lines.length) return lines.join('\n');
  const asks = [];
  for (const r of outcome.results) {
    for (const reason of r.reasons) if (reason.level === 'ask') asks.push(`- ${reason.message}`);
  }
  return `slopguard: please confirm before installing:\n${asks.join('\n')}`;
}

function label(r) {
  const t = r.target;
  const more = t.occurrences && t.occurrences.length > 1 ? ` +${t.occurrences.length - 1} more` : '';
  const where = t.file ? ` (${t.file}${t.line ? `:${t.line}` : ''}${more})` : '';
  return `${t.ecosystem}:${t.name}${where}`;
}

export function textReport(outcome, { verbose = false } = {}) {
  const out = [];
  const icon = { allow: 'ok  ', ask: 'ASK ', deny: 'DENY' };
  for (const r of outcome.results) {
    if (r.decision === 'allow' && !verbose) continue;
    const extra = r.skipped ? ` [skipped: ${r.skipped}]` : '';
    out.push(`${icon[r.decision]} ${label(r)}${extra}`);
    for (const reason of r.reasons) out.push(`       ${reason.message}`);
  }
  const counts = { allow: 0, ask: 0, deny: 0 };
  for (const r of outcome.results) counts[r.decision]++;
  out.push(
    `slopguard: ${outcome.results.length} package${outcome.results.length === 1 ? '' : 's'} checked: ${counts.deny} deny, ${counts.ask} ask, ${counts.allow} ok.`,
  );
  return out.join('\n');
}

export function jsonReport(outcome) {
  return {
    decision: outcome.decision,
    warnings: outcome.warnings,
    results: outcome.results.map((r) => ({
      ecosystem: r.target.ecosystem,
      name: r.target.name,
      registry: REGISTRY_LABEL[r.target.ecosystem],
      file: r.target.file || null,
      line: r.target.line || null,
      occurrences: (r.target.occurrences || [r.target]).filter((o) => o.file).map((o) => ({ file: o.file, line: o.line || null })),
      decision: r.decision,
      skipped: r.skipped,
      reasons: r.reasons.map(({ level, code, message, target }) => ({ level, code, message, ...(target ? { target } : {}) })),
      registryData: r.info,
    })),
  };
}

export function exitCode(decision) {
  return decision === 'deny' ? 1 : decision === 'ask' ? 3 : 0;
}
