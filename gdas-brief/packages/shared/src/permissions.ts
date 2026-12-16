import { Role } from './enums';

/** Actions and subjects used to build CASL abilities (built in Phase 1). */
export const Action = {
  Manage: 'manage',
  Create: 'create',
  Read: 'read',
  Update: 'update',
  Delete: 'delete',
  Approve: 'approve',
  Send: 'send',
  Void: 'void',
  Export: 'export',
} as const;
export type Action = (typeof Action)[keyof typeof Action];

export const Subject = {
  User: 'User',
  Setting: 'Setting',
  AuditLog: 'AuditLog',
  Product: 'Product',
  Price: 'Price',
  Stock: 'Stock',
  Transfer: 'Transfer',
  Requisition: 'Requisition',
  PiggeryIssue: 'PiggeryIssue',
  Sale: 'Sale',
  Shift: 'Shift',
  SaleReturn: 'SaleReturn',
  Notification: 'Notification',
  Customer: 'Customer',
  Credit: 'Credit',
  Invoice: 'Invoice',
  CustomerPayment: 'CustomerPayment',
  Consultation: 'Consultation',
  KnowledgeBase: 'KnowledgeBase',
  Vendor: 'Vendor',
  PurchaseOrder: 'PurchaseOrder',
  GoodsReceipt: 'GoodsReceipt',
  SupplyOrder: 'SupplyOrder',
  Farm: 'Farm',
  Expense: 'Expense',
  Finance: 'Finance',
  Employee: 'Employee',
  PayrollRun: 'PayrollRun',
  Report: 'Report',
  Dashboard: 'Dashboard',
  Job: 'Job',
  Category: 'Category',
  Batch: 'Batch',
  StockCount: 'StockCount',
  StockAdjustment: 'StockAdjustment',
  Approval: 'Approval',
  Delegation: 'Delegation',
  Location: 'Location',
  Import: 'Import',
  File: 'File',
  Template: 'Template',
  Sequence: 'Sequence',
  Alert: 'Alert',
  Scorecard: 'Scorecard', // D43 staff KPI scorecards
  All: 'all',
} as const;
export type Subject = (typeof Subject)[keyof typeof Subject];

/** Field classes (docs/03 §4). Response fields carrying sensitive data are tagged with one. */
export const FieldClass = {
  SELLING_PRICE_STORE: 'SELLING_PRICE_STORE',
  COST: 'COST',
  PROFIT: 'PROFIT',
  VENDOR_PRICE: 'VENDOR_PRICE',
  SUPPLY_MONEY: 'SUPPLY_MONEY',
  FARM_MONEY: 'FARM_MONEY',
  FINANCE_UNIT: 'FINANCE_UNIT',
  FINANCE_CONSOLIDATED: 'FINANCE_CONSOLIDATED',
  PAYROLL: 'PAYROLL',
  BANK_DETAILS: 'BANK_DETAILS',
  CREDIT_CONTROL: 'CREDIT_CONTROL',
} as const;
export type FieldClass = (typeof FieldClass)[keyof typeof FieldClass];
export const FIELD_CLASSES = Object.values(FieldClass);

/** FULL = whole field visible; LIMITED = restricted view (see docs/03 §4); NONE = removed. */
export type FieldVisibility = 'FULL' | 'LIMITED' | 'NONE';

const F: FieldVisibility = 'FULL';
const L: FieldVisibility = 'LIMITED';
const N: FieldVisibility = 'NONE';

type Row = Record<Role, FieldVisibility>;
const row = (
  admin: FieldVisibility,
  ops: FieldVisibility,
  attendant: FieldVisibility,
  supply: FieldVisibility,
  farm: FieldVisibility,
  sales: FieldVisibility,
): Row => ({
  ADMIN: admin,
  OPS_MANAGER: ops,
  STORE_ATTENDANT: attendant,
  SUPPLY_OFFICER: supply,
  FARM_MANAGER: farm,
  SALES_MANAGER: sales,
});

/**
 * Which roles may see which field classes. Transcribed from docs/03 §4; the field-filter
 * interceptor (Phase 1) is driven by this table, and a test pins it.
 * Column order: ADMIN, OPS_MANAGER, STORE_ATTENDANT, SUPPLY_OFFICER, FARM_MANAGER, SALES_MANAGER.
 * The Sales Manager (D42) sees store prices, cost, profit and vendor prices; no supply, farm, finance or payroll money;
 * customer credit as attendants do (status and available credit, never the limit).
 */
export const FIELD_CLASS_VISIBILITY: Record<FieldClass, Row> = {
  SELLING_PRICE_STORE: row(F, F, F, N, N, F),
  COST: row(F, F, N, N, N, F),
  PROFIT: row(F, F, N, N, N, F),
  VENDOR_PRICE: row(F, F, N, N, N, F),
  SUPPLY_MONEY: row(F, F, N, N, N, N),
  FARM_MONEY: row(F, F, N, N, N, N),
  FINANCE_UNIT: row(F, F, N, N, N, N),
  FINANCE_CONSOLIDATED: row(F, N, N, N, N, N),
  PAYROLL: row(F, F, N, N, N, N),
  BANK_DETAILS: row(F, F, N, N, N, N),
  CREDIT_CONTROL: row(F, F, L, N, N, L),
};

export function fieldVisibility(role: Role, fieldClass: FieldClass): FieldVisibility {
  return FIELD_CLASS_VISIBILITY[fieldClass][role];
}

/** True when the role may receive the field class in any form (FULL or LIMITED). */
export function canSeeFieldClass(role: Role, fieldClass: FieldClass): boolean {
  return fieldVisibility(role, fieldClass) !== 'NONE';
}

/** Roles that never receive any money field (docs/03 §4 rules). */
export const MONEY_BLIND_ROLES: readonly Role[] = [Role.SUPPLY_OFFICER, Role.FARM_MANAGER];
