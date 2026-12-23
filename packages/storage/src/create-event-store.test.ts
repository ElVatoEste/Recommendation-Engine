import { expect, it } from "bun:test";

import { createEventStoreFromEnvironment } from "./create-event-store.ts";
import { InMemoryEventStore } from "./in-memory-event-store.ts";
import { PostgresEventStore } from "./postgres-event-store.ts";

const DATABASE_URL = "postgres://app:app@localhost:5432/unused";

it("picks the store from the environment", () => {
  expect(createEventStoreFromEnvironment({})).toBeInstanceOf(InMemoryEventStore);
  // The pool connects lazily, so no database is needed here.
  expect(
    createEventStoreFromEnvironment({ DATABASE_URL, DATABASE_POOL_MAX: "3" }),
  ).toBeInstanceOf(PostgresEventStore);
});

it("rejects an invalid pool size", () => {
  for (const DATABASE_POOL_MAX of ["0", "-1", "2.5", "many"]) {
    expect(() =>
      createEventStoreFromEnvironment({ DATABASE_URL, DATABASE_POOL_MAX }),
    ).toThrow("DATABASE_POOL_MAX");
  }
});
