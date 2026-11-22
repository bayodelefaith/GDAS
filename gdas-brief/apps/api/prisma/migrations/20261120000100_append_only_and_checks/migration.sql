-- Append-only protection (CLAUDE.md rules 2 and 4). Triggers reject UPDATE/DELETE/TRUNCATE
-- for every role, including the table owner, so the guarantee does not rely on grants alone.
CREATE OR REPLACE FUNCTION gdas_reject_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% on % is not allowed: table is append-only', TG_OP, TG_TABLE_NAME
    USING ERRCODE = 'integrity_constraint_violation';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER audit_logs_append_only BEFORE UPDATE OR DELETE ON "audit_logs"
  FOR EACH ROW EXECUTE FUNCTION gdas_reject_mutation();
CREATE TRIGGER audit_logs_no_truncate BEFORE TRUNCATE ON "audit_logs"
  FOR EACH STATEMENT EXECUTE FUNCTION gdas_reject_mutation();

CREATE TRIGGER stock_movements_append_only BEFORE UPDATE OR DELETE ON "stock_movements"
  FOR EACH ROW EXECUTE FUNCTION gdas_reject_mutation();
CREATE TRIGGER stock_movements_no_truncate BEFORE TRUNCATE ON "stock_movements"
  FOR EACH STATEMENT EXECUTE FUNCTION gdas_reject_mutation();

CREATE TRIGGER login_events_append_only BEFORE UPDATE OR DELETE ON "login_events"
  FOR EACH ROW EXECUTE FUNCTION gdas_reject_mutation();
CREATE TRIGGER login_events_no_truncate BEFORE TRUNCATE ON "login_events"
  FOR EACH STATEMENT EXECUTE FUNCTION gdas_reject_mutation();

-- One open alert per (type, product, location, batch). NULL batch counts as equal.
CREATE UNIQUE INDEX "alert_states_one_open_key" ON "alert_states"
  ("type", "productId", "locationId", COALESCE("batchId", ''))
  WHERE "resolvedAt" IS NULL;

-- Non-negative checks where semantically non-negative. qtyOnHand is deliberately not checked here:
-- negative stock is a setting enforced in the service.
ALTER TABLE "product_prices" ADD CONSTRAINT "product_prices_price_nonneg" CHECK ("sellingPrice" >= 0);
ALTER TABLE "product_packs" ADD CONSTRAINT "product_packs_units_pos" CHECK ("unitsPerPack" > 0);
ALTER TABLE "stock_balances" ADD CONSTRAINT "stock_balances_cost_nonneg" CHECK ("avgCost" >= 0);
ALTER TABLE "reorder_settings" ADD CONSTRAINT "reorder_settings_min_nonneg" CHECK ("minLevel" >= 0);
ALTER TABLE "batch_balances" ADD CONSTRAINT "batch_balances_qty_nonneg" CHECK ("qty" >= 0);
ALTER TABLE "users" ADD CONSTRAINT "users_discount_range" CHECK ("discountLimitPct" IS NULL OR ("discountLimitPct" >= 0 AND "discountLimitPct" <= 1));
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_amount_nonneg" CHECK ("amount" IS NULL OR "amount" >= 0);
ALTER TABLE "delegations" ADD CONSTRAINT "delegations_range" CHECK ("endsAt" > "startsAt");