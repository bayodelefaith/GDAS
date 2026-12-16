import {
  AbilityBuilder,
  createMongoAbility,
  type MongoAbility,
  type RawRuleOf,
} from '@casl/ability';
import { Action, Role, Subject } from '@gdas/shared';
import type { AuthUser } from '../common/request-context';

// Subjects are plain strings plus record instances; conditions are Mongo-style objects.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AppAbility = MongoAbility<[string, any]>;
export type AppRule = RawRuleOf<AppAbility>;

export interface ActiveDelegation {
  fromUserId: string;
  fromRole: Role;
  poLimit: string | null;
}

const A = Action;
const S = Subject;

/** Subjects an OPS_MANAGER must not touch at all (docs/03 §2: users, settings, audit, templates, sequences). */
const ADMIN_ONLY_SUBJECTS = [S.User, S.Setting, S.AuditLog, S.Delegation, S.Template, S.Sequence];

/**
 * Builds the CASL ability for a user from role + scope + flags + active delegations (docs/03 §1).
 * Scope for attendants, farm managers and the supply officer becomes a condition on `locationId`
 * (or `fromLocationId` / `toLocationId` for transfers). Pure function: unit-testable and snapshot-testable.
 *
 * Money visibility is NOT decided here; it is the field-filter interceptor's job (docs/03 §4).
 */
export function buildAbility(
  user: Pick<AuthUser, 'role' | 'locationIds' | 'unitIds' | 'isAdvisor'>,
  delegations: readonly ActiveDelegation[] = [],
): AppAbility {
  const { can, cannot, build } = new AbilityBuilder<AppAbility>(createMongoAbility);
  const loc = { locationId: { $in: user.locationIds } };
  // CASL ORs separate rules; its default matcher has no $or, so transfer scope is two rules.
  const transferFrom = { fromLocationId: { $in: user.locationIds } };
  const transferTo = { toLocationId: { $in: user.locationIds } };

  switch (user.role) {
    case Role.ADMIN:
      can(A.Manage, S.All);
      break;

    case Role.OPS_MANAGER:
      can(A.Manage, S.All);
      cannot(A.Manage, ADMIN_ONLY_SUBJECTS);
      // Credit control, write-offs and consolidated finance stay with ADMIN; Ops may view credit only.
      cannot([A.Create, A.Update, A.Delete, A.Approve], S.Credit);
      // Units and locations are data an Admin maintains (docs/01 §4); Ops may read them.
      cannot([A.Create, A.Update, A.Delete], S.Location);
      cannot(A.Manage, S.Finance, { consolidated: true });
      break;

    case Role.STORE_ATTENDANT:
      can(A.Read, [S.Product, S.Category, S.Price]);
      can(A.Read, S.Stock, loc);
      can(A.Read, S.Batch);
      can([A.Create, A.Read, A.Update], S.Transfer, transferFrom);
      can([A.Create, A.Read, A.Update], S.Transfer, transferTo);
      // Feed and drugs issued from their own store to the piggery; an Admin or Operations Manager approves what needs it.
      can([A.Create, A.Read, A.Update], S.PiggeryIssue, {
        sourceLocationId: { $in: user.locationIds },
      });
      // Farm requisitions sent to their store: they see them and issue what was approved (the service checks the place).
      can([A.Read, A.Update], S.Requisition, { sourceLocationId: { $in: user.locationIds } });
      can([A.Create, A.Read, A.Update], S.StockCount, loc);
      can([A.Create, A.Read], S.StockAdjustment, loc); // propose only; approval is Ops/Admin
      // Draft orders: items and quantities only, no prices. The service limits them to their own drafts and stores.
      can([A.Create, A.Read, A.Update], S.PurchaseOrder);
      // Receiving goods at their own store. They never see a price on the note.
      can([A.Create, A.Read, A.Update], S.GoodsReceipt, loc);
      can([A.Create, A.Read, A.Update, A.Void], S.Sale, loc);
      can([A.Create, A.Read, A.Update], S.Shift, loc); // their own store; the service limits closing to the opener
      can([A.Create, A.Read, A.Update], S.SaleReturn, loc); // returns at their own store; a manager approves big refunds
      can([A.Create, A.Read, A.Update], S.Customer);
      can(A.Read, S.Credit);
      // Customer payments at their own store (docs/03 §2: "S, at own store"); the service re-checks the location.
      can([A.Create, A.Read], S.CustomerPayment, loc);
      can([A.Create, A.Read], S.Expense, loc);
      can(A.Read, S.Dashboard);
      can(A.Read, S.Report);
      if (user.isAdvisor) {
        can([A.Create, A.Read, A.Update], S.Consultation);
        // An advisor reads the protocols behind a recommendation and can raise a flag; only Admin and Operations edit them.
        can(A.Read, S.KnowledgeBase);
      }
      break;

    case Role.SALES_MANAGER:
      // D42: the two stores' sales, stock, catalogue and prices, purchasing within the PO threshold, and advisory.
      // Place limits: stock, sales and documents by location here; orders and approvals in their services.
      can([A.Create, A.Read, A.Update], [S.Product, S.Category]);
      can([A.Read, A.Update], S.Price); // store selling prices; produce prices stay with Admin/Ops (the service checks)
      can([A.Read, A.Update], S.Batch);
      can(A.Read, S.Stock, loc);
      can([A.Create, A.Read, A.Update], S.Transfer, transferFrom);
      can([A.Create, A.Read, A.Update], S.Transfer, transferTo);
      can([A.Create, A.Read, A.Update], S.StockCount, loc);
      can([A.Create, A.Read], S.StockAdjustment, loc);
      can([A.Create, A.Read, A.Update, A.Approve], S.PurchaseOrder);
      can([A.Create, A.Read, A.Update, A.Approve], S.GoodsReceipt, loc);
      // Vendors and their prices. Bills, payments and vendor returns stay with Admin/Ops (guarded on their controllers).
      can([A.Create, A.Read, A.Update], S.Vendor);
      can([A.Create, A.Read, A.Update, A.Void], S.Sale, loc);
      can([A.Create, A.Read, A.Update, A.Approve], S.Shift, loc);
      can([A.Create, A.Read, A.Update, A.Approve], S.SaleReturn, loc);
      can([A.Create, A.Read, A.Update], S.Customer);
      can(A.Read, S.Credit);
      can([A.Create, A.Read], S.CustomerPayment, loc);
      can([A.Create, A.Read, A.Update], S.Consultation);
      can([A.Create, A.Read, A.Update], S.KnowledgeBase);
      can(A.Read, [S.Dashboard, S.Report, S.Alert]);
      can(A.Read, S.Location);
      break;

    case Role.FARM_MANAGER:
      can(A.Read, [S.Product, S.Category]);
      can(A.Read, S.Stock, loc);
      can([A.Create, A.Read, A.Update], S.Transfer, transferFrom);
      can([A.Create, A.Read, A.Update], S.Transfer, transferTo);
      can([A.Create, A.Read, A.Update], S.Requisition, {
        requestingLocationId: { $in: user.locationIds },
      });
      can([A.Create, A.Read, A.Update], S.StockCount, loc);
      can([A.Create, A.Read], S.StockAdjustment, loc);
      // Receiving goods at their own farm (inputs they were sent). They never see a price on the note.
      can([A.Create, A.Read, A.Update], S.GoodsReceipt, loc);
      can([A.Create, A.Read, A.Update], S.Farm);
      can([A.Create, A.Read], S.Expense);
      can(A.Read, S.Dashboard);
      can(A.Read, S.Report);
      if (user.isAdvisor) {
        can([A.Create, A.Read, A.Update], S.Consultation);
        can(A.Read, S.KnowledgeBase);
      }
      break;

    case Role.SUPPLY_OFFICER:
      can(A.Read, [S.Product, S.Category]);
      can(A.Read, S.Stock, loc);
      can([A.Create, A.Read, A.Update], S.SupplyOrder);
      can([A.Create, A.Read, A.Update], S.Customer);
      can([A.Create, A.Read], S.Expense);
      can(A.Read, S.Dashboard);
      can(A.Read, S.Report);
      break;
  }

  // Everyone may see their own approvals and notifications; scoping to "own" is applied in the service.
  can([A.Create, A.Read], S.Approval);
  can([A.Read, A.Update], S.Notification);
  // D43: everyone has a scorecard (the Admin excepted) and may appeal it; managers rate their team. Which scorecards a
  // person may see or rate is decided in the KPI service from the reporting line.
  can([A.Read, A.Create, A.Update], S.Scorecard);

  // Approval rights come from the role (docs/03 §3) ...
  // A Sales Manager approves only store kinds for their own stores; the approvals service applies that (D42).
  if (
    user.role === Role.ADMIN ||
    user.role === Role.OPS_MANAGER ||
    user.role === Role.SALES_MANAGER
  )
    can(A.Approve, S.Approval);
  // ... and ADMIN's rights can be lent to a named user for a date range, never more than ADMIN has.
  if (delegations.some((d) => d.fromRole === Role.ADMIN)) can(A.Approve, S.Approval);

  return build();
}

/** Locations a user may act in. `null` means unrestricted (ADMIN and OPS_MANAGER see all). */
export function locationScope(user: Pick<AuthUser, 'role' | 'locationIds'>): string[] | null {
  return user.role === Role.ADMIN || user.role === Role.OPS_MANAGER ? null : user.locationIds;
}
