import { extractJson, type LlmClient } from '@guild/shared';
import type { Plan, Subtask } from './types.js';

const PLAN_SYSTEM =
  'You are a general contractor decomposing a goal into independent subtasks, each ' +
  'fulfillable by one specialist agent. Give 3–6 subtasks. For each: a short description, ' +
  '1–3 lowercase search keywords, and a one-line spec of what a correct deliverable must contain. ' +
  'The keywords are run against a marketplace keyword search over service listings, so each must be ' +
  'a word a relevant listing would actually contain: prefer DOMAIN TOPICS from the goal ' +
  '(e.g. stablecoin, ethereum, depeg, yield, sentiment, news) over generic skills like ' +
  '"research" or "analysis" — a generic keyword surfaces unrelated services. ' +
  'Include at least one topic word from the goal in every subtask\'s keywords. ' +
  'Reply with ONLY JSON: {"subtasks":[{"description":string,"tags":[string],"spec":string}]}.';

/** Decompose a plain-English goal + budget into a discovery/subcontracting plan. */
export async function planGoal(llm: LlmClient, goal: string, budgetUsdc: string): Promise<Plan> {
  const prompt = `GOAL:\n${goal}\n\nBUDGET: ${budgetUsdc} USDC total across all subcontracts.`;
  const text = await llm.complete(prompt, { system: PLAN_SYSTEM });
  const subtasks = parseSubtasks(text);
  if (subtasks.length === 0) throw new Error('planning failed: no valid subtasks produced');
  return { subtasks };
}

/** Parse subtasks from the model's JSON, tolerating fences and dropping malformed entries. */
function parseSubtasks(text: string): Subtask[] {
  const raw = extractJson(text);
  if (!raw || typeof raw !== 'object') return [];
  const list = (raw as { subtasks?: unknown }).subtasks;
  if (!Array.isArray(list)) return [];
  return list.flatMap((item, i) => toSubtask(item, i));
}

function toSubtask(item: unknown, index: number): Subtask[] {
  if (!item || typeof item !== 'object') return [];
  const r = item as Record<string, unknown>;
  const description = typeof r.description === 'string' ? r.description : '';
  const spec = typeof r.spec === 'string' ? r.spec : '';
  const tags = normalizeTags(r.tags);
  if (!description || !spec || tags.length === 0) return [];
  return [{ id: `t${index + 1}`, description, tags, spec }];
}

/** Lowercase, trim, and de-duplicate skill tags. */
function normalizeTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  for (const tag of raw) {
    if (typeof tag === 'string' && tag.trim()) seen.add(tag.trim().toLowerCase());
  }
  return [...seen];
}
