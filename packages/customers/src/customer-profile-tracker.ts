import type {
  CustomerProfile,
  PurchaseCreatedEvent,
} from "../../shared/src/index.ts";

interface MutableProfile {
  products: Map<string, number>;
  productIds: Set<string>;
  orderCount: number;
  totalSpend: number;
  firstSeenAt: string;
  lastSeenAt: string;
}

export interface CustomerProductSet {
  customerId: string;
  products: ReadonlySet<string>;
}

export class CustomerProfileTracker {
  private readonly profiles = new Map<string, MutableProfile>();
  private readonly customersByProduct = new Map<string, Set<string>>();

  registerPurchase(event: PurchaseCreatedEvent): void {
    // Purchases without a customer are anonymous and cannot be segmented.
    if (!event.customerId) {
      return;
    }

    const profile = this.profiles.get(event.customerId) ?? {
      products: new Map<string, number>(),
      productIds: new Set<string>(),
      orderCount: 0,
      totalSpend: 0,
      firstSeenAt: event.occurredAt,
      lastSeenAt: event.occurredAt,
    };

    profile.orderCount += 1;
    profile.lastSeenAt = event.occurredAt;
    if (event.occurredAt < profile.firstSeenAt) {
      profile.firstSeenAt = event.occurredAt;
    }

    for (const productId of new Set(event.items.map((item) => item.productId))) {
      profile.products.set(productId, (profile.products.get(productId) ?? 0) + 1);
      profile.productIds.add(productId);
      const buyers = this.customersByProduct.get(productId) ?? new Set();
      buyers.add(event.customerId);
      this.customersByProduct.set(productId, buyers);
    }

    for (const item of event.items) {
      profile.totalSpend += item.quantity * (item.unitPrice ?? 0);
    }

    this.profiles.set(event.customerId, profile);
  }

  getUniqueCustomers(): number {
    return this.profiles.size;
  }

  getProductSet(customerId: string): ReadonlySet<string> {
    return this.profiles.get(customerId)?.productIds ?? new Set();
  }

  /** The customer first, then every customer sharing at least one product. */
  getRelatedProductSets(customerId: string): CustomerProductSet[] {
    const related = new Set([customerId]);

    for (const productId of this.getProductSet(customerId)) {
      for (const buyer of this.customersByProduct.get(productId) ?? []) {
        related.add(buyer);
      }
    }

    return [...related].map((id) => ({
      customerId: id,
      products: this.getProductSet(id),
    }));
  }

  getProfile(customerId: string): CustomerProfile | undefined {
    const profile = this.profiles.get(customerId);
    return profile ? this.toProfile(customerId, profile) : undefined;
  }

  getAllProfiles(): CustomerProfile[] {
    return [...this.profiles.entries()]
      .map(([customerId, profile]) => this.toProfile(customerId, profile))
      .sort((left, right) => {
        if (right.orderCount !== left.orderCount) {
          return right.orderCount - left.orderCount;
        }

        return left.customerId.localeCompare(right.customerId);
      });
  }

  private toProfile(
    customerId: string,
    profile: MutableProfile,
  ): CustomerProfile {
    const products = [...profile.products.entries()]
      .map(([productId, purchaseCount]) => ({ productId, purchaseCount }))
      .sort((left, right) => {
        if (right.purchaseCount !== left.purchaseCount) {
          return right.purchaseCount - left.purchaseCount;
        }

        return left.productId.localeCompare(right.productId);
      });

    return {
      customerId,
      orderCount: profile.orderCount,
      totalSpend: Number(profile.totalSpend.toFixed(2)),
      uniqueProducts: products.length,
      products,
      firstSeenAt: profile.firstSeenAt,
      lastSeenAt: profile.lastSeenAt,
    };
  }
}
