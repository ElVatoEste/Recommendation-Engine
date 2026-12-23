import { describe, expect, it } from "bun:test";

import { HybridRecommender } from "./hybrid-recommender.ts";

const recommender = new HybridRecommender();

function signals() {
  return {
    popularity: new Map([
      ["a", 100],
      ["b", 50],
    ]),
    association: new Map([
      ["b", 2],
      ["c", 1],
    ]),
    collaborative: new Map([
      ["c", 0.6],
      ["a", 0.3],
    ]),
    trend: new Map<string, number>(),
    embedding: new Map([["b", 0.5]]),
  };
}

describe("HybridRecommender", () => {
  it("blends normalized signals with default weights", () => {
    const result = recommender.compose(signals());

    // Default weights pop .12 / assoc .24 / collab .28 / trend .16 / emb .2
    // b = .12*0.5(pop)   + .24*1(assoc) + .2*1(emb) = 0.5
    // c = .24*0.5(assoc) + .28*1(collab)            = 0.4
    // a = .12*1(pop)     + .28*0.5(collab)          = 0.26
    expect(result.map((r) => [r.productId, r.score])).toEqual([
      ["b", 0.5],
      ["c", 0.4],
      ["a", 0.26],
    ]);
    expect(result[0]?.components.embedding).toBe(1);
    expect(result[1]?.reason).toContain("clientes similares");
  });

  it("respects custom weights", () => {
    const result = recommender.compose(signals(), 10, {
      popularity: 1,
      association: 0,
      collaborative: 0,
      trend: 0,
      embedding: 0,
    });

    // Pure popularity: a (100) then b (50); c has no popularity signal.
    expect(result.map((r) => r.productId)).toEqual(["a", "b"]);
    expect(result[0]?.score).toBe(1);
  });

  it("drops zero-score candidates and honors the limit", () => {
    const result = recommender.compose(signals(), 2);
    expect(result).toHaveLength(2);
    expect(result.every((r) => r.score > 0)).toBe(true);
  });
});
