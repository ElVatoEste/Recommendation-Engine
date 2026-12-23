import type { EventStore, RecommendationEvent } from "../../shared/src/index.ts";

export class InMemoryEventStore implements EventStore {
  private readonly events = new Map<string, RecommendationEvent>();

  constructor(initialEvents: RecommendationEvent[] = []) {
    for (const event of initialEvents) {
      if (!this.events.has(event.id)) this.events.set(event.id, event);
    }
  }

  async append(event: RecommendationEvent): Promise<boolean> {
    if (this.events.has(event.id)) {
      return false;
    }

    this.events.set(event.id, event);
    return true;
  }

  async getAll(): Promise<RecommendationEvent[]> {
    return [...this.events.values()];
  }

  async count(): Promise<number> {
    return this.events.size;
  }

  async close(): Promise<void> {
    // No resources to release for the in-memory store.
  }
}
