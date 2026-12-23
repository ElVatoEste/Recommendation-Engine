import { describe, expect, it } from "bun:test";

import type { PurchaseCreatedEvent } from "../../shared/src/index.ts";
import { ProductStatisticsTracker } from "../../statistics/src/index.ts";
import { AssociationRanker } from "./association-ranker.ts";
import { PopularProductsRanker } from "./popular-products-ranker.ts";

function purchase(
  productId: string,
  occurredAt: string,
  unitPrice = 1,
): PurchaseCreatedEvent {
  return {
    id: `${productId}-${occurredAt}`,
    type: "PurchaseCreated",
    orderId: `${productId}-${occurredAt}`,
    occurredAt,
    items: [{ productId, quantity: 1, unitPrice }],
  };
}

function popular(events: PurchaseCreatedEvent[]) {
  const statistics = new ProductStatisticsTracker();
  for (const event of events) statistics.registerPurchase(event);
  return new PopularProductsRanker().rank(statistics.getAllProductStats());
}

describe("PopularProductsRanker", () => {
  it("orders by its own score and ignores price", () => {
    const ranked = popular([
      purchase("tv", "2026-06-01T00:00:00.000Z", 5000),
      purchase("bread", "2026-06-01T00:00:00.000Z"),
      purchase("bread", "2026-06-01T00:00:00.000Z"),
    ]);

    expect(ranked.map((r) => [r.productId, r.score])).toEqual([
      ["bread", 220],
      ["tv", 110],
    ]);
  });

  it("halves a purchase's weight every 90 days, whatever the arrival order", () => {
    const events = [
      purchase("old", "2026-01-01T00:00:00.000Z"),
      purchase("mixed", "2026-01-01T00:00:00.000Z"),
      purchase("mixed", "2026-04-01T00:00:00.000Z"),
    ];
    const ranked = popular(events);

    expect(ranked.map((r) => [r.productId, r.score])).toEqual([
      ["mixed", 165],
      ["old", 55],
    ]);
    expect(
      popular([...events].reverse()).map((r) => [r.productId, r.score]),
    ).toEqual(ranked.map((r) => [r.productId, r.score]));
  });
});

describe("AssociationRanker", () => {
  it("prefers a well-supported pair over a one-off with a huge lift", () => {
    const counts: Record<string, number> = { source: 100, solid: 500, fluke: 1 };
    const edge = (relatedProductId: string, coPurchaseCount: number) => ({
      productId: "source",
      relatedProductId,
      coPurchaseCount,
    });

    const ranked = new AssociationRanker().rank(
      "source",
      [edge("fluke", 1), edge("solid", 50)],
      (id) => counts[id] ?? 0,
      10_000,
    );

    expect(ranked.map((r) => [r.targetProductId, r.lift])).toEqual([
      ["solid", 10],
      ["fluke", 100],
    ]);
  });
});
