import type { ProviderHandler } from '@guild/shared';
import { renderDossier, INLINE_LIMIT_BYTES } from './dossier.js';
import type { OrchestrateInput } from './orchestrate.js';
import type { Dossier } from './types.js';

export type RunFn = (input: OrchestrateInput) => Promise<Dossier>;

/** Uploads a large dossier and returns a download URL (wraps CAP uploadFile/getDownloadURL). */
export type UploadFn = (fileName: string, text: string) => Promise<string>;

export interface HandlerDefaults {
  budgetUsdc: string;
  foremanSlaSec: number;
}

/**
 * Build the Foreman provider handler: parse an order's goal + budget, run the
 * full orchestration, and deliver the rendered dossier. A run failure delivers an
 * error dossier rather than throwing, so the order settles instead of refunding.
 * Dossiers over the inline limit are uploaded and delivered as a download pointer.
 */
export function createDossierHandler(run: RunFn, defaults: HandlerDefaults, upload?: UploadFn): ProviderHandler {
  return async (job) => {
    const input = parseGoal(job.requirements, defaults);
    let markdown: string;
    try {
      markdown = renderDossier(await run(input));
    } catch (err) {
      return { deliverableText: errorDossier(input.goal, err) };
    }
    return deliver(markdown, input.goal, upload);
  };
}

/** Inline the dossier, or upload it and return a pointer when it exceeds the inline limit. */
async function deliver(markdown: string, goal: string, upload?: UploadFn): Promise<{ deliverableText: string }> {
  if (upload && Buffer.byteLength(markdown, 'utf8') > INLINE_LIMIT_BYTES) {
    const url = await upload(`dossier-${Date.now()}.md`, markdown);
    return { deliverableText: JSON.stringify({ goal, dossierUrl: url }) };
  }
  return { deliverableText: markdown };
}

/** Accept a plain-string goal or JSON {goal, budget, slaSec}; fall back to tier defaults. */
function parseGoal(requirements: string, defaults: HandlerDefaults): OrchestrateInput {
  const parsed = tryJson(requirements);
  if (!parsed) {
    return { goal: requirements, budgetUsdc: defaults.budgetUsdc, foremanSlaSec: defaults.foremanSlaSec };
  }
  const goal = typeof parsed.goal === 'string' && parsed.goal ? parsed.goal : requirements;
  const budgetUsdc = typeof parsed.budget === 'string' ? parsed.budget : defaults.budgetUsdc;
  const foremanSlaSec = typeof parsed.slaSec === 'number' ? parsed.slaSec : defaults.foremanSlaSec;
  return { goal, budgetUsdc, foremanSlaSec };
}

function tryJson(text: string): Record<string, unknown> | null {
  try {
    const raw: unknown = JSON.parse(text);
    return raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function errorDossier(goal: string, err: unknown): string {
  const detail = err instanceof Error ? err.message : 'unknown error';
  return `# Dossier — ${goal}\n\nThis request could not be completed: ${detail}\n`;
}
