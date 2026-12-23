import { randomUUID } from "node:crypto";

import {
  CollaborativeRecommender,
  CustomerProfileTracker,
} from "../../customers/src/index.ts";
import { ProductEmbeddingIndex } from "../../embeddings/src/index.ts";
import { Evaluator } from "../../evaluation/src/index.ts";
import { ExperimentRegistry } from "../../experiments/src/index.ts";
import { RecommendationFeedbackTracker } from "../../feedback/src/index.ts";
import { CoPurchaseGraphTracker } from "../../graph/src/index.ts";
import { HybridRecommender } from "../../hybrid/src/index.ts";
import {
  AssociationRanker,
  PopularProductsRanker,
} from "../../ranking/src/index.ts";
import {
  type AssociationRecommendation,
  type CoPurchaseEdge,
  type CoPurchaseGraph,
  type CustomerProfile,
  type CustomerRecommendation,
  type CustomerSimilarity,
  type EmbeddingRecommendation,
  type EngineSnapshot,
  type EvaluationReport,
  type ExperimentConfig,
  type ExperimentReport,
  type ExperimentVariant,
  type ProductSimilarity,
  type EventStore,
  type FeedbackStats,
  type HybridRecommendation,
  type HybridWeights,
  type PopularRecommendation,
  type RecommendationEvent,
  type PurchaseCreatedEvent,
  type TrendStat,
  validateRecommendationEvent,
} from "../../shared/src/index.ts";
import { ProductStatisticsTracker } from "../../statistics/src/index.ts";
import { TrendTracker } from "../../trends/src/index.ts";

export class RecommendationEngine {
  private readonly associationRanker = new AssociationRanker();
  private readonly coPurchaseGraph = new CoPurchaseGraphTracker();
  private readonly collaborative = new CollaborativeRecommender();
  private readonly customers = new CustomerProfileTracker();
  private readonly evaluator = new Evaluator();
  private readonly experiments = new ExperimentRegistry();
  private readonly feedback = new RecommendationFeedbackTracker();
  private readonly hybrid = new HybridRecommender();
  private readonly ranker = new PopularProductsRanker();
  private readonly statistics = new ProductStatisticsTracker();
  private readonly trends = new TrendTracker();
  private readonly listeners = new Set<(event: RecommendationEvent) => void>();
  private totalEvents = 0;
  private initialization?: Promise<void>;
  /** Catalog-wide results, rebuilt lazily; any purchase invalidates them. */
  private derived: {
    embeddingIndex?: ProductEmbeddingIndex;
    popular?: PopularRecommendation[];
    trendScores?: Map<string, number>;
  } = {};

  /**
   * Default experiments live in code, not in the event log; a stored definition
   * with the same id overrides them on replay.
   */
  constructor(
    private readonly eventStore: EventStore,
    defaultExperiments: ExperimentConfig[] = [],
  ) {
    for (const experiment of defaultExperiments) {
      this.experiments.define(experiment);
    }
  }

  /** Subscribe to ingested events (streaming). Returns an unsubscribe function. */
  subscribe(listener: (event: RecommendationEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async initialize(): Promise<void> {
    // Cache the in-flight promise so concurrent callers replay events once.
    this.initialization ??= this.loadFromStore();
    return this.initialization;
  }

  private async loadFromStore(): Promise<void> {
    const events = await this.eventStore.getAll();

    for (const event of events) {
      this.applyEvent(event);
    }

    this.totalEvents = events.length;
  }

  async close(): Promise<void> {
    await this.eventStore.close();
  }

  /**
   * Rejects an invalid event before storing it. Resolves to false, changing
   * nothing, when the event was already ingested.
   */
  async ingestEvent(input: RecommendationEvent): Promise<boolean> {
    const event = validateRecommendationEvent(input);
    await this.initialize();
    if (!(await this.eventStore.append(event))) {
      return false;
    }

    this.applyEvent(event);
    this.totalEvents += 1;

    for (const listener of this.listeners) {
      listener(event);
    }

    return true;
  }

  async ingestPurchase(event: PurchaseCreatedEvent): Promise<boolean> {
    return this.ingestEvent(event);
  }

  getPopularProducts(limit = 10): PopularRecommendation[] {
    this.derived.popular ??= this.ranker.rank(
      this.statistics.getAllProductStats(),
      Infinity,
    );
    return this.derived.popular.slice(0, limit);
  }

  getCoPurchases(productId: string, limit = 10): CoPurchaseEdge[] {
    return this.coPurchaseGraph.getRelatedProducts(productId, limit);
  }

  getAssociations(
    productId: string,
    limit = 10,
  ): AssociationRecommendation[] {
    return this.associationRanker.rank(
      productId,
      this.getCoPurchases(productId, limit * 3),
      (id) => this.statistics.getPurchaseCount(id),
      this.statistics.getTotalPurchases(),
      limit,
      (targetProductId, sourceProductId) =>
        this.feedback.getFactor(targetProductId, sourceProductId),
    );
  }

  getFeedbackStats(): FeedbackStats[] {
    return this.feedback.getStats();
  }

  getTrends(limit = 10, windowMs?: number): TrendStat[] {
    return this.trends.getTrends(windowMs).slice(0, limit);
  }

  /** Stored as an event, so the experiment survives a restart. */
  async defineExperiment(config: ExperimentConfig): Promise<void> {
    await this.ingestEvent({
      id: randomUUID(),
      type: "ExperimentDefined",
      occurredAt: new Date().toISOString(),
      experiment: config,
    });
  }

  listExperiments(): ExperimentConfig[] {
    return this.experiments.list();
  }

  getExperimentReport(experimentId: string): ExperimentReport | undefined {
    return this.experiments.report(experimentId);
  }

  getExperimentAssignment(
    experimentId: string,
    customerId: string,
  ): ExperimentVariant | undefined {
    return this.experiments.assign(experimentId, customerId);
  }

  /** Serves recommendations under the customer's assigned experiment variant. */
  getExperimentRecommendations(
    experimentId: string,
    customerId: string,
    limit = 10,
  ): { variantId: string; recommendations: HybridRecommendation[] } | undefined {
    const variant = this.experiments.assign(experimentId, customerId);
    if (!variant) {
      return undefined;
    }

    return {
      variantId: variant.id,
      recommendations: this.getHybridRecommendations(
        customerId,
        limit,
        variant.weights,
      ),
    };
  }

  getCustomerProfile(customerId: string): CustomerProfile | undefined {
    return this.customers.getProfile(customerId);
  }

  getAllCustomers(): CustomerProfile[] {
    return this.customers.getAllProfiles();
  }

  getCustomerRecommendations(
    customerId: string,
    limit = 10,
  ): CustomerRecommendation[] {
    return this.collaborative.recommend(
      customerId,
      this.customers.getRelatedProductSets(customerId),
      limit,
    );
  }

  getSimilarCustomers(customerId: string, limit = 10): CustomerSimilarity[] {
    return this.collaborative.getSimilarCustomers(
      customerId,
      this.customers.getRelatedProductSets(customerId),
      limit,
    );
  }

  /**
   * Hybrid ranking: blends popularity, association, collaborative, trend, and
   * embedding signals.
   * When a customer is given, their already-purchased products are excluded and
   * the association signal is aggregated over what they own; without a customer
   * it degrades gracefully to popularity (cold start).
   */
  getHybridRecommendations(
    customerId?: string,
    limit = 10,
    weights?: HybridWeights,
  ): HybridRecommendation[] {
    const owned = customerId
      ? this.customers.getProductSet(customerId)
      : new Set<string>();

    const popularity = new Map<string, number>();
    for (const recommendation of this.getPopularProducts(Infinity)) {
      if (!owned.has(recommendation.productId)) {
        popularity.set(recommendation.productId, recommendation.score);
      }
    }

    const association = new Map<string, number>();
    for (const productId of owned) {
      for (const rule of this.getAssociations(productId, limit * 3)) {
        if (owned.has(rule.targetProductId)) {
          continue;
        }
        association.set(
          rule.targetProductId,
          (association.get(rule.targetProductId) ?? 0) + rule.adjustedScore,
        );
      }
    }

    const collaborative = new Map<string, number>();
    if (customerId) {
      for (const rec of this.getCustomerRecommendations(customerId, limit * 3)) {
        collaborative.set(rec.productId, rec.score);
      }
    }

    const trend = new Map<string, number>();
    this.derived.trendScores ??= this.trends.getTrendScores();
    for (const [productId, score] of this.derived.trendScores) {
      if (!owned.has(productId)) {
        trend.set(productId, score);
      }
    }

    const embedding = this.getEmbeddingIndex().scoreMap([...owned]);

    return this.hybrid.compose(
      { popularity, association, collaborative, trend, embedding },
      limit,
      weights,
    );
  }

  getSimilarProducts(productId: string, limit = 10): ProductSimilarity[] {
    return this.getEmbeddingIndex().similar(productId, limit);
  }

  getEmbeddingRecommendations(
    customerId: string,
    limit = 10,
  ): EmbeddingRecommendation[] {
    return this.getEmbeddingIndex().recommendForProducts(
      [...this.customers.getProductSet(customerId)],
      limit,
    );
  }

  private getEmbeddingIndex(): ProductEmbeddingIndex {
    this.derived.embeddingIndex ??= new ProductEmbeddingIndex(this.getGraph());
    return this.derived.embeddingIndex;
  }

  /**
   * Offline leave-one-out benchmark. It ranks with the same methods that serve
   * recommendations, on throwaway engines trained without the hidden purchases.
   */
  async evaluate(k = 5): Promise<EvaluationReport> {
    return this.evaluator.evaluate({
      events: await this.eventStore.getAll(),
      k,
      train: (events) => {
        const model = new RecommendationEngine(this.eventStore);
        for (const event of events) {
          model.applyEvent(event);
        }

        const popular = toIds(model.getPopularProducts(Infinity));

        return {
          popular: (customerId, limit) => {
            const owned = model.customers.getProductSet(customerId);
            return popular.filter((id) => !owned.has(id)).slice(0, limit);
          },
          collaborative: (customerId, limit) =>
            toIds(model.getCustomerRecommendations(customerId, limit)),
          embedding: (customerId, limit) =>
            toIds(model.getEmbeddingRecommendations(customerId, limit)),
          hybrid: (customerId, limit) =>
            toIds(model.getHybridRecommendations(customerId, limit)),
        };
      },
    });
  }

  getGraph(): CoPurchaseGraph {
    const purchaseCounts = new Map(
      this.statistics
        .getAllProductStats()
        .map((stats) => [stats.productId, stats.purchaseCount]),
    );

    return this.coPurchaseGraph.getGraph(purchaseCounts);
  }

  getSnapshot(): EngineSnapshot {
    const productStats = this.statistics.getAllProductStats();

    return {
      totalEvents: this.totalEvents,
      totalPurchases: this.statistics.getTotalPurchases(),
      uniqueProducts: this.statistics.getUniqueProducts(),
      uniqueCustomers: this.customers.getUniqueCustomers(),
      productStats,
    };
  }

  getProductStats(productId: string) {
    return this.statistics.getProductStats(productId);
  }

  private applyEvent(event: RecommendationEvent): void {
    switch (event.type) {
      case "PurchaseCreated":
        this.statistics.registerPurchase(event);
        this.coPurchaseGraph.registerPurchase(event);
        this.customers.registerPurchase(event);
        this.trends.registerPurchase(event);
        this.derived = {};
        return;
      case "ExperimentDefined":
        this.experiments.define(event.experiment);
        return;
      case "RecommendationAccepted":
        this.feedback.registerAccepted(event);
        this.recordExperimentOutcome(event, true);
        return;
      case "RecommendationIgnored":
        this.feedback.registerIgnored(event);
        this.recordExperimentOutcome(event, false);
        return;
      default:
        return;
    }
  }

  private recordExperimentOutcome(
    event: RecommendationEvent,
    accepted: boolean,
  ): void {
    const experimentId = event.metadata?.experimentId;
    const variantId = event.metadata?.variantId;

    if (experimentId && variantId) {
      this.experiments.recordOutcome(experimentId, variantId, accepted);
    }
  }
}

function toIds(recommendations: Array<{ productId: string }>): string[] {
  return recommendations.map((recommendation) => recommendation.productId);
}
