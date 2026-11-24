import { describe, expect, it } from 'vitest';
import {
  approveRequisitionSchema,
  createPiggeryIssueSchema,
  createRequisitionSchema,
  issueRequisitionSchema,
} from '../src';

describe('requisition requests', () => {
  const line = { productId: 'p', qtyRequested: '10' };
  it('ask a place for items, each once, in quantities only', () => {
    const ok = (o: object) =>
      createRequisitionSchema.safeParse({ sourceLocationId: 's', lines: [line], ...o }).success;
    expect(ok({})).toBe(true);
    expect(ok({ lines: [] })).toBe(false);
    expect(ok({ lines: [line, line] })).toBe(false);
    expect(ok({ lines: [{ productId: 'p', qtyRequested: '0' }] })).toBe(false);
    expect(ok({ lines: [{ ...line, price: '5' }] })).toBe(false);
    expect(ok({ purpose: 'PIGGERY' })).toBe(false);
    expect(ok({ neededBy: '20 Dec' })).toBe(false);
  });
  it('approval may lower a line to zero, and issue is always something', () => {
    expect(
      approveRequisitionSchema.safeParse({ lines: [{ lineId: 'l', qtyApproved: '0' }] }).success,
    ).toBe(true);
    expect(approveRequisitionSchema.safeParse({}).success).toBe(true);
    expect(issueRequisitionSchema.safeParse({ lines: [{ lineId: 'l', qty: '0' }] }).success).toBe(
      false,
    );
    expect(issueRequisitionSchema.safeParse({ lines: [{ lineId: 'l', qty: '2.5' }] }).success).toBe(
      true,
    );
  });
});

describe('issue to piggery requests', () => {
  it('an issue names the store, and each item and batch once', () => {
    const l = { productId: 'p', qty: '5' };
    const ok = (o: object) =>
      createPiggeryIssueSchema.safeParse({ sourceLocationId: 's', lines: [l], ...o }).success;
    expect(ok({})).toBe(true);
    expect(ok({ lines: [l, l] })).toBe(false);
    expect(ok({ lines: [l, { ...l, batchId: 'b' }] })).toBe(true);
    expect(ok({ sourceLocationId: undefined })).toBe(false);
    expect(ok({ cost: '5' })).toBe(false);
  });
});
