import type {
  PurchaseCreatedEvent,
  TrendStat,
} from "../../shared/src/index.ts";

const DAY_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_TREND_WINDOW_MS = 30 * DAY_MS;
/** Longer windows are clamped, so older timestamps can be dropped. */
export const MAX_TREND_WINDOW_MS = 365 * DAY_MS;

/**
 * Tracks purchase timestamps per product and derives short-term momentum by
 * comparing a recent window against the preceding one. Windows are measured
 * relative to the latest event seen (not the wall clock), so results are
 * deterministic and reproducible when replaying a fixed event log.
 */
export class TrendTracker {
  /** Ascending purchase times per product. */
  private readonly timestamps = new Map<string, number[]>();
  private latest = 0;

  registerPurchase(event: PurchaseCreatedEvent): void {
    const time = Date.parse(event.occurredAt);
    if (Number.isNaN(time)) {
      return;
    }

    this.latest = Math.max(this.latest, time);

    for (const productId of new Set(event.items.map((item) => item.productId))) {
      const times = this.timestamps.get(productId) ?? [];
      if (times.length === 0 || time >= times[times.length - 1]) {
        times.push(time);
      } else {
        times.splice(countUpTo(times, time), 0, time);
      }
      const expired = countUpTo(times, this.latest - 2 * MAX_TREND_WINDOW_MS);
      if (expired > 0) times.splice(0, expired);
      this.timestamps.set(productId, times);
    }
  }

  getTrends(requestedWindowMs = DEFAULT_TREND_WINDOW_MS): TrendStat[] {
    const windowMs = Math.min(requestedWindowMs, MAX_TREND_WINDOW_MS);
    const recentFrom = this.latest - windowMs;
    const previousFrom = this.latest - 2 * windowMs;
    const windowDays = Math.round(windowMs / DAY_MS);

    return [...this.timestamps.entries()]
      .map(([productId, times]) => {
        const beforeRecent = countUpTo(times, recentFrom);
        const recentCount = times.length - beforeRecent;
        const previousCount = beforeRecent - countUpTo(times, previousFrom);

        const growthRate = (recentCount - previousCount) / (previousCount + 1);
        // Momentum: recent volume amplified by positive growth, damped by decline.
        const trendScore = recentCount * (1 + clamp(growthRate, -0.9, 5));

        return {
          productId,
          recentCount,
          previousCount,
          growthRate: Number(growthRate.toFixed(4)),
          trendScore: Number(trendScore.toFixed(4)),
          reason: buildReason(growthRate, recentCount, windowDays),
        } satisfies TrendStat;
      })
      .sort((left, right) => {
        if (right.trendScore !== left.trendScore) {
          return right.trendScore - left.trendScore;
        }

        return left.productId.localeCompare(right.productId);
      });
  }

  getTrendScores(windowMs = DEFAULT_TREND_WINDOW_MS): Map<string, number> {
    return new Map(
      this.getTrends(windowMs).map((trend) => [
        trend.productId,
        Math.max(0, trend.trendScore),
      ]),
    );
  }
}

/** How many of the ascending times are <= limit (binary search). */
function countUpTo(times: number[], limit: number): number {
  let low = 0;
  let high = times.length;

  while (low < high) {
    const middle = (low + high) >>> 1;
    if (times[middle] <= limit) low = middle + 1;
    else high = middle;
  }

  return low;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function buildReason(
  growthRate: number,
  recentCount: number,
  windowDays: number,
): string {
  if (recentCount === 0) {
    return `Sin compras en los ultimos ${windowDays} dias.`;
  }

  const percent = Math.round(growthRate * 100);
  if (percent > 0) {
    return `Subio ${percent}% en los ultimos ${windowDays} dias.`;
  }
  if (percent < 0) {
    return `Bajo ${Math.abs(percent)}% en los ultimos ${windowDays} dias.`;
  }
  return `Estable en los ultimos ${windowDays} dias.`;
}
