/**
 * Enums mirrored from the Prisma schema for the web (docs/04-data-model.md).
 * Phase 0 holds the ones the shell needs; each phase adds its own with its Prisma models.
 */
export const Role = {
  ADMIN: 'ADMIN',
  OPS_MANAGER: 'OPS_MANAGER',
  STORE_ATTENDANT: 'STORE_ATTENDANT',
  SUPPLY_OFFICER: 'SUPPLY_OFFICER',
  FARM_MANAGER: 'FARM_MANAGER',
  /** D42: sales, stock and prices of the two stores, purchasing up to the PO threshold, advisory. */
  SALES_MANAGER: 'SALES_MANAGER',
} as const;
export type Role = (typeof Role)[keyof typeof Role];
export const ROLES = Object.values(Role);

export const UnitType = {
  STORE: 'STORE',
  SUPPLY: 'SUPPLY',
  FARM: 'FARM',
  PIGGERY: 'PIGGERY',
  HEAD_OFFICE: 'HEAD_OFFICE',
} as const;
export type UnitType = (typeof UnitType)[keyof typeof UnitType];

export const LocationType = {
  STORE: 'STORE',
  FARM: 'FARM',
  SUPPLY_HOLDING: 'SUPPLY_HOLDING',
  CENTRAL: 'CENTRAL',
  PIGGERY: 'PIGGERY',
} as const;
export type LocationType = (typeof LocationType)[keyof typeof LocationType];

/** Notification channels. No WhatsApp (CLAUDE.md rule 5). */
export const Channel = { EMAIL: 'EMAIL', SMS: 'SMS', IN_APP: 'IN_APP' } as const;
export type Channel = (typeof Channel)[keyof typeof Channel];

/** API error codes (docs/06-api.md §1). */
export const ErrorCode = {
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  TWO_FACTOR_REQUIRED: 'TWO_FACTOR_REQUIRED',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  VERSION_CONFLICT: 'VERSION_CONFLICT',
  INVALID_STATE: 'INVALID_STATE',
  INSUFFICIENT_STOCK: 'INSUFFICIENT_STOCK',
  CREDIT_LIMIT_EXCEEDED: 'CREDIT_LIMIT_EXCEEDED',
  APPROVAL_REQUIRED: 'APPROVAL_REQUIRED',
  THRESHOLD_EXCEEDED: 'THRESHOLD_EXCEEDED',
  DUPLICATE: 'DUPLICATE',
  RATE_LIMITED: 'RATE_LIMITED',
  INTERNAL: 'INTERNAL',
} as const;
export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

export const ERROR_HTTP_STATUS: Record<ErrorCode, number> = {
  VALIDATION_FAILED: 400,
  UNAUTHENTICATED: 401,
  TWO_FACTOR_REQUIRED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  VERSION_CONFLICT: 409,
  INVALID_STATE: 409,
  INSUFFICIENT_STOCK: 409,
  CREDIT_LIMIT_EXCEEDED: 409,
  APPROVAL_REQUIRED: 409,
  THRESHOLD_EXCEEDED: 403,
  DUPLICATE: 409,
  RATE_LIMITED: 429,
  INTERNAL: 500,
};

/** Worker queues (docs/02-architecture.md §5). `system` carries the Phase 0 sample job. */
export const QueueName = {
  EMAIL: 'email',
  SMS: 'sms',
  PDF: 'pdf',
  ALERTS: 'alerts',
  REPORTS: 'reports',
  SUMMARIES: 'summaries',
  IMPORTS: 'imports',
  PAYROLL: 'payroll',
  SYSTEM: 'system',
} as const;
export type QueueName = (typeof QueueName)[keyof typeof QueueName];
export const QUEUE_NAMES = Object.values(QueueName);
