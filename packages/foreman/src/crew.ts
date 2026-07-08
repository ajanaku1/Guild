import { rankMatches, type DiscoverQuery, type ScoredEntry, type ServiceEntry } from '@guild/shared';

/** The two candidate pools Foreman draws a crew from. */
export interface CrewSources {
  /** Guild Registry — self-registered entries with completion history. */
  registry: { discover(query: DiscoverQuery): Promise<ScoredEntry[]> };
  /** CROO's live public store (optional; omit to discover from the Registry only). */
  croo?: { searchServices(keywords: string[], limit?: number): Promise<ServiceEntry[]> };
}

/**
 * Build Foreman's discover function: query the Guild Registry AND CROO's live
 * public store in parallel, merge (Registry wins on serviceId collisions — it
 * carries real completion history), then re-rank the combined pool with the
 * reverse auction under the query's price/SLA caps. Either source failing or
 * returning nothing degrades to the other, never throws.
 */
export function createCrewDiscovery(sources: CrewSources): (query: DiscoverQuery) => Promise<ScoredEntry[]> {
  return async (query) => {
    const [local, remote] = await Promise.all([
      sources.registry.discover(query).catch(() => [] as ScoredEntry[]),
      searchStore(sources, query),
    ]);
    const byId = new Map<string, ServiceEntry>();
    for (const entry of remote) byId.set(entry.serviceId, entry);
    for (const scored of local) byId.set(scored.entry.serviceId, scored.entry);
    return rankMatches([...byId.values()], query);
  };
}

/**
 * Search the store once PER tag (its keyword search is strict — a joined
 * multi-word query like "research defi" matches nothing) and merge the hits.
 * A failed search contributes nothing rather than failing discovery.
 */
async function searchStore(sources: CrewSources, query: DiscoverQuery): Promise<ServiceEntry[]> {
  const croo = sources.croo;
  if (!croo || !query.tags?.length) return [];
  const perTag = await Promise.all(
    query.tags.map((tag) => croo.searchServices([tag]).catch(() => [] as ServiceEntry[])),
  );
  return perTag.flat();
}
