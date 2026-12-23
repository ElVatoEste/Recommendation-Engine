import { describe, expect, it } from "bun:test";

import type { RecommendationEvent } from "../../shared/src/index.ts";
import { InMemoryEventStore } from "../../storage/src/index.ts";
import { RecommendationEngine } from "./recommendation-engine.ts";

const seedEvents: RecommendationEvent[] = [
  {
    id: "evt-1",
    type: "PurchaseCreated",
    orderId: "ord-1",
    customerId: "customer-1",
    occurredAt: "2026-07-04T10:00:00.000Z",
    items: [
      { productId: "bread", quantity: 1, unitPrice: 2.5 },
      { productId: "milk", quantity: 1, unitPrice: 1.8 },
    ],
  },
  {
    id: "evt-2",
    type: "PurchaseCreated",
    orderId: "ord-2",
    customerId: "customer-2",
    occurredAt: "2026-07-04T10:05:00.000Z",
    items: [
      { productId: "bread", quantity: 1, unitPrice: 2.5 },
      { productId: "milk", quantity: 1, unitPrice: 1.8 },
    ],
  },
  {
    id: "evt-3",
    type: "PurchaseCreated",
    orderId: "ord-3",
    customerId: "customer-3",
    occurredAt: "2026-07-04T10:10:00.000Z",
    items: [
      { productId: "bread", quantity: 1, unitPrice: 2.5 },
      { productId: "butter", quantity: 1, unitPrice: 4.1 },
    ],
  },
  {
    id: "evt-4",
    type: "PurchaseCreated",
    orderId: "ord-4",
    customerId: "customer-4",
    occurredAt: "2026-07-04T10:15:00.000Z",
    items: [{ productId: "milk", quantity: 1, unitPrice: 1.8 }],
  },
  {
    id: "evt-5",
    type: "ProductViewed",
    productId: "bread",
    customerId: "customer-5",
    occurredAt: "2026-07-04T10:16:00.000Z",
  },
];

describe("RecommendationEngine", () => {
  it("ingests generic events and computes popular products, graph edges, and associations", async () => {
    const engine = new RecommendationEngine(new InMemoryEventStore());

    await engine.initialize();

    for (const event of seedEvents) {
      await engine.ingestEvent(event);
    }

    const snapshot = engine.getSnapshot();
    expect(snapshot.totalEvents).toBe(5);
    expect(snapshot.totalPurchases).toBe(4);
    expect(snapshot.uniqueProducts).toBe(3);
    expect(snapshot.productStats[0]?.productId).toBe("bread");
    expect(snapshot.productStats[0]?.purchaseCount).toBe(3);

    const popular = engine.getPopularProducts(2);
    expect(popular).toHaveLength(2);
    // Three purchases each, but milk's last one is more recent.
    expect(popular[0]?.productId).toBe("milk");
    expect(popular[1]?.productId).toBe("bread");

    const graph = engine.getCoPurchases("bread", 5);
    expect(graph).toEqual([
      {
        productId: "bread",
        relatedProductId: "milk",
        coPurchaseCount: 2,
      },
      {
        productId: "bread",
        relatedProductId: "butter",
        coPurchaseCount: 1,
      },
    ]);

    const associations = engine.getAssociations("bread", 5);
    expect(associations[0]?.targetProductId).toBe("butter");
    expect(associations[0]?.coPurchaseCount).toBe(1);
    expect(associations[0]?.support).toBe(0.25);
    expect(associations[0]?.confidence).toBe(0.3333);
    expect(associations[0]?.lift).toBe(1.3333);
  });

  it("replays persisted events from the store on initialize", async () => {
    const store = new InMemoryEventStore(seedEvents.slice(0, 2));
    const engine = new RecommendationEngine(store);

    await engine.initialize();

    const snapshot = engine.getSnapshot();
    expect(snapshot.totalEvents).toBe(2);
    expect(snapshot.totalPurchases).toBe(2);
    expect(snapshot.uniqueProducts).toBe(2);

    await engine.ingestEvent(seedEvents[2]);

    expect(engine.getSnapshot().totalEvents).toBe(3);
    expect(engine.getProductStats("bread")?.purchaseCount).toBe(3);
  });

  it("lets recommendation feedback reorder associations", async () => {
    const engine = new RecommendationEngine(new InMemoryEventStore());

    await engine.initialize();

    for (const event of seedEvents) {
      await engine.ingestEvent(event);
    }

    const before = engine.getAssociations("bread", 5);
    expect(before[0]?.targetProductId).toBe("butter");
    expect(before[0]?.feedbackFactor).toBe(1);
    // Smoothed lift: (1 observed + 2) / (0.75 expected + 2).
    expect(before[0]?.adjustedScore).toBe(1.0909);

    // Ignore the bread -> butter recommendation twice: factor drops below 1
    // and butter's adjusted score falls under milk's.
    for (const id of ["fb-1", "fb-2"]) {
      await engine.ingestEvent({
        id,
        type: "RecommendationIgnored",
        occurredAt: "2026-07-04T11:00:00.000Z",
        recommendationProductId: "butter",
        sourceProductId: "bread",
      });
    }

    const after = engine.getAssociations("bread", 5);
    const butter = after.find((item) => item.targetProductId === "butter");

    expect(butter?.feedbackFactor).toBeLessThan(1);
    expect(butter?.adjustedScore).toBeLessThan(butter?.lift ?? 0);
    expect(after[0]?.targetProductId).toBe("milk");

    const stats = engine.getFeedbackStats();
    expect(stats.find((s) => s.targetProductId === "butter")?.ignored).toBe(2);
  });

  it("builds customer profiles, collaborative recs, and a graph", async () => {
    const engine = new RecommendationEngine(new InMemoryEventStore());

    await engine.initialize();

    for (const event of seedEvents) {
      await engine.ingestEvent(event);
    }

    expect(engine.getSnapshot().uniqueCustomers).toBe(4);

    const profile = engine.getCustomerProfile("customer-1");
    expect(profile?.uniqueProducts).toBe(2);
    expect(profile?.products.map((p) => p.productId)).toEqual(["bread", "milk"]);

    // customer-4 bought only milk; customer-1 and customer-2 (bread + milk)
    // are the neighbors, so bread is recommended.
    const recs = engine.getCustomerRecommendations("customer-4");
    expect(recs[0]?.productId).toBe("bread");
    expect(recs[0]?.supportingCustomers).toBe(2);

    const graph = engine.getGraph();
    const breadMilk = graph.edges.find(
      (edge) => edge.source === "bread" && edge.target === "milk",
    );
    expect(breadMilk?.weight).toBe(2);
    expect(graph.nodes.find((node) => node.id === "bread")?.purchaseCount).toBe(3);
  });

  it("produces hybrid recommendations excluding owned products", async () => {
    const engine = new RecommendationEngine(new InMemoryEventStore());

    await engine.initialize();

    for (const event of seedEvents) {
      await engine.ingestEvent(event);
    }

    // customer-4 owns only milk; bread should surface via association +
    // collaborative signals and milk must never be recommended back.
    const hybrid = engine.getHybridRecommendations("customer-4", 5);

    expect(hybrid.length).toBeGreaterThan(0);
    expect(hybrid.some((r) => r.productId === "milk")).toBe(false);
    expect(hybrid[0]?.productId).toBe("bread");
    expect(hybrid[0]?.score).toBeGreaterThan(0);
    expect(hybrid[0]?.score).toBeLessThanOrEqual(1);
    expect(hybrid[0]?.components).toHaveProperty("collaborative");
  });

  it("counts a product repeated across order lines as one purchase", async () => {
    const engine = new RecommendationEngine(new InMemoryEventStore());
    await engine.ingestEvent({
      id: "split",
      type: "PurchaseCreated",
      orderId: "split",
      customerId: "c",
      occurredAt: "2026-07-04T10:00:00.000Z",
      items: [
        { productId: "eggs", quantity: 1, unitPrice: 3 },
        { productId: "eggs", quantity: 2, unitPrice: 2 },
        { productId: "milk", quantity: 1, unitPrice: 1 },
      ],
    });

    expect(engine.getProductStats("eggs")).toMatchObject({
      purchaseCount: 1,
      recentPurchaseCount: 1,
      quantitySold: 3,
      recentQuantitySold: 3,
      revenue: 7,
    });
    expect(engine.getAssociations("eggs")[0]?.confidence).toBe(1);
    expect(engine.getTrends().find((t) => t.productId === "eggs")?.recentCount).toBe(1);

    const profile = engine.getCustomerProfile("c");
    expect(profile?.products[0]).toEqual({ productId: "eggs", purchaseCount: 1 });
    expect(profile?.totalSpend).toBe(8);
  });

  it("ignores an event that was already ingested", async () => {
    const engine = new RecommendationEngine(new InMemoryEventStore());
    let notified = 0;
    engine.subscribe(() => {
      notified += 1;
    });

    expect(await engine.ingestEvent(seedEvents[0])).toBe(true);
    expect(await engine.ingestEvent(seedEvents[0])).toBe(false);

    expect(engine.getSnapshot().totalEvents).toBe(1);
    expect(engine.getProductStats("bread")?.purchaseCount).toBe(1);
    expect(notified).toBe(1);
  });

  it("keeps experiments and their outcomes across a restart", async () => {
    const outcome = (id: string, experimentId: string): RecommendationEvent => ({
      id,
      type: "RecommendationAccepted",
      occurredAt: "2020-01-01T00:00:00.000Z",
      recommendationProductId: "milk",
      metadata: { experimentId, variantId: "a" },
    });
    const custom = { id: "custom", variants: [{ id: "a", allocation: 1 }] };
    // The outcome precedes the definition, as it can after an ordered replay.
    const store = new InMemoryEventStore([
      outcome("o-1", "custom"),
      outcome("o-2", "built-in"),
    ]);
    await new RecommendationEngine(store).defineExperiment(custom);

    const restarted = new RecommendationEngine(store, [
      { ...custom, id: "built-in" },
    ]);
    await restarted.initialize();

    expect(restarted.getExperimentReport("custom")?.variants[0]?.acceptances).toBe(1);
    expect(restarted.getExperimentReport("built-in")?.variants[0]?.acceptances).toBe(1);
  });

  it("rejects an invalid experiment before storing it", async () => {
    const store = new InMemoryEventStore();
    const engine = new RecommendationEngine(store);

    await expect(engine.defineExperiment({ id: "bad", variants: [] })).rejects.toThrow(
      "at least one variant",
    );
    expect(await store.count()).toBe(0);
  });

  it("rejects invalid events before storing them", async () => {
    const store = new InMemoryEventStore();
    const engine = new RecommendationEngine(store);
    const [valid] = seedEvents;

    for (const occurredAt of ["ayer", "2099-01-01T00:00:00.000Z"]) {
      await expect(engine.ingestEvent({ ...valid, occurredAt })).rejects.toThrow(
        "Event.occurredAt",
      );
    }
    await expect(
      engine.ingestEvent({ ...valid, items: [] } as RecommendationEvent),
    ).rejects.toThrow("at least one item");

    expect(await store.count()).toBe(0);
    expect(engine.getSnapshot().totalEvents).toBe(0);
  });

  it("hands subscribers the normalized event", async () => {
    const engine = new RecommendationEngine(new InMemoryEventStore());
    const received: string[] = [];
    engine.subscribe((event) => received.push(event.occurredAt));

    await engine.ingestEvent({
      ...seedEvents[0],
      occurredAt: "2026-07-04T10:00:00-06:00",
    });
    expect(received).toEqual(["2026-07-04T16:00:00.000Z"]);
  });

  it("refreshes product similarity after a purchase", async () => {
    const engine = new RecommendationEngine(new InMemoryEventStore());
    await engine.ingestEvent(seedEvents[0]);
    expect(engine.getSimilarProducts("milk")).toEqual([]);

    // bread + butter makes butter share milk's context.
    await engine.ingestEvent(seedEvents[2]);
    expect(engine.getSimilarProducts("milk")[0]?.productId).toBe("butter");
  });

  it("benchmarks the served rankers without mutating the live engine", async () => {
    const engine = new RecommendationEngine(new InMemoryEventStore(seedEvents));
    await engine.initialize();
    const before = engine.getSnapshot();

    const report = await engine.evaluate(3);

    expect(report.customersEvaluated).toBe(3);
    expect(report.strategies.map((s) => s.strategy).sort()).toEqual([
      "collaborative",
      "embedding",
      "hybrid",
      "popular",
    ]);
    expect(engine.getSnapshot()).toEqual(before);
  });
});
