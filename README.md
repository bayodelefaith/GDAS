nal 

# Green Development and Agro-Allied Services Limited (GDAS)

## Enterprise Operations & Agricultural Management Platform

---

### Executive Overview

The **GDAS Operations Platform** is a centralized, custom-built enterprise management system designed specifically for **Green Development and Agro-Allied Services Limited (GDAS)**. Headquartered in Nigeria, GDAS operates across multiple integrated agricultural domains—including retail farm input distribution, open-field and greenhouse commercial crop production, B2B fresh produce aggregation and supply, livestock management, and professional technical consultancy.

Historically, GDAS coordinated its day-to-day operations using disconnected manual records and complex spreadsheets (`GDAS_RECORDS` and `GDAS_FARM_RECORD`). While foundational, spreadsheet-based tracking posed operational risks: delayed inventory reconciliation, stock shrinkage, vulnerability to pricing and calculation errors, lack of strict access control over sensitive financial margins, and fragmented visibility across separate physical locations.

The GDAS Operations Platform replaces these disparate systems with a single, unified, real-time internal platform. It directly connects retail outlets, production farms, aggregation facilities, supply logistics, and corporate administration into an automated, auditable, and secure operating environment.

---

### Core Business Objectives

The platform is engineered to deliver immediate operational efficiency and long-term enterprise value:

1. **Eliminate Stock Leakage & Inventory Loss:** Maintain an immutable, transaction-level inventory ledger across all physical stores and farm warehouses, guaranteeing that physical stock matches recorded stock at all times.
2. **Safeguard Commercial Confidentiality:** Prevent unauthorized personnel from accessing wholesale purchase prices, supplier costs, profit margins, and payroll figures through strict, role-governed financial visibility.
3. **Elevate In-Store Customer Advisory:** Empower retail store attendants with a structured, science-backed agricultural and veterinary diagnostic tool, enabling them to prescribe accurate crop protection protocols and animal medications directly at the point of sale.
4. **Govern Purchases & Cash Handling:** Enforce structured approval thresholds for procurement, daily store cash float reconciliations, and strict credit limit controls.
5. **Streamline Commercial Produce Supply:** Track the entire produce journey from farm harvest or external outgrower sourcing to corporate buyer delivery, measuring sorting waste, transit shrinkage, and net supply margins.
6. **Provide Executive Clarity:** Give company directors and operations leadership real-time dashboards, department-level Profit & Loss (P&L) statements, and automated weekly business summaries.

---

### Operational Units & Physical Locations

The platform models the complete physical and commercial footprint of GDAS across Nigeria:

```
                              ┌─────────────────────────────────────────┐
                              │           GDAS HEAD OFFICE              │
                              │  Executive Governance & Central Finance │
                              └────────────────────┬────────────────────┘
                                                   │
         ┌────────────────────────┬────────────────┴───────────────┬────────────────────────┐
         │                        │                                │                        │
         ▼                        ▼                                ▼                        ▼
┌──────────────────┐    ┌──────────────────┐             ┌────────────────────┐    ┌──────────────────┐
│  RETAIL STORES   │    │ COMMERCIAL FARMS │             │  PRODUCE SUPPLY    │    │ LIVESTOCK UNIT   │
│                  │    │                  │             │                    │    │                  │
│ • Cathedral Store│    │ • Akure Farm     │             │ • Outgrower &      │    │ • Piggery Unit   │
│ • Oda Store      │    │ • Ibadan Farm    │             │   Own-Farm Sourcing│    │  Feed & Meds     │
│ (Agro-Inputs &   │    │ (Plots, Cycles,  │             │ • Transit Waste    │    │   Expense Track  │
│  Farm Produce)   │    │  Harvest Yields) │             │ • Corporate Supply │    │ • Pig Sales      │
└──────────────────┘    └──────────────────┘             └────────────────────┘    └──────────────────┘
```

* **Retail Stores (Cathedral & Oda):** Walk-in outlets providing farmers and gardeners with crop booster solutions (such as Maxicrop), fertilizers, certified seeds, agro-chemicals, veterinary drugs, smart farming kits, and fresh produce.
* **Commercial Farms (Akure & Ibadan):** Production facilities managing open fields, nursery beds, transplanting schedules, soil conditioning, agronomic crop treatments, equipment maintenance, and harvest yields.
* **Produce Supply & Distribution Unit:** The B2B aggregation branch that sources quality produce from internal farms and vetted third-party farmers, packages and transports shipments, records transit waste, and delivers to commercial buyers and GDAS retail stores.
* **Piggery Enterprise:** Managed livestock operations tracking animal sales, feed allocations, veterinary care, and feeding costs expensed directly to the unit.
* **Head Office:** Centralized administration managing executive reporting, corporate accounting, company-wide payroll, system configurations, and policy enforcement.

---

### Detailed Functional Modules

#### 1. Inventory & Warehouse Management

* **Perpetual Stock Ledger:** Every single addition, transfer, sale, adjustment, or write-off creates a permanent, unalterable movement record. Stock quantities are never manually edited or arbitrarily overwritten.
* **Batch Tracking & FEFO (First-Expiry-First-Out):** Agro-chemicals and veterinary drugs carry batch numbers, manufacturing details, and expiration dates. The system automatically prioritizes the oldest valid batches for sale or farm application, minimizing expired stock write-offs.
* **Automated Expiry & Low-Stock Alerts:** Automatically notifies store managers and company leadership 90 days and 30 days before products expire, as well as when stock levels fall below minimum safety thresholds.
* **Intelligent Order Quantity Suggestions:** Uses recent sales velocity and vendor lead times to calculate exactly how many cartons or packs should be reordered to maintain optimal stock without over-committing capital.
* **Inventory Valuation:** Employs the Weighted Average Cost (WAC) methodology to reflect true stock value in Nigerian Naira (`₦`) across all storage locations.

#### 2. Point of Sale (POS) & Store Operations

* **Fast, Accurate Checkout:** Attendants process cash, bank transfer, and approved customer credit sales with instant unit-of-measure conversions (e.g., selling by individual bottles, whole cartons, or weighed kilograms).
* **Controlled Discount Governance:** Attendants operate within strict, pre-assigned discount limits (e.g., maximum 5%). Any discount exceeding this threshold requires an authorized manager's instant PIN or remote approval before the sale can be finalized.
* **Cost Protection Safeguard:** Attendants are strictly blocked from selling any item below its acquisition cost. If an extraordinary pricing exception is required, it automatically routes to executive management for approval.
* **Shift Management & Day Close:** Every store register shift begins with an opening cash float and concludes with an end-of-day physical cash count. Discrepancies between recorded sales and counted cash are flagged immediately, requiring manager review.
* **Instant Receipts & SMS Engagement:** Generates clean, professional PDF receipts delivered via email or printed on thermal receipt printers. When a customer visit concludes, the system automatically sends a personalized thank-you SMS to reinforce customer loyalty.

#### 3. Agronomic & Veterinary Advisory Engine

* **Staff-Assisted Diagnosis:** Walk-in farmers frequently present crop pests, fungal diseases, or animal health symptoms without knowing the exact chemical or drug required. The platform equips store attendants with an expert clinical diagnostic guide.
* **Scientific Symptom Matching:** Attendants enter the crop or animal type, growth stage, and observed symptoms. The engine scores and ranks the most probable causes based on verified agronomic data.
* **Precision Dose & Pack Calculator:** Calculates the exact chemical or medication volume required based on field size (hectares, acres, or plot dimensions), spray equipment capacity (knapsack sprayers), or livestock head count and body weight. It converts technical dosage requirements into the exact number of commercial bottles or sachets the farmer must buy.
* **Safety & Regulatory Safeguards:**
  * **Pre-Harvest Interval (PHI) Warnings:** Warns attendants if a recommended crop chemical would remain toxic past the farmer's planned harvest date.
  * **Meat & Milk Withdrawal Periods:** Alerts attendants and farmers to mandatory withdrawal windows during which treated animals cannot be slaughtered or their milk consumed.
  * **Resistance Management:** Tracks active ingredients and chemical mode-of-action (MoA) groups to prevent repeated use of the same chemical classes, avoiding pest resistance.
  * **Chemical Incompatibility:** Flags tank-mix clashes ("Do Not Mix") when multiple agro-chemicals cannot safely be combined in a single sprayer.
* **One-Click Cart Transfer:** Once a farmer accepts a technical advisory prescription, all recommended items and calculated quantities transfer directly into the POS checkout basket with a single click.

#### 4. Procurement & Vendor Management

* **Structured Purchase Orders (POs):** Formalizes all purchasing with suppliers. Purchase orders include agreed pack sizes, delivery schedules, and negotiated vendor price lists.
* **Multi-Tier Financial Approval:** Purchases below a defined company threshold (e.g., ₦200,000) can be approved by the Operations Manager, while large capital expenditures automatically route exclusively to the Managing Director.
* **Split-Order Detection:** Detects and flags any attempt to divide large orders into smaller purchases to circumvent manager approval thresholds.
* **Three-Way Invoice Matching:** Compares vendor invoices against the original Purchase Order and the warehouse Goods Received Note (GRN) to ensure GDAS only pays for quantities actually delivered at the exact agreed prices.

#### 5. Commercial Produce Supply & Aggregation

* **End-to-End Supply Tracking:** Manages commercial fulfillment contracts for fresh produce supplied to supermarkets, institutions, and wholesale buyers.
* **Multi-Source Procurement:** Accommodates produce harvested from GDAS's own Akure and Ibadan farms alongside purchases from vetted external outgrowers.
* **Comprehensive Waste Accounting:** Quantifies waste at every link of the supply chain—sorting waste at pickup, transit damage during transport, and delivery rejections at the buyer's warehouse. This gives management precise visibility into net yields and post-harvest loss percentages.
* **Logistics & Trip Cost Allocation:** Prorates vehicle fuel, driver allowances, and transport expenses across multiple customer orders on the same delivery run to establish the true cost per kilogram delivered.

#### 6. Farm Production Management (Akure & Ibadan)

* **Plot & Cycle Planning:** Breaks farms into distinct physical plots and tracks continuous crop production cycles from seed selection through nursery propagation, land preparation, transplanting, and final harvesting.
* **Integrated Farm Usage:** Fertilizers, pesticides, and nursery inputs drawn from the farm store for crop treatments are directly deducted from inventory and assigned to that specific crop cycle's production cost.
* **Harvest Yields & Quality Grading:** Records gross harvest weights, grading categories (grade-A marketable produce vs. processing grade vs. field waste), and final distribution destinations (internal supply, retail stores, or farm-gate sales).
* **Equipment & Asset Maintenance:** Maintains an active service ledger for tractors, irrigation pumps, mist blowers, and farm machinery, ensuring preventative maintenance schedules are observed.

#### 7. Customer Relations & Credit Management

* **Centralized Customer Accounts:** Maintains unified customer histories across retail visits, farm-gate transactions, and commercial supply deliveries.
* **Strict Credit Governance:** Customers must be formally vetted and approved for credit terms by executive management with individual credit limits.
* **Automated Credit Health & Aging:** Tracks payment aging across 30, 60, and 90-day intervals. If an account exceeds company credit terms, the system automatically pauses further credit sales until outstanding balances are resolved.
* **Payment Allocation:** Accurately applies incoming customer payments against outstanding invoices, preventing reconciliation disputes.

#### 8. Financial Management & Profitability Analysis

* **Location & Unit P&L:** Generates distinct Profit & Loss statements for every business unit—Cathedral Store, Oda Store, Produce Supply, Akure Farm, Ibadan Farm, and the Piggery.
* **Consolidated Company Financials:** Aggregates revenue, cost of goods sold, operating overheads, and net margins across the entire organization into a single company-wide financial statement.
* **True Internal Transfer Costing:** Produce moved from GDAS farms to GDAS retail stores or supply orders is transferred at true production cost rather than artificial retail markup, ensuring company profits are accurately recognized upon external sale.
* **Expense Approval Workflow:** Operational expenses submitted by field and store managers undergo verification and approval before entering the company's financial ledgers.

#### 9. Staff Payroll & Statutory Compliance

* **Flexible Pay Structures:** Accommodates salaried permanent staff paid monthly alongside field and farm laborers paid weekly on daily or hourly attendance schedules.
* **Nigerian Statutory Compliance:** Built to compute deductions under Nigerian tax and labor laws, including Pay-As-You-Earn (PAYE) income tax bands, statutory Pension contributions (employee 8%, employer 10%), National Housing Fund (NHF), and NSITF employer contributions.
* **Salary Advances & Loan Recoveries:** Automatically tracks approved staff salary advances and systematically deducts scheduled installments from upcoming payroll cycles.
* **Confidential Payslip Delivery:** Generates individualized, password-protected PDF payslips delivered directly to employees via email upon final executive payroll approval.

#### 10. Executive Dashboards & Automated Reporting

* **Role-Tailored Portals:** Store attendants see sales carts and stock counts; farm managers see crop cycles and task calendars; supply officers see active deliveries; executive leadership sees enterprise revenue, cash balances, receivables, and profit margins.
* **Automated Saturday Executive Summary:** Every Saturday at 18:00 West Africa Time (WAT), the system compiles an executive business digest covering weekly store sales, cash collections, supply margins, farm harvest yields, inventory valuations, and overdue credit balances, delivering it directly to company directors.

---

### Internal Controls & Financial Security

To safeguard GDAS assets and ensure operational discipline, the platform enforces strict internal controls:

| Control Mechanism                        | Practical Company Implementation                                                                                                                                                                                              |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Server-Side Margin Isolation**   | Wholesale purchase prices, vendor costs, and gross margins are physically withheld from store attendants and field staff. They only see selling prices and quantities.                                                        |
| **Two-Tier Operational Approvals** | High-value purchase orders, exceptional customer credit limits, abnormal inventory write-offs, and unusual cash float variances require elevated manager authorization.                                                       |
| **Immutable Audit Trail**          | Every sensitive action—creating a purchase order, voiding a sale, granting a discount, adjusting stock, or generating payroll—records a permanent audit entry logging the user, exact timestamp, IP address, and rationale. |
| **Locked Business Days**           | Once a store concludes its end-of-day register closing and cash reconciliation, that business date is locked to prevent unauthorized backdated entries or alterations.                                                        |
| **Separation of Duties**           | Receiving goods at a warehouse is separated from vendor payment authorization, preventing duplicate or fraudulent payouts.                                                                                                    |

---

### Key Stakeholder Roles

```
┌──────────────────┐
│  MANAGING DIR.   │ ── Complete oversight: company financials, executive settings, credit limits,
│  (Super Admin)   │    final payroll approval, system audit logs, and strategic reports.
└──────────────────┘
         │
┌──────────────────┐
│   OPS MANAGER    │ ── Cross-location operational governance: catalogue updates, pricing oversight,
│                  │    purchase order approvals, stock transfers, and store shift audits.
└──────────────────┘
         │
 ┌───────┴──────────────┬────────────────────────┬──────────────────────┐
 │                      │                        │                      │
 ▼                      ▼                        ▼                      ▼
┌──────────────────┐  ┌──────────────────┐  ┌──────────────────┐  ┌──────────────────┐
│ STORE ATTENDANT  │  │   FARM MANAGER   │  │  SUPPLY OFFICER  │  │ FINANCE/PAYROLL  │
│ & TRAINED ADVISOR│  │                  │  │                  │  │     OFFICER      │
│ POS sales, stock │  │ Crop cycles,     │  │ Sourcing trips,  │  │ Expense checks,  │
│ counts, farmer   │  │ treatments, farm │  │ transit waste,   │  │ payroll runs,    │
│ advisory, shifts.│  │ harvest records. │  │ buyer delivery.  │  │ bank schedules.  │
└──────────────────┘  └──────────────────┘  └──────────────────┘  └──────────────────┘
```

1. **Managing Director / Super Administrator:** Holds unrestricted oversight over all business units, financial rollups, user permission delegations, tax rules, and company policies.
2. **Operations Manager:** Superintends day-to-day commercial execution across stores and farms, approving purchase orders, reviewing inventory variances, and managing product catalogues.
3. **Store Attendants & Certified Advisors:** Manage store sales, cash drawers, stock counts, customer service, and agronomic/veterinary diagnostic consultations.
4. **Farm Managers (Akure & Ibadan):** Oversee physical farm acreage, crop planting cycles, field input usage, worker attendance, and harvest yields.
5. **Supply Officers:** Manage regional produce aggregation, weigh-ins, sorting quality, vehicle logistics, and buyer handovers.

---

### Expected Enterprise Impact & Value

By deploying the GDAS Operations Platform, Green Development and Agro-Allied Services Limited achieves:

* **Complete Financial Integrity:** Absolute elimination of hidden cash variances and untracked inventory shrinkage across all branches.
* **Enhanced Commercial Profitability:** Protection of wholesale margins, proactive reduction of chemical/drug expirations, and accurate capture of supply chain waste.
* **Premium Brand Reputation:** Farmers across Ondo and Oyo states gain access to certified, scientifically accurate crop and animal prescriptions, positioning GDAS as a premier technical authority rather than just a merchandise retailer.
* **Scalable Operational Growth:** A standardized, robust operational foundation that allows GDAS to effortlessly onboard new retail stores, expand farm acreage, and integrate new agricultural service lines without administrative bottlenecks.

---

*GDAS Operations Platform — Developed for Green Development and Agro-Allied Services Limited.*
