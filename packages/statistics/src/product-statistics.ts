import type {
  ProductStats,
  PurchaseCreatedEvent,
} from "../../shared/src/index.ts";

const DAY_MS = 24 * 60 * 60 * 1000;
export const POPULARITY_HALF_LIFE_MS = 90 * DAY_MS;

function decay(elapsedMs: number): number {
  return 2 ** (-elapsedMs / POPULARITY_HALF_LIFE_MS);
}

/**
 * Lifetime product totals plus recency-decayed counterparts. Decay is relative
 * to the latest event seen (not the wall clock), so replaying a fixed event log
 * is deterministic, and it does not depend on the order events arrive in.
 */
export class ProductStatisticsTracker {
  // The recent* fields are stored as of decayedAt and brought up to date on read.
  private readonly statsByProduct = new Map<
    string,
    ProductStats & { decayedAt: number }
  >();
  private latest = 0;
  private totalPurchases = 0;

  registerPurchase(event: PurchaseCreatedEvent): void {
    this.totalPurchases += 1;
    const parsed = Date.parse(event.occurredAt);
    const time = Number.isNaN(parsed) ? this.latest : parsed;
    this.latest = Math.max(this.latest, time);

    // A product split across several lines is still one purchase.
    const counted = new Set<string>();

    for (const item of event.items) {
      const purchases = counted.has(item.productId) ? 0 : 1;
      counted.add(item.productId);
      const current = this.statsByProduct.get(item.productId) ?? {
        productId: item.productId,
        purchaseCount: 0,
        quantitySold: 0,
        revenue: 0,
        recentPurchaseCount: 0,
        recentQuantitySold: 0,
        decayedAt: time,
      };
      const decayedAt = Math.max(current.decayedAt, time);
      const carried = decay(decayedAt - current.decayedAt);
      const added = decay(decayedAt - time);

      current.purchaseCount += purchases;
      current.quantitySold += item.quantity;
      current.revenue += item.quantity * (item.unitPrice ?? 0);
      current.recentPurchaseCount =
        current.recentPurchaseCount * carried + purchases * added;
      current.recentQuantitySold =
        current.recentQuantitySold * carried + item.quantity * added;
      current.decayedAt = decayedAt;
      current.lastPurchasedAt = event.occurredAt;

      this.statsByProduct.set(item.productId, current);
    }
  }

  getTotalPurchases(): number {
    return this.totalPurchases;
  }

  getUniqueProducts(): number {
    return this.statsByProduct.size;
  }

  getProductStats(productId: string): ProductStats | undefined {
    const stats = this.statsByProduct.get(productId);
    return stats ? this.toStats(stats) : undefined;
  }

  /** Lifetime purchase count without copying or sorting the catalog. */
  getPurchaseCount(productId: string): number {
    return this.statsByProduct.get(productId)?.purchaseCount ?? 0;
  }

  getAllProductStats(): ProductStats[] {
    return [...this.statsByProduct.values()]
      .map((stats) => this.toStats(stats))
      .sort((left, right) => {
        if (right.purchaseCount !== left.purchaseCount) {
          return right.purchaseCount - left.purchaseCount;
        }

        if (right.quantitySold !== left.quantitySold) {
          return right.quantitySold - left.quantitySold;
        }

        return left.productId.localeCompare(right.productId);
      });
  }

  private toStats({
    decayedAt,
    ...stats
  }: ProductStats & { decayedAt: number }): ProductStats {
    const factor = decay(this.latest - decayedAt);

    return {
      ...stats,
      recentPurchaseCount: stats.recentPurchaseCount * factor,
      recentQuantitySold: stats.recentQuantitySold * factor,
    };
  }
}
