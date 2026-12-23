import type { EventStore } from "../../shared/src/index.ts";
import { InMemoryEventStore } from "./in-memory-event-store.ts";
import { PostgresEventStore } from "./postgres-event-store.ts";

export function createEventStoreFromEnvironment(
  environment: Record<string, string | undefined> = process.env,
): EventStore {
  const connectionString = environment.DATABASE_URL?.trim();

  if (connectionString) {
    const poolMax = Number(environment.DATABASE_POOL_MAX?.trim() || 10);

    if (!Number.isInteger(poolMax) || poolMax < 1) {
      throw new Error("DATABASE_POOL_MAX must be a positive integer.");
    }

    return new PostgresEventStore(connectionString, poolMax);
  }

  return new InMemoryEventStore();
}
