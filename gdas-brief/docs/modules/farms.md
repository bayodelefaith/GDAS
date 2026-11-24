# Module: Farms (Akure and Ibadan)

One farm engine configured per farm. **Farm managers see quantities, yields and activities only.** No irrigation log and no
water use reporting (decision). Rules: `05-business-rules.md` §11 (warnings), §16 (production cost), §19 (expenses).

## 1. Structure

- Farm (one per farm unit; seed: Akure, Ibadan), each with a farm stock location.
- Plots: code (e.g. `A-01`), area m², type (open field, greenhouse, garden, nursery area), beds, status.
- Crop cycle: plot + crop + variety, start date, expected harvest date, status
  `PLANNED → NURSERY → GROWING → HARVESTING → CLOSED` (or ABANDONED). One active cycle per plot at a time unless the plot is
  marked for intercropping (setting per plot `allowMultipleCycles`, default false; add boolean to Plot).

## 2. Records

| Record | Captures | Stock effect |
|---|---|---|
| Soil record | plot, date, observation/test result (file), operator; applications: product from farm stock, qty, method, equipment | FARM_USE per application |
| Seed lot | batch of a SEED product with purity, germination rate, test date, expiry, date opened, source, contact, propagation material | via GRN/transfer like any stock |
| Nursery batch | crop, variety, sow date, seed lot + qty used, qty sown, number germinated (germination % computed), expected transplant date, notes | FARM_USE for seed qty used |
| Transplanting | cycle, nursery batch, date, beds, bed spacing, population per bed (total computed), observations, photos | none |
| Treatment | cycle, plots, date/time, kind (foliar, fertilizer pellet, fungicide, insecticide, herbicide, nematicide, booster, other), product + batch (FEFO default), dose per knapsack, knapsacks, qty used (computed when possible), problem/pest observed, infestation severity, operator, notes | FARM_USE when DONE |
| Equipment log | equipment, date, cleaning/service/breakdown/repair, by whom, notes, photos | none (repair cost via expense report) |
| Harvest | cycle, date, marketable qty (kg default), waste qty, plant mortality, notes | none until allocated |
| Harvest allocation | STORE (location), SUPPLY, DIRECT_SALE, WASTE with qty | STORE → HARVEST_IN at the store at production cost; SUPPLY → own-farm sourcing |
| Farm sale | event recorded by the manager: date, crop/product, qty, uom, buyer (customer or name), market destination, agent | none; ADMIN/OPS price it (unit price, agent fee, logistics, payment status) → revenue, optional invoice |
| Farm task | title, type, due date, plot/cycle/equipment, assignee (user or name), recurrence | none |
| Expense report | date, category, description, crop cycle/plot link, receipt photos (no amount) | none; ADMIN/OPS confirm amount and approve |

Treatment safety checks reuse Advisory rules: PHI vs cycle expected harvest date, max applications per season, MoA rotation
within the cycle, do-not-mix within the same day's treatments. Warnings need acknowledgement.

Planned treatments: create with `isPlanned` and a date (manual or from farm-mode Advisory) → appear as tasks; marking done
records actuals and posts stock.

## 3. Yield

- Yield per cycle: Σ marketable qty; per hectare = Σ marketable qty / (plot area m² / 10,000); waste % = waste / (marketable + waste).
- Compare cycles of the same crop across plots/seasons.

## 4. Calendar and tasks

Farm calendar (month/week/list): nursery transplant dates, planned treatments, tasks, expected harvests, equipment service due
(from `serviceIntervalDays` and last service). Daily 07:00 digest email to the farm manager (tasks due today/overdue) if
enabled in preferences.

## 5. Requisitions and farm stock

- Farm stock location holds items received via requisitions (transfers) or POs delivered to the farm.
- Farm manager sees quantities, batches and expiry; low-stock alerts per farm location.
- Requisition flow: `modules/inventory.md` §5.

## 6. Attendance for weekly-paid farm workers

Farm managers enter days/hours worked and overtime hours per week for weekly-paid employees whose unit is their farm
(`AttendanceEntry`). They never see rates or pay. OPS/ADMIN confirm attendance before the weekly run.

## 7. Money views (ADMIN/OPS only)

Crop cycle cost to date (approved expenses linked to cycle/plot + FARM_USE stock cost), production cost per kg, farm sale
income linked to the cycle's harvests (and internal transfers out at cost), profit per cycle and per hectare. Farm P&L per month.

## 8. Traceability

From a harvest: plot, crop cycle, seed lot (via nursery batch), all treatments with product, batch, dose, date, operator,
and PHI status at harvest date. Printable traceability sheet (no prices).

## 9. Reports

All roles in scope: crop cycle summary (production), yield by crop/plot/season, input quantities used per plot/cycle,
treatment history, pest and disease incidence, harvest destinations, nursery germination rates, equipment service history,
open/overdue tasks. ADMIN/OPS: crop cycle cost/income/profit, farm P&L, cost per hectare.
