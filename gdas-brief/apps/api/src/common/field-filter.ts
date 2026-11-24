import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { FieldClass, type Role, fieldVisibility } from '@gdas/shared';
import { Prisma } from '../generated/prisma/client';
import { map, type Observable } from 'rxjs';
import type { AuthedRequest } from '../auth/auth.guard';

/**
 * Field-class annotations (docs/03 §4, CLAUDE.md rule 1). Every response is walked and any property whose name is
 * listed here is removed unless the caller's role may see that class. Names are matched at any depth, so a cost
 * nested inside a stock line or a transfer line is caught even if a handler forgot about it.
 *
 * Adding a new money field to an API? Add its name here. A test in `field-filter.test.ts` pins the table.
 */
export const FIELD_NAME_CLASSES: Readonly<Record<string, FieldClass>> = {
  // COST
  unitCost: FieldClass.COST,
  avgCost: FieldClass.COST,
  avgCostAfter: FieldClass.COST,
  totalCost: FieldClass.COST,
  lineCost: FieldClass.COST,
  stockValue: FieldClass.COST,
  costPrice: FieldClass.COST,
  cogs: FieldClass.COST,
  valuation: FieldClass.COST,
  varianceValue: FieldClass.COST,
  valueDelta: FieldClass.COST,
  // PROFIT
  profit: FieldClass.PROFIT,
  grossProfit: FieldClass.PROFIT,
  margin: FieldClass.PROFIT,
  marginPct: FieldClass.PROFIT,
  // VENDOR_PRICE
  vendorPrice: FieldClass.VENDOR_PRICE,
  purchasePrice: FieldClass.VENDOR_PRICE,
  lastPurchasePrice: FieldClass.VENDOR_PRICE,
  // SELLING_PRICE_STORE
  sellingPrice: FieldClass.SELLING_PRICE_STORE,
  currentPrice: FieldClass.SELLING_PRICE_STORE,
  pricePerKg: FieldClass.SELLING_PRICE_STORE,
  outstanding: FieldClass.SELLING_PRICE_STORE, // what a customer owes (docs/03 §4: customer balances)
  customerOutstanding: FieldClass.SELLING_PRICE_STORE,
  // BANK_DETAILS
  accountNumber: FieldClass.BANK_DETAILS,
  bankAccount: FieldClass.BANK_DETAILS,
  // CREDIT_CONTROL
  creditLimit: FieldClass.CREDIT_CONTROL,
  availableCredit: FieldClass.CREDIT_CONTROL,
  // PAYROLL
  salary: FieldClass.PAYROLL,
  netPay: FieldClass.PAYROLL,
  grossPay: FieldClass.PAYROLL,
};

/** Secrets that must never leave the server, whoever asks (docs/06 §1). */
const NEVER_EXPOSED = /(Hash|Hashes|Enc)$/;

export type FieldMap = Readonly<Record<string, FieldClass>>;

const isLeafObject = (v: object): boolean =>
  v instanceof Date || Prisma.Decimal.isDecimal(v) || Buffer.isBuffer(v);

/**
 * A page of results: `{ items: [...], total: 42 }`. Its `total` is a count of rows, not money, so it must survive even when
 * a route also hides a money field called `total` (a purchase order's total is a string such as "150000.00", never a number).
 */
const isPageEnvelope = (o: Record<string, unknown>): boolean =>
  Array.isArray(o.items) && typeof o.total === 'number';

/**
 * Returns a deep copy with disallowed fields removed. Decimals become strings and dates ISO strings, matching the
 * JSON the client would have received (CLAUDE.md rule 3).
 */
export function filterFields(value: unknown, role: Role, extra: FieldMap = {}): unknown {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map((v) => filterFields(v, role, extra));
  if (typeof value !== 'object') return value;
  if (Prisma.Decimal.isDecimal(value)) return value.toString();
  if (isLeafObject(value)) return value;

  const out: Record<string, unknown> = {};
  const page = isPageEnvelope(value as Record<string, unknown>);
  for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
    if (NEVER_EXPOSED.test(key)) continue;
    const cls = extra[key] ?? FIELD_NAME_CLASSES[key];
    if (cls && !(page && key === 'total') && fieldVisibility(role, cls) === 'NONE') continue;
    out[key] = filterFields(v, role, extra);
  }
  return out;
}

export const FIELD_MAP_KEY = 'gdas:fieldMap';
/** Extra field-name → class mapping for one route, on top of the global table. */
export const FieldClasses = (map: FieldMap) => SetMetadata(FIELD_MAP_KEY, map);

@Injectable()
export class FieldFilterInterceptor implements NestInterceptor {
  constructor(private readonly reflector: Reflector) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const extra = this.reflector.getAllAndOverride<FieldMap | undefined>(FIELD_MAP_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const req = context.switchToHttp().getRequest<AuthedRequest>();
    return next.handle().pipe(
      map((body) => {
        // Unauthenticated routes (login, health) carry no money fields; the strict default is the most restricted role.
        const role = req.user?.role ?? 'FARM_MANAGER';
        return filterFields(body, role as Role, extra);
      }),
    );
  }
}
