# 11. Decisions log (authoritative)

Decisions made by GDAS during design (Nov 2026). These override any other document. Do not change behaviour that contradicts
a decision without a new entry here approved by GDAS.

| # | Decision |
|---|---|
| D01 | Internal, web-based, mobile-friendly system. Not public-facing; no customer, farmer or vendor logins. |
| D02 | No offline mode. Connectivity is expected to be reliable. |
| D03 | Both stores (Cathedral, Oda) sell agro-inputs **and** farm produce. |
| D04 | Advisory is staff-assisted: staff advise farmers who visit the stores. |
| D05 | Store attendants and Admin are trained and act as agronomist/vet ("Advisors"). No separate agronomist/vet role and no separate agronomist dashboard. Operations Manager also uses and edits Advisory. |
| D06 | WhatsApp removed everywhere for now. Channels: email, SMS, in-app. Receipts and payslips by email (receipts also printed). |
| D07 | Vendors are captured; GDAS raises purchase orders and pushes them to vendors by email (PDF) and SMS. |
| D08 | Cost price, profit and margins are hidden from store attendants. Visible to Admin and (per D19) the Operations Manager. |
| D09 | Credit sales only to customers Admin has approved and given a credit limit. Auto-pause of credit for customers > 30 days overdue (configurable), reinstated by Admin. |
| D10 | Most staff are paid monthly; a few are paid weekly. Payroll supports both frequencies. |
| D11 | Purchase orders are never sent automatically; a person presses a final **Send** button (see D21 for who). |
| D12 | Farm managers see only quantities, yields and activities — no costs, prices, expenses amounts or profit. Expense reports are submitted with receipt photos; Admin/Ops enter amounts. Farm sale prices are entered by Admin/Ops. |
| D13 | The supply officer follows the same rule as D12: quantities and activities only; Admin/Ops enter purchase prices, delivery costs, supply prices and see profit. |
| D14 | Supply destinations are both external buyers (invoiced) and GDAS's own stores (internal transfer). |
| D15 | Produce moved into GDAS stores (from supply or farms) and from farms to supply is valued **at cost**. Internal transfers are excluded from consolidated revenue; profit is recognised on the final external sale. |
| D16 | The full Piggery module is deferred to version 2. Version 1 has a **basic Admin-only piggery money record** (pig sales, expenses, payroll allocation, optional headcount); Ops Manager has partial access. |
| D17 | Piggery feed and drugs are bought through GDAS stores and vendors and then moved to the piggery → "Issue to Piggery" stock movement, expensed to the piggery at cost on issue. POs may deliver directly to the piggery. |
| D18 | Weekly sales and inventory summary is sent **Saturday at 18:00 WAT to Admin only**, covering that week (closed business days not yet reported). |
| D19 | New role **Operations Manager** with: Sales = full (incl. cost/profit/margin); Purchase orders = full within the PO threshold (create, price, approve, Send); Vendor prices = full; Payroll, payslips, advances = full (prepare; Admin gives final approval); Revenue, expenses, P&L, receivables, payables = **partial**. |
| D20 | "Partial" for the Ops Manager = revenue by unit and period as totals; expenses: view, enter and categorise, approve up to the expense threshold, above goes to Admin; unit P&L summary only (no consolidated P&L, no month-end pack, no cash position); receivables/payables balances and aging and routine payments; credit limits and write-offs stay with Admin. |
| D21 | PO threshold **₦200,000**. POs ≤ ₦200,000: Ops Manager or Admin approve **and** Send. POs > ₦200,000: Admin only approves and Sends. Split POs to one vendor on one day that together exceed the threshold are flagged to Admin. |
| D22 | Safeguards: (1) Admin gives final approval on every payroll run — **ON**. (2) Ops Manager cannot edit own salary/advances/bank details — **OFF** (Ops Manager may edit them); compensating control: Ops Manager's own-line changes are highlighted to Admin on the approval screen. (3) Staff bank detail changes flagged to Admin — **ON**. (4) POs above threshold need Admin — **ON** (₦200,000). (5) Full audit log visible to Admin — **ON**. |
| D23 | Irrigation log and water-use report are removed from the Farms module; "Water use per plot" removed from the farm manager dashboard. Irrigation equipment stays in the equipment register. GDAS's irrigation/fumigation **services** are unaffected (sold via catalogue/POS). |
| D24 | Restricted products (high-risk chemicals, prescription-only vet drugs, certain antibiotics) require Admin confirmation before a prescription is issued or a sale containing them completes. |
| D25 | Every role has its own dashboard: Admin, Operations Manager, Store attendant, Supply officer, Farm manager. |
| D26 | Two-step verification is required for Admin and Operations Manager. Individual accounts only (no shared logins); POS PIN switching for shared tablets. |
| D27 | Stack: React (Vite) web app; NestJS + TypeScript API and worker; PostgreSQL + Prisma; Redis + BullMQ; S3-compatible storage; Amazon SES email; Termii SMS; modular monolith deployed with Docker. |
| D28 | Advisory version 1 is rule-based on a GDAS-validated knowledge base; AI diagnosis is version 2 and will always require advisor confirmation. |
| D29 | (3 Dec 2026, answering docs/13 D-1) Farm managers do **not** price their own farm sales. D12 stands: they record quantity and buyer; the Admin or Operations Manager enters the price. |
| D30 | (3 Dec 2026, answering docs/13 D-2) The "Money flow" view (where money is made and spent across units, docs/13 C6) is for the **Admin only**. The Operations Manager does not see it. |
| D31 | (3 Dec 2026, answering docs/13 D-3) A store **may** request stock from a farm (as well as from another store). Such a request is approved by the **Admin**, not the Operations Manager and not the farm manager. |
| D32 | (3 Dec 2026, answering docs/13 D-5) Early harvests are re-valued by a **true-up at cycle close**: when a crop cycle closes, its final cost per kg is worked out and the difference on everything shared out earlier is posted between the farm and the unit that received it, as an internal line that cancels in the consolidated P&L. |
| D33 | (4 Dec 2026, owner) The Admin may **reset all data**: every transaction, the stock ledger, money records, payroll runs and the audit log are deleted; users, places, products, prices, customers, vendors, employees and pay setup, the knowledge base and settings are kept. The safeguard is a **24-hour wait** (`system.resetDelayHours`) during which any Admin can cancel it, with notice to every Admin and Operations Manager by email and in the app, and a restore point made just before. This is the only exception to the append-only rules for stock movements and the audit log; the reset itself is recorded permanently in `system_operations`. |
| D34 | (4 Dec 2026, owner) **Resetting one store, farm or the supply business** brings its stock to zero with an approved adjustment and closes its open stock documents. **Nothing is deleted**; its history stays. |
| D35 | (4 Dec 2026, owner) **Restore points** are of the whole system: made by the Admin at any time, every night (newest 30 kept) and before any reset or restore. Restoring one replaces all data and has the same 24-hour wait and notice as a reset. No restoring of one place on its own. |
| D36 | (4 Dec 2026, owner) **Email is sent through Brevo** (its transactional API), replacing Amazon SES as the chosen provider in D27. SES stays supported in code. SMS stays with Termii. |
