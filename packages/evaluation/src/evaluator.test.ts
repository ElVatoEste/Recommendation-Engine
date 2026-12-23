import { describe, expect, it } from "bun:test";

import type { RecommendationEvent } from "../../shared/src/index.ts";
import { Evaluator } from "./evaluator.ts";

function purchase(customerId: string, productIds: string[]): RecommendationEvent {
  return {
    id: `evt-${customerId}`,
    type: "PurchaseCreated",
    orderId: `ord-${customerId}`,
    customerId,
    occurredAt: "2026-07-04T10:00:00.000Z",
    items: productIds.map((productId) => ({ productId, quantity: 1 })),
  };
}

describe("Evaluator", () => {
  it("scores each strategy on the hidden products", async () => {
    // eggs is the least bought product shared by a and b, so it is hidden.
    const report = await new Evaluator().evaluate({
      events: [
        purchase("a", ["bread", "milk", "eggs"]),
        purchase("b", ["bread", "milk", "eggs"]),
        purchase("c", ["bread", "milk"]),
        purchase("d", ["coffee", "sugar"]),
      ],
      k: 2,
      train: () => ({
        second: (customerId) => (customerId === "c" ? [] : ["ham", "eggs"]),
        never: () => ["ham"],
      }),
    });

    // d is skipped: nobody else bought coffee or sugar.
    expect(report.customersEvaluated).toBe(3);
    expect(report.strategies).toEqual([
      { strategy: "second", hitRate: 0.6667, mrr: 0.3333, precision: 0.3333 },
      { strategy: "never", hitRate: 0, mrr: 0, precision: 0 },
    ]);
  });

  it("never trains on the purchase or feedback it hides", async () => {
    const events: RecommendationEvent[] = [
      purchase("a", ["bread", "eggs"]),
      purchase("b", ["bread", "eggs"]),
      purchase("c", ["bread"]),
      {
        id: "fb-a",
        type: "RecommendationAccepted",
        customerId: "a",
        occurredAt: "2026-07-04T10:00:00.000Z",
        recommendationProductId: "eggs",
      },
    ];
    const trainings: RecommendationEvent[][] = [];

    await new Evaluator().evaluate({
      events,
      k: 1,
      train: (training) => {
        trainings.push(training);
        return {};
      },
    });

    // One fold per customer here: a's fold loses a's eggs, b's fold b's.
    expect(trainings).toHaveLength(2);
    expect(trainings[0]).toEqual([
      { ...events[0], items: [{ productId: "bread", quantity: 1 }] } as RecommendationEvent,
      events[1],
      events[2],
    ]);
    expect(trainings[1]).toContainEqual(events[0]);
    expect(trainings[1]).toContainEqual(events[3]);
  });

  it("evaluates nobody when customers have fewer than two products", async () => {
    const report = await new Evaluator().evaluate({
      events: [purchase("a", ["bread"]), purchase("b", ["bread"])],
      k: 5,
      train: () => ({ any: () => ["bread"] }),
    });

    expect(report).toEqual({ k: 5, customersEvaluated: 0, strategies: [] });
  });
});
