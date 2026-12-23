import { expect, it } from "bun:test";

import { RecommendationFeedbackTracker } from "./recommendation-feedback-tracker.ts";

function outcome(sourceProductId?: string) {
  return {
    id: "fb",
    occurredAt: "2026-07-04T10:00:00.000Z",
    recommendationProductId: "milk",
    sourceProductId,
  };
}

it("smooths pair feedback toward the target's feedback elsewhere", () => {
  const tracker = new RecommendationFeedbackTracker();
  expect(tracker.getFactor("milk", "bread")).toBe(1);

  tracker.registerIgnored({ ...outcome("bread"), type: "RecommendationIgnored" });
  // No other evidence: plain Laplace smoothing, 2 * (0 + 1) / (1 + 2).
  expect(tracker.getFactor("milk", "bread")).toBe(0.6667);

  for (let index = 0; index < 100; index += 1) {
    tracker.registerAccepted({ ...outcome("eggs"), type: "RecommendationAccepted" });
  }
  expect(tracker.getFactor("milk", "bread")).toBeGreaterThan(1);
  expect(tracker.getFactor("milk", "bread")).toBeLessThan(
    tracker.getFactor("milk", "eggs"),
  );
});
