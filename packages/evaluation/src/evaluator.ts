import type {
  EvaluationReport,
  EvaluationStrategyResult,
  RecommendationEvent,
} from "../../shared/src/index.ts";

/** Top-k product ids for a customer, as the trained strategy would serve them. */
export type RankFn = (customerId: string, k: number) => string[];

export interface EvaluationInput {
  events: RecommendationEvent[];
  k: number;
  /** Builds the strategies under test from the training events only. */
  train: (events: RecommendationEvent[]) => Record<string, RankFn>;
}

interface Accumulator {
  hits: number;
  reciprocalRank: number;
  folds: number;
}

const FOLDS = 5;

/**
 * Offline leave-one-out benchmark with cross-validation.
 *
 * Every customer with at least two products gets one hidden: the least popular
 * one that somebody else also bought (nothing could recover a product no other
 * customer has). Customers are split into folds; for each fold the strategies
 * are trained from scratch without that fold's hidden purchases, so no signal
 * has seen the answer. Reported metrics are hit-rate@k, MRR, and precision@k.
 */
export class Evaluator {
  async evaluate({ events, k, train }: EvaluationInput): Promise<EvaluationReport> {
    const heldOut = [...this.pickHeldOut(events)];
    const accumulators = new Map<string, Accumulator>();

    for (let fold = 0; fold < Math.min(FOLDS, heldOut.length); fold += 1) {
      const hidden = new Map(heldOut.filter((_, index) => index % FOLDS === fold));
      const strategies = Object.entries(train(withoutHidden(events, hidden)));

      for (const [customerId, productId] of hidden) {
        for (const [name, rank] of strategies) {
          const position = rank(customerId, k).slice(0, k).indexOf(productId);
          const accumulator = accumulators.get(name) ?? {
            hits: 0,
            reciprocalRank: 0,
            folds: 0,
          };
          accumulator.folds += 1;
          if (position >= 0) {
            accumulator.hits += 1;
            accumulator.reciprocalRank += 1 / (position + 1);
          }
          accumulators.set(name, accumulator);
        }

        // Yield between customers so a long benchmark does not block the server.
        await new Promise((resolve) => setImmediate(resolve));
      }
    }

    const strategies: EvaluationStrategyResult[] = [...accumulators.entries()]
      .map(([strategy, acc]) => ({
        strategy,
        hitRate: ratio(acc.hits, acc.folds),
        mrr: ratio(acc.reciprocalRank, acc.folds),
        precision: ratio(acc.hits, acc.folds * k),
      }))
      .sort((left, right) => right.hitRate - left.hitRate || right.mrr - left.mrr);

    return { k, customersEvaluated: heldOut.length, strategies };
  }

  /** Customer id -> product hidden from training. */
  private pickHeldOut(events: RecommendationEvent[]): Map<string, string> {
    const productsByCustomer = new Map<string, Set<string>>();
    const buyers = new Map<string, number>();

    for (const event of events) {
      if (event.type !== "PurchaseCreated" || !event.customerId) continue;

      const products = productsByCustomer.get(event.customerId) ?? new Set();
      productsByCustomer.set(event.customerId, products);

      for (const { productId } of event.items) {
        if (products.has(productId)) continue;
        products.add(productId);
        buyers.set(productId, (buyers.get(productId) ?? 0) + 1);
      }
    }

    const heldOut = new Map<string, string>();
    for (const [customerId, products] of productsByCustomer) {
      if (products.size < 2) continue;

      const [candidate] = [...products]
        .filter((productId) => buyers.get(productId)! > 1)
        .sort(
          (left, right) =>
            buyers.get(left)! - buyers.get(right)! || left.localeCompare(right),
        );
      if (candidate) heldOut.set(customerId, candidate);
    }

    return heldOut;
  }
}

/** Drops each hidden product from its customer's purchases and feedback. */
function withoutHidden(
  events: RecommendationEvent[],
  hidden: Map<string, string>,
): RecommendationEvent[] {
  return events.flatMap((event) => {
    const productId = event.customerId && hidden.get(event.customerId);
    if (!productId) return [event];

    switch (event.type) {
      case "PurchaseCreated": {
        const items = event.items.filter((item) => item.productId !== productId);
        return items.length > 0 ? [{ ...event, items }] : [];
      }
      case "RecommendationAccepted":
      case "RecommendationIgnored":
        return event.recommendationProductId === productId ? [] : [event];
      default:
        return [event];
    }
  });
}

function ratio(numerator: number, denominator: number): number {
  return denominator === 0 ? 0 : Number((numerator / denominator).toFixed(4));
}
