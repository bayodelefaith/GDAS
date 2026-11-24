# Module: Dashboards and reports

## 1. Common dashboard behaviour

- Endpoint `GET /dashboards/me` returns cards for the caller's role, already filtered by scope and field classes.
- Controls: date range (today, this week, this month, custom), location/unit switcher where scope > 1.
- "Needs attention" panel first: actionable items sorted by urgency (approvals, overdue, low stock, failures).
- Each card links to the filtered list/report. Comparison vs previous period with ▲/▼ and label (not colour only).
- Data from summary tables (`UnitPeriodSummary` and per-module summaries) refreshed every 15 min and on key events
  (sale complete, GRN post, harvest, payroll approve). Show "Updated hh:mm" and a refresh button.
- Card visibility configurable by ADMIN per role; users can reorder/hide cards within their role (stored server-side in
  `NotificationPreference`-like `DashboardPreference { userId, layout Json }` — add this model).
- Thresholds for amber/red (low stock, waste %, overdue days) from settings.

## 2. Cards per role

### ADMIN
- Revenue today / week / month vs previous, by unit (internal excluded); cash collected
- Consolidated P&L (month to date) and unit results ranking
- Receivables (total, overdue, aging bars), customers near credit limit, paused customers
- Payables due this week, overdue vendor invoices
- Approvals queue: POs awaiting approval, approved POs awaiting Send (all), payroll runs awaiting approval, expenses above
  threshold, requisitions/transfers, adjustments, discounts/refunds, restricted product confirmations, credit exceptions,
  bank detail changes, reminder batches
- Payroll: current runs status, next pay dates, total payroll cost month to date, advances outstanding
- Stock health: low stock count by location, expiring ≤30 days, expired, stock value by location
- Operations pulse: cash variances, unusual discounts/voids, waste above threshold, late vendor deliveries, split-flagged POs
- Supply: kg delivered, waste %, profit (week)
- Farms: harvest kg (week), overdue tasks
- Advisory: consultations, conversion %, top problems, follow-ups due, protocols overdue review, open flags
- System: SMS balance, failed messages (24 h), failed jobs, integrity check status, recent security events

### OPS_MANAGER
- Sales by outlet including profit and margin; top products
- Open POs by status (incl. approved awaiting Send ≤ ₦200,000), late deliveries, vendor payables due
- Payroll: run status, upcoming pay days (monthly and weekly), advances outstanding, missing weekly attendance
- Revenue totals by unit and unit P&L summary (no consolidated)
- Expenses awaiting confirmation; awaiting Admin approval (read-only)
- Approvals queue (types/amounts within limits)
- Stock: low/expiring/expired, transfers in transit, count variances pending
- Farms and supply activity: harvests due, treatments planned today, deliveries today, waste by source
- Advisory snapshot

### STORE_ATTENDANT (own store)
- Today: number of sales, sales value (selling prices), by payment method; my shift status and expected cash
- Quick actions: New sale, New consultation, Resume held cart, Receive goods, Record spoilage
- Low stock and expiring soon at my store (quantities)
- Transfers/deliveries to receive
- Follow-ups due this week; recent prescriptions I issued
- Credit customers with overdue balances (names, amounts due; no limits)

### SUPPLY_OFFICER
- Deliveries due today/tomorrow; orders by stage; sourcing gaps (kg short)
- Waste this week by stage/source (kg, %); kg supplied by vegetable/destination
- Quick actions: New supply order, Record collection, New trip, Record delivery, Record waste

### FARM_MANAGER (own farm)
- Tasks due today/this week (incl. planned treatments)
- Crop cycles at a glance: plot, crop, stage, days to expected harvest
- Nursery batches due to transplant
- Harvest and yield this season by crop, per hectare, vs previous cycles
- Treatments applied this week; PHI warnings
- Pest and disease incidence by plot/crop
- Equipment services due
- Requisitions and expense reports: status only
- Low farm stock (quantities)
(No water use card — removed by decision.)

## 3. Report catalogue

Each report: key, title, module, required field classes, filters, output (screen table + XLSX + PDF).

| Key | Report | Roles |
|---|---|---|
| `inventory.stock-on-hand` | Stock on hand by location/category | all in scope (value columns ADMIN/OPS) |
| `inventory.valuation` | Stock valuation as of date | ADMIN, OPS |
| `inventory.movements` | Movement history | in scope |
| `inventory.low-stock` | Low stock and reorder suggestions | in scope |
| `inventory.expiry` | Expiring/expired batches | in scope |
| `inventory.fast-slow` | Fast and slow movers | ADMIN, OPS, attendants (own store, qty) |
| `inventory.waste` | Waste and shrinkage | in scope (value ADMIN/OPS) |
| `inventory.count-variance` | Count variances | ADMIN, OPS |
| `sales.daily` / `sales.weekly` | Sales by store, cashier, category, payment method | ADMIN, OPS, attendants (own store) |
| `sales.top-products` / `sales.top-customers` | Rankings | ADMIN, OPS, attendants (own store) |
| `sales.profit` | Profit and margin by product/category/store | ADMIN, OPS |
| `sales.discounts-voids-returns` | Discounts, voids, returns | ADMIN, OPS |
| `sales.cash-reconciliation` | Shifts, expected vs counted | ADMIN, OPS, attendant (own shifts) |
| `sales.by-produce-source` | Produce sales by origin | ADMIN, OPS |
| `receivables.aging` / `receivables.statement` | Aging, customer statement | ADMIN, OPS |
| `advisory.problems` / `advisory.products` / `advisory.conversion` / `advisory.outcomes` / `advisory.review` | Advisory | ADMIN, OPS (attendants: own store problems/products/conversion counts) |
| `purchasing.open-pos` / `purchasing.late` / `purchasing.spend` / `purchasing.price-changes` / `purchasing.vendor-performance` / `payables.aging` | Purchasing | ADMIN, OPS |
| `supply.weekly-tracker` | Weekly supply tracker | ADMIN, OPS (money); supply officer (quantities) |
| `supply.volume` / `supply.waste` / `supply.profit` | Supply | volume/waste: all with supply scope; profit: ADMIN, OPS |
| `farms.cycle-summary` / `farms.yield` / `farms.inputs` / `farms.treatments` / `farms.pests` / `farms.harvest-destinations` / `farms.nursery` / `farms.equipment` / `farms.tasks` | Farms production | ADMIN, OPS, farm manager (own) |
| `farms.cycle-profit` / `farms.pnl` | Farm money | ADMIN, OPS |
| `finance.revenue` | Revenue tracker | ADMIN, OPS |
| `finance.unit-pnl` | Unit P&L | ADMIN, OPS |
| `finance.consolidated-pnl` / `finance.cash-position` / `finance.month-end-pack` | Company finance | ADMIN |
| `finance.expenses` | Expenses by unit/category | ADMIN, OPS |
| `piggery.summary` | Piggery revenue/expenses/result, feed & drug cost | ADMIN, OPS |
| `payroll.summary` / `payroll.cost-by-unit` / `payroll.remittance` / `payroll.advances` / `payroll.ytd` / `payroll.overtime` | Payroll | ADMIN, OPS |
| `payroll.revenue-ratio` | Payroll-to-revenue by unit | ADMIN |
| `audit.log` | Audit log | ADMIN |
| `messages.log` | Message log | ADMIN |

Exports are audited when they contain customer lists, payroll or finance data.
