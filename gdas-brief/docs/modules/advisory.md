# Module: Advisory (recommendation engine)

Staff-assisted recommendations of agro-chemicals, fertilizers, boosters and veterinary products for walk-in farmers,
and for GDAS's own farms. Version 1 is **rule-based and deterministic**: every recommendation is traceable to a protocol
entered and reviewed by GDAS staff. Rules: `05-business-rules.md` §11.

## 1. Who

- Advisors: users with `isAdvisor = true` (ADMIN, OPS_MANAGER, STORE_ATTENDANT by default).
- Knowledge base editors: ADMIN, OPS_MANAGER. Others can raise a `ProtocolFlag` ("this dose looks wrong", "missing product").
- Farm managers use Advisory in **farm mode** from a crop cycle (no customer, no prescription PDF; result becomes a planned
  or recorded Treatment).

## 2. Knowledge base

Entities: Crop, CropStage, AnimalSpecies, AnimalClass, Problem (+ hosts, photos), Symptom, ProblemSymptom (weights),
ActiveIngredient (MoA scheme and group), ProductIngredient, Protocol, DoNotMix, ProtocolRevision, ProtocolFlag.

Rules:
- A protocol links one problem + one host (crop or species) + optional stages/classes + one product, with dose, schedule
  and safety fields. Several protocols per problem give the alternatives.
- Protocol edits create a `ProtocolRevision` snapshot and bump `version`. Prescriptions store a snapshot, so later edits
  never change history.
- `nextReviewDue` defaults to `reviewedAt + advisory.protocolReviewMonths (12)`. Overdue protocols still appear with an
  INFO warning and are listed on the ADMIN dashboard.
- Deactivating a product hides its protocols from options (not from history).
- **Content provenance:** each protocol has `sourceRef` (product label / leaflet reference). The import validates that
  dose fields are present for the subject (crop: dosePerKnapsack or dosePerHa; animal: dosePerKgBw or dosePerHead).
- **Demo content** (`isDemo = true`) exists only in development/staging seeds, clearly labelled "DEMO – not for use" in the UI.
  Production starts empty; GDAS enters/imports its real content (see `08-data-import.md`).

Screens: list/search/filter for each entity; protocol editor with live dose-calculator preview; review queue (overdue,
flagged); import (Excel) with preview and error report.

## 3. Consultation flow (store)

1. **Start**: advisor, location (current), customer (search/create; required to issue a prescription).
2. **Subject and details**: CROP → crop, stage, variety, farm size + unit (ha/acre/m²/plots with plot size), planned
   harvest date (optional, enables PHI check), previous treatments (text). ANIMAL → species, class, count, average weight,
   age text.
3. **Symptoms**: multi-select from symptoms linked to problems of that host; free text; photos; severity; spread %.
4. **Match problems**: `POST /match-problems` → top 5 with % match (rule §11.1). Advisor confirms one, or searches all
   problems for the host and picks manually (always allowed; the system assists, the advisor decides).
   If no symptoms selected, skip straight to manual problem pick.
5. **Options**: `POST /options` → ranked options (rule §11.4) with dose results (§11.2/11.3), stock status at this store,
   availability elsewhere, substitutes, cost per treatment at selling price, warnings (§11.5).
6. **Prescription**: advisor selects lines (one or more), may adjust rounds, packs to buy and instructions; must tick
   acknowledgement for each WARNING. CRITICAL (restricted product) → status AWAITING_CONFIRMATION, ADMIN gets an approval
   request; prescription cannot be issued or sold until confirmed.
7. **Issue**: number assigned, PDF rendered, optional email to customer, follow-up created
   (`followUpDate` default = today + protocol intervalDays, or + `advisory.defaultFollowUpDays` (7)).
8. **Add to cart**: creates a HELD sale at this store with the customer, lines (default sale pack, packsToBuy), and
   `prescriptionId`. Attendant continues in POS. Partial purchase allowed; prescription shows purchased vs prescribed.

Consultation without prescription: status CLOSED_NO_PRESCRIPTION with a reason (e.g. referred to vet, product unavailable).

## 4. Farm mode

- Opened from a crop cycle ("Get advice"): host = cycle crop, stage chosen, area = plot area, planned harvest = cycle's
  expected harvest date. Rotation and max-application checks use the crop cycle's treatment history.
- Options rank by stock at the **farm location**.
- Output: create Treatment(s) as PLANNED (with date) or DONE (posts FARM_USE). No PDF, no customer.

## 5. Follow-ups and outcomes

- Follow-up list for the store: due this week/overdue, customer, phone, prescription summary. Actions: record outcome
  (RESOLVED, IMPROVED, NO_CHANGE, WORSE) with notes; skip.
- When a customer returns (POS customer selection or new consultation), open follow-ups are shown first.
- Outcome stats per protocol (count, % resolved/improved) shown in the protocol editor and Advisory report. Repeat problem
  for the same customer within 30 days → flag on the new consultation ("Same problem treated on {date} with {product}").

## 6. Reports

Top problems by week, crop/species and store; top prescribed products; prescription-to-sale conversion (% of prescriptions
with a linked completed sale, and value at selling price); outcome rates per protocol; overdue reviews; open flags.
Demand signal: problems trending up this week vs 4-week average (helps stocking).

## 7. Version 2 hooks (do not build now)

- `Consultation.photoFileIds` and `extraSymptomsText` are stored so an AI diagnosis service can later propose problems.
- Keep `match-problems` behind an interface `ProblemMatcher` with the rule-based implementation, so an AI-assisted matcher
  can be added later and still require advisor confirmation.

## 8. Safety statements (show in UI and on PDFs)

- "Always read and follow the product label. Wear the protective equipment listed."
- Animal: "Do not sell or slaughter treated animals, or sell their milk/eggs, before the withdrawal date shown."
- These texts are templates editable by ADMIN.
