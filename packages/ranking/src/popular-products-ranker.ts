import type {
  PopularRecommendation,
  ProductStats,
} from "../../shared/src/index.ts";

export class PopularProductsRanker {
  rank(stats: ProductStats[], limit = 10): PopularRecommendation[] {
    return stats
      .map((product) => ({ product, score: this.calculateScore(product) }))
      .sort(
        (left, right) =>
          right.score - left.score ||
          left.product.productId.localeCompare(right.product.productId),
      )
      .slice(0, limit)
      .map(({ product, score }, index) => ({
        productId: product.productId,
        score,
        reason: `Producto popular #${index + 1} por frecuencia de compra y volumen vendido recientes.`,
        stats: product,
      }));
  }

  private calculateScore(product: ProductStats): number {
    return Number(
      (product.recentPurchaseCount * 100 + product.recentQuantitySold * 10)
        .toFixed(2),
    );
  }
}
