export type RecommendationEventType =
  | "PurchaseCreated"
  | "ProductViewed"
  | "ProductClicked"
  | "RecommendationAccepted"
  | "RecommendationIgnored"
  | "CartAbandoned"
  | "WishlistAdded"
  | "WishlistRemoved"
  | "ProductRated"
  | "ExperimentDefined";

export interface EventMetadata {
  source?: string;
  correlationId?: string;
  [key: string]: string | undefined;
}

export interface RecommendationEventBase {
  id: string;
  type: RecommendationEventType;
  occurredAt: string;
  customerId?: string;
  metadata?: EventMetadata;
}

export interface PurchaseItem {
  productId: string;
  quantity: number;
  unitPrice?: number;
}

export interface ProductScopedEvent extends RecommendationEventBase {
  productId: string;
}

export interface PurchaseCreatedEvent extends RecommendationEventBase {
  type: "PurchaseCreated";
  orderId: string;
  items: PurchaseItem[];
}

export interface ProductViewedEvent extends ProductScopedEvent {
  type: "ProductViewed";
}

export interface ProductClickedEvent extends ProductScopedEvent {
  type: "ProductClicked";
}

export interface WishlistAddedEvent extends ProductScopedEvent {
  type: "WishlistAdded";
}

export interface WishlistRemovedEvent extends ProductScopedEvent {
  type: "WishlistRemoved";
}

export interface ProductRatedEvent extends ProductScopedEvent {
  type: "ProductRated";
  rating: number;
}

export interface RecommendationFeedbackEvent extends RecommendationEventBase {
  recommendationProductId: string;
  sourceProductId?: string;
}

export interface RecommendationAcceptedEvent extends RecommendationFeedbackEvent {
  type: "RecommendationAccepted";
}

export interface RecommendationIgnoredEvent extends RecommendationFeedbackEvent {
  type: "RecommendationIgnored";
}

export interface CartAbandonedEvent extends RecommendationEventBase {
  type: "CartAbandoned";
  items: PurchaseItem[];
}

export interface ExperimentDefinedEvent extends RecommendationEventBase {
  type: "ExperimentDefined";
  experiment: ExperimentConfig;
}

export type RecommendationEvent =
  | PurchaseCreatedEvent
  | ProductViewedEvent
  | ProductClickedEvent
  | RecommendationAcceptedEvent
  | RecommendationIgnoredEvent
  | CartAbandonedEvent
  | WishlistAddedEvent
  | WishlistRemovedEvent
  | ProductRatedEvent
  | ExperimentDefinedEvent;

export interface ProductStats {
  productId: string;
  purchaseCount: number;
  quantitySold: number;
  revenue: number;
  /** purchaseCount with older purchases exponentially decayed. */
  recentPurchaseCount: number;
  /** quantitySold with older purchases exponentially decayed. */
  recentQuantitySold: number;
  lastPurchasedAt?: string;
}

export interface PopularRecommendation {
  productId: string;
  score: number;
  reason: string;
  stats: ProductStats;
}

export interface CoPurchaseEdge {
  productId: string;
  relatedProductId: string;
  coPurchaseCount: number;
}

export interface AssociationRecommendation {
  sourceProductId: string;
  targetProductId: string;
  coPurchaseCount: number;
  support: number;
  confidence: number;
  lift: number;
  feedbackFactor: number;
  adjustedScore: number;
  reason: string;
}

export interface FeedbackStats {
  targetProductId: string;
  accepted: number;
  ignored: number;
  acceptanceRate: number;
  factor: number;
}

export interface CustomerProductAffinity {
  productId: string;
  purchaseCount: number;
}

export interface CustomerProfile {
  customerId: string;
  orderCount: number;
  totalSpend: number;
  uniqueProducts: number;
  products: CustomerProductAffinity[];
  firstSeenAt: string;
  lastSeenAt: string;
}

export interface CustomerSimilarity {
  customerId: string;
  score: number;
  sharedProducts: number;
}

export interface CustomerRecommendation {
  productId: string;
  score: number;
  supportingCustomers: number;
  reason: string;
}

export interface TrendStat {
  productId: string;
  recentCount: number;
  previousCount: number;
  growthRate: number;
  trendScore: number;
  reason: string;
}

export interface HybridWeights {
  popularity: number;
  association: number;
  collaborative: number;
  trend: number;
  embedding: number;
}

export interface HybridComponents {
  popularity: number;
  association: number;
  collaborative: number;
  trend: number;
  embedding: number;
}

export interface HybridRecommendation {
  productId: string;
  score: number;
  components: HybridComponents;
  reason: string;
}

export interface ProductSimilarity {
  productId: string;
  score: number;
  reason: string;
}

export interface EmbeddingRecommendation {
  productId: string;
  score: number;
  reason: string;
}

export interface GraphNode {
  id: string;
  purchaseCount: number;
  degree: number;
}

export interface GraphEdge {
  source: string;
  target: string;
  weight: number;
}

export interface CoPurchaseGraph {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export interface ExperimentVariant {
  id: string;
  allocation: number;
  weights?: HybridWeights;
}

export interface ExperimentConfig {
  id: string;
  variants: ExperimentVariant[];
}

export interface VariantReport {
  variantId: string;
  impressions: number;
  acceptances: number;
  acceptanceRate: number;
}

export interface ExperimentReport {
  experimentId: string;
  variants: VariantReport[];
  bestVariant?: string;
}

export interface EvaluationStrategyResult {
  strategy: string;
  hitRate: number;
  mrr: number;
  precision: number;
}

export interface EvaluationReport {
  k: number;
  customersEvaluated: number;
  strategies: EvaluationStrategyResult[];
}

export interface EngineSnapshot {
  totalEvents: number;
  totalPurchases: number;
  uniqueProducts: number;
  uniqueCustomers: number;
  productStats: ProductStats[];
}

export interface EventStore {
  /** Resolves to false when an event with the same id was already stored. */
  append(event: RecommendationEvent): Promise<boolean>;
  getAll(): Promise<RecommendationEvent[]>;
  count(): Promise<number>;
  close(): Promise<void>;
}
