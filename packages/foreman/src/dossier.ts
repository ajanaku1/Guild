import type { Dossier, Finding, Gap } from './types.js';

/** Byte size beyond which the dossier should be uploaded rather than delivered inline. */
export const INLINE_LIMIT_BYTES = 100_000;

/** Render a dossier as a human-readable Markdown brief with on-chain receipts. */
export function renderDossier(dossier: Dossier): string {
  const sections = [
    `# Dossier — ${dossier.goal}`,
    dossier.summary.trim(),
    '## Verified findings',
    dossier.findings.length ? dossier.findings.map(renderFinding).join('\n\n') : '_No findings completed._',
  ];
  if (dossier.gaps.length) {
    sections.push('## Gaps', dossier.gaps.map(renderGap).join('\n'));
  }
  sections.push('## Accounting', renderAccounting(dossier));
  return sections.join('\n\n') + '\n';
}

function renderFinding(f: Finding): string {
  const verdict = f.verdict ? `${f.verdict.verdict} (confidence ${f.verdict.confidence}, hash ${f.verdict.hashMatch ? 'match' : 'MISMATCH'})` : 'unverified';
  return [
    `### ${f.subtask.description}`,
    `- Provider: \`${f.serviceId}\``,
    `- Notary verdict: **${verdict}**`,
    `- Pay tx: \`${f.payTxHash}\` · content hash: \`${f.contentHash}\``,
    '',
    f.deliverable,
  ].join('\n');
}

function renderGap(g: Gap): string {
  return `- **${g.subtask.description}** — ${g.reason}`;
}

function renderAccounting(dossier: Dossier): string {
  const receipts = dossier.receipts.length ? dossier.receipts.map((r) => `\`${r}\``).join(', ') : 'none';
  return `- Total subcontract spend: **${dossier.totalSpentUsdc} USDC**\n- Receipts: ${receipts}`;
}
