export interface Shift {
  id: string;
  locationId: string;
  status: 'OPEN' | 'PENDING_VARIANCE' | 'CLOSED' | 'APPROVED';
  openingFloat: string;
  openedAt: string;
  expectedCashNow: string;
  totals: { cashSales: string };
}

export interface SaleLine {
  id: string;
  lineNo: number;
  productId: string;
  productName: string;
  packId: string | null;
  packName: string | null;
  qty: string;
  unitPrice: string;
  discountKind: 'AMOUNT' | 'PCT' | null;
  discountValue: string | null;
  discountAmount: string;
  lineTotal: string;
  needsManagerApproval: boolean;
  returnedQty: string;
}

export interface Discount {
  kind: 'AMOUNT' | 'PCT';
  value: string;
}

export interface Approval {
  id: string;
  type: 'DISCOUNT' | 'RESTRICTED_PRODUCT' | 'CREDIT_EXCEPTION';
  status: string;
  validForCart: boolean;
  amount: string | null;
}

export interface Sale {
  id: string;
  number: string | null;
  /** The advisory slip this cart was made from, if any, and how many of its lines came from it. */
  prescription?: { id: string; number: string | null } | null;
  itemsFromSlip?: number;
  status: 'HELD' | 'COMPLETED' | 'VOIDED';
  locationId: string;
  subtotal: string;
  discountTotal: string;
  total: string;
  paidNow: string;
  creditAmount: string;
  changeGiven: string;
  heldLabel: string | null;
  billDiscount: Discount | null;
  customer: { id: string; name: string; phone: string | null; creditStatus: string } | null;
  lines: SaleLine[];
  requirements: {
    needsDiscountApproval: boolean;
    needsRestrictedApproval: boolean;
    discountApproved: boolean;
    restrictedApproved: boolean;
  };
  approvals: Approval[];
  priceChanges: { lineNo: number; productName: string; was: string; now: string }[];
}

export interface LookupItem {
  id: string;
  sku: string;
  name: string;
  baseUom: string;
  allowDecimalQty: boolean;
  sellingPrice: string | null;
  matchedPackId?: string | null;
  qtyOnHand: string;
  /** How low the stock here is: out, out soon, low, or null when it is fine or no reorder level is set. */
  stockLevel?: 'OUT' | 'OUT_SOON' | 'LOW' | null;
  /** When there is none here: which other stores have some. Quantities only. */
  otherStores?: { locationId?: string; locationName: string; qtyOnHand: string }[];
  /** The store the lookup was for. */
  locationId?: string | null;
  packs: { id: string; name: string; sellingPrice: string | null; isActive?: boolean }[];
  /** What kind of product it is, for the tile's picture. */
  category?: { id: string; name: string; kind: string };
  /** Needs Admin confirmation before the sale completes (D24). */
  isRestricted?: boolean;
}

export interface CustomerLite {
  id: string;
  name: string;
  phone: string | null;
  creditStatus: string;
}

export const PAYMENT_METHODS = ['CASH', 'TRANSFER', 'CARD', 'CREDIT'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];
