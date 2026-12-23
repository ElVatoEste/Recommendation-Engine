import type {
  FeedbackStats,
  RecommendationAcceptedEvent,
  RecommendationIgnoredEvent,
} from "../../shared/src/index.ts";

interface FeedbackCounts {
  accepted: number;
  ignored: number;
}

function pairKey(sourceProductId: string, targetProductId: string): string {
  return `${sourceProductId}=>${targetProductId}`;
}

const PRIOR_STRENGTH = 2;

/**
 * Acceptance rate smoothed toward a prior. The default prior of 0.5 makes it
 * Laplace smoothing: (accepted + 1) / (accepted + ignored + 2).
 */
function toRate(counts: FeedbackCounts, prior = 0.5): number {
  return (
    (counts.accepted + PRIOR_STRENGTH * prior) /
    (counts.accepted + counts.ignored + PRIOR_STRENGTH)
  );
}

/**
 * Maps a rate in (0, 1) to a multiplier in (0, 2) where 1.0 is neutral, > 1
 * boosts a well-received recommendation, and < 1 penalizes an ignored one.
 */
function toFactor(rate: number): number {
  return Number((2 * rate).toFixed(4));
}

export class RecommendationFeedbackTracker {
  private readonly byTarget = new Map<string, FeedbackCounts>();
  private readonly byPair = new Map<string, FeedbackCounts>();

  registerAccepted(event: RecommendationAcceptedEvent): void {
    this.record(event, "accepted");
  }

  registerIgnored(event: RecommendationIgnoredEvent): void {
    this.record(event, "ignored");
  }

  /**
   * Feedback multiplier for a recommendation. Source-specific feedback is
   * smoothed toward the target's feedback from every other source, so a single
   * pair outcome cannot override strong global evidence. Neutral 1.0 when there
   * is no evidence yet.
   */
  getFactor(targetProductId: string, sourceProductId?: string): number {
    const target = this.byTarget.get(targetProductId);
    if (!target) {
      return 1;
    }

    const pair = sourceProductId
      ? this.byPair.get(pairKey(sourceProductId, targetProductId))
      : undefined;
    if (!pair) {
      return toFactor(toRate(target));
    }

    const elsewhere = {
      accepted: target.accepted - pair.accepted,
      ignored: target.ignored - pair.ignored,
    };
    return toFactor(toRate(pair, toRate(elsewhere)));
  }

  getStats(): FeedbackStats[] {
    return [...this.byTarget.entries()]
      .map(([targetProductId, counts]) => ({
        targetProductId,
        accepted: counts.accepted,
        ignored: counts.ignored,
        acceptanceRate: Number(toRate(counts).toFixed(4)),
        factor: toFactor(toRate(counts)),
      }))
      .sort((left, right) => {
        if (right.factor !== left.factor) {
          return right.factor - left.factor;
        }

        return left.targetProductId.localeCompare(right.targetProductId);
      });
  }

  private record(
    event: RecommendationAcceptedEvent | RecommendationIgnoredEvent,
    kind: keyof FeedbackCounts,
  ): void {
    this.bump(this.byTarget, event.recommendationProductId, kind);

    if (event.sourceProductId) {
      this.bump(
        this.byPair,
        pairKey(event.sourceProductId, event.recommendationProductId),
        kind,
      );
    }
  }

  private bump(
    store: Map<string, FeedbackCounts>,
    key: string,
    kind: keyof FeedbackCounts,
  ): void {
    const current = store.get(key) ?? { accepted: 0, ignored: 0 };
    current[kind] += 1;
    store.set(key, current);
  }
}
