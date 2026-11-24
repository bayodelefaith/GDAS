# 04. Data model

Derive `apps/api/prisma/schema.prisma` from this document in Phase 1 and validate with `prisma validate`.

## 0. Conventions

- Notation: `field: Type [modifiers] // note`. `?` = nullable. `[]` = list/relation.
- Every model has `id String @id @default(cuid())` (cuid2 generated in app is fine), `createdAt DateTime @default(now())`,
  `updatedAt DateTime @updatedAt` unless stated. Aggregate roots that are edited by users also have `version Int @default(1)`
  (optimistic concurrency) and `createdById String?`.
- Types: `Money` = `Decimal @db.Decimal(18,2)`; `UnitCost` = `Decimal @db.Decimal(18,4)`; `Qty` = `Decimal @db.Decimal(18,3)`;
  `Pct` = `Decimal @db.Decimal(7,4)` (e.g. 0.0800 = 8%); `Date` = `DateTime @db.Date` (business date in WAT).
- Table names snake_case via `@@map`. Enum values UPPER_SNAKE.
- Never cascade-delete business records. Use `onDelete: Restrict` by default.
- Index every foreign key and every column used for filtering in lists (status, date, locationId, unitId).

## 1. Organisation, users, security

```
enum Role { ADMIN OPS_MANAGER STORE_ATTENDANT SUPPLY_OFFICER FARM_MANAGER }
enum UserStatus { INVITED ACTIVE LOCKED DEACTIVATED }
enum UnitType { STORE SUPPLY FARM PIGGERY HEAD_OFFICE }
enum LocationType { STORE FARM SUPPLY_HOLDING CENTRAL PIGGERY }

Unit        { code: String @unique, name, type: UnitType, isActive: Boolean @default(true) }
Location    { code: String @unique, name, type: LocationType, unitId -> Unit, address?, phone?, isActive }

User {
  name, email?: @unique, phone?: @unique (E.164), role: Role, status: UserStatus,
  passwordHash?, pinHash?, totpSecretEnc?, totpEnabled: Boolean, recoveryCodeHashes: String[],
  isAdvisor: Boolean, discountLimitPct?: Pct, failedLoginCount: Int, lockedUntil?, lastLoginAt?,
  mustChangePassword: Boolean, employeeId?: @unique -> Employee
}
UserLocation   { userId, locationId; @@unique([userId, locationId]) }   // scope for attendants/farm managers/supply officer
UserUnit       { userId, unitId; @@unique([userId, unitId]) }           // derived scope helper (optional)
LoginEvent     { userId?, identifier, at, ip, userAgent, success: Boolean, reason? }  // no updatedAt
PasswordResetToken { userId, tokenHash @unique, expiresAt, usedAt? }
Delegation     { fromUserId, toUserId, startsAt, endsAt, poLimit?: Money, reason, revokedAt? }
AuditLog       { at, actorId?, onBehalfOfId?, action, entityType, entityId?, before: Json?, after: Json?, reason?, ip?, userAgent?, requestId? }  // append-only, no updatedAt
ApprovalRequest {
  type: ApprovalType, entityType, entityId, requestedById, status: ApprovalStatus (PENDING APPROVED REJECTED CANCELLED EXPIRED),
  amount?: Money, payload: Json, decidedById?, decidedAt?, decisionNote?, onBehalfOfId?
}
enum ApprovalType { DISCOUNT REFUND CREDIT_EXCEPTION RESTRICTED_PRODUCT REQUISITION TRANSFER ISSUE_TO_PIGGERY
                    STOCK_ADJUSTMENT WRITE_OFF COUNT_VARIANCE PO EXPENSE PAYROLL_RUN CLOSED_DAY_EDIT CASH_VARIANCE
                    REMINDER_BATCH BANK_DETAIL_REVIEW }
```

## 2. Settings and sequences

```
Setting        { key, value: Json, effectiveFrom: DateTime, updatedById?, note?; @@unique([key, effectiveFrom]) }
               // read = latest row with effectiveFrom <= now (or <= document date for historical calcs)
NumberSequence { key: String @unique, prefix, nextValue: Int, padding: Int, resetPolicy: NONE|YEARLY, lastResetYear? }
               // increment inside the same transaction with SELECT ... FOR UPDATE
```

## 3. Catalogue

```
enum CategoryKind { AGROCHEMICAL FERTILIZER SEED VET_DRUG VACCINE FEED EQUIPMENT KIT GROWTH_BOOSTER PRODUCE SERVICE OTHER }
enum ProductType  { INPUT PRODUCE SERVICE }
enum Uom          { EACH KG G L ML BAG CARTON SACHET BOTTLE PACK BUNCH CRATE }

Category { name @unique, kind: CategoryKind, isActive }
Product {
  sku @unique, barcode? @unique, name, categoryId, type: ProductType, baseUom: Uom, allowDecimalQty: Boolean,
  brand?, formulation?, nafdacNo?, description?, photoFileId?,
  isRestricted: Boolean, tracksBatch: Boolean, tracksExpiry: Boolean,
  sellAtStore: Boolean, useOnFarm: Boolean, isFeedOrVet: Boolean,
  withdrawalDaysMeat?: Int, withdrawalDaysMilk?: Int, withdrawalDaysEggs?: Int,   // label defaults for vet drugs
  sellWithinDays?: Int,                                                            // produce freshness
  preferredVendorId?, isActive, notes?
}
ProductPack { productId, name, uom: Uom, unitsPerPack: Qty /* in base uom */, barcode? @unique, isSellable, isPurchasable, isDefaultSale, isActive }
ProductPrice { productId, packId?, sellingPrice: Money /* per pack or per base unit if packId null */, effectiveFrom, setById }
             // history kept; current price = latest effectiveFrom <= now
ProductIngredient { productId, activeIngredientId, concentration?: String; @@unique([productId, activeIngredientId]) }
ReorderSetting { productId, locationId, minLevel: Qty, reorderQty?: Qty, coverDays?: Int; @@unique([productId, locationId]) }
```

## 4. Inventory

```
enum MovementType {
  OPENING PURCHASE_RECEIPT SALE SALE_RETURN TRANSFER_OUT TRANSFER_IN
  FARM_USE HARVEST_IN SUPPLY_RECEIPT ISSUE_TO_PIGGERY
  WASTE EXPIRY_WRITE_OFF DAMAGE_WRITE_OFF ADJUSTMENT_IN ADJUSTMENT_OUT RETURN_TO_VENDOR REVERSAL
}

StockBalance { productId, locationId, qtyOnHand: Qty, avgCost: UnitCost, lastMovementAt?; @@unique([productId, locationId]) }
Batch {
  productId, batchNo, expiryDate?: Date, vendorId?, receivedAt, isBlocked: Boolean, blockedReason?,
  // seed lot attributes (FARM_RECORD/Seed sheet), used when category kind = SEED
  purityPct?: Pct, germinationRatePct?: Pct, testDate?: Date, dateOpened?: Date, seedSource?, supplierContact?,
  propagationMaterial?, botanicalName?
  @@unique([productId, batchNo])
}
BatchBalance { batchId, locationId, qty: Qty; @@unique([batchId, locationId]) }
StockMovement {   // append-only, no updatedAt, never updated
  at: DateTime, businessDate: Date, type: MovementType, productId, locationId, batchId?,
  qty: Qty /* signed, base uom: + in, - out */, unitCost: UnitCost, totalCost: Money,
  balanceAfter: Qty, avgCostAfter: UnitCost,
  refType: String, refId: String, refLineId?, reversalOfId? @unique, reason?, createdById
}
Transfer {
  number @unique, fromLocationId, toLocationId, status: TransferStatus (DRAFT PENDING_APPROVAL APPROVED DISPATCHED RECEIVED RECEIVED_WITH_DISCREPANCY CANCELLED),
  kind: TransferKind (STANDARD REQUISITION SUPPLY_TO_STORE HARVEST_TO_STORE), requisitionId?, supplyOrderId?, harvestId?,
  requestedById, approvedById?, approvedAt?, dispatchedById?, dispatchedAt?, receivedById?, receivedAt?, notes?, version
}
TransferLine { transferId, productId, batchId?, qtyRequested: Qty, qtySent?: Qty, qtyReceived?: Qty, unitCost?: UnitCost, discrepancyNote? }
Requisition {
  number @unique, requestingLocationId /* farm store */, sourceLocationId, purpose: FARM|PIGGERY, status: RequisitionStatus
  (DRAFT SUBMITTED APPROVED PARTIALLY_ISSUED ISSUED REJECTED CANCELLED), neededBy?: Date, requestedById, approvedById?, notes?, version
}
RequisitionLine { requisitionId, productId, qtyRequested: Qty, qtyApproved?: Qty, qtyIssued: Qty @default(0), note? }
PiggeryIssue {   // version 1: issue = consumption, expensed immediately
  number @unique, sourceLocationId, requisitionId?, status: DRAFT|PENDING_APPROVAL|ISSUED|CANCELLED,
  recordedById, approvedById?, issuedAt?, totalCost?: Money, expenseId? @unique, notes?
}
PiggeryIssueLine { issueId, productId, batchId?, qty: Qty, unitCost?: UnitCost, lineCost?: Money, withdrawalNote? }
StockCount { number @unique, locationId, scope: FULL|CATEGORY|SELECTED, categoryId?, status: OPEN|SUBMITTED|APPROVED|REJECTED|CANCELLED,
             startedById, submittedAt?, approvedById?, approvedAt?, notes?, version }
StockCountLine { countId, productId, batchId?, expectedQty: Qty /* snapshot at start */, countedQty?: Qty, varianceQty?: Qty, note? }
StockAdjustment { number @unique, locationId, kind: ADJUSTMENT|WASTE|EXPIRY_WRITE_OFF|DAMAGE_WRITE_OFF, reason, status: DRAFT|PENDING_APPROVAL|APPROVED|REJECTED,
                  stockCountId?, requestedById, approvedById?, approvedAt?, photoFileIds: String[], version }
StockAdjustmentLine { adjustmentId, productId, batchId?, qtyChange: Qty /* signed */, note? }
AlertState { type: LOW_STOCK|NEAR_EXPIRY_90|NEAR_EXPIRY_30|EXPIRED, productId, locationId, batchId?, firedAt, resolvedAt?;
             @@unique([type, productId, locationId, batchId, resolvedAt]) }   // dedupe: one open alert per key
```

## 5. Customers and receivables

```
enum CustomerType { FARMER TRADER INSTITUTION HOTEL_RESTAURANT RETAIL OTHER }
enum CreditStatus { CASH_ONLY APPROVED PAUSED }
Customer {
  name, phone? @unique (E.164), email?, address?, farmLocation?, type: CustomerType, isSupplyBuyer: Boolean,
  creditStatus: CreditStatus @default(CASH_ONLY), creditLimit: Money @default(0), creditApprovedById?, creditApprovedAt?,
  pausedAt?, pausedReason?,
  consentSms: Boolean, consentEmail: Boolean, consentCapturedAt?, consentCapturedById?,
  optedOutSmsAt?, optedOutEmailAt?, notes?, isActive, version
}
enum InvoiceSource { STORE_CREDIT_SALE SUPPLY FARM_SALE PIGGERY_SALE }
enum InvoiceStatus { DRAFT ISSUED PART_PAID PAID OVERDUE CANCELLED WRITTEN_OFF }
Invoice {
  number @unique, source: InvoiceSource, customerId, unitId, locationId?, saleId? @unique, supplyOrderId? @unique,
  farmSaleId? @unique, pigSaleId? @unique, issueDate: Date, dueDate: Date, amount: Money, amountPaid: Money @default(0),
  status: InvoiceStatus, sentAt?, sentById?, cancelledReason?, writtenOffById?, writtenOffAt?, pdfFileId?, version
}
CustomerPayment { number @unique, customerId, receivedAt, businessDate: Date, amount: Money, method: PaymentMethod,
                  reference?, locationId?, shiftId?, recordedById, unallocated: Money, notes? }
PaymentAllocation { paymentId, invoiceId, amount: Money; @@unique([paymentId, invoiceId]) }
enum PaymentMethod { CASH TRANSFER CARD CREDIT }   // CREDIT only on sales, never on payments
CreditException { customerId, saleId?, amountOverLimit: Money, approvalRequestId, approvedById? }
```

## 6. Sales and POS

```
enum SaleStatus { HELD COMPLETED VOIDED }
Shift {
  locationId, userId, openedAt, businessDate: Date, openingFloat: Money, closedAt?, countedCash?: Money,
  expectedCash?: Money, variance?: Money, status: OPEN|CLOSED|APPROVED, approvedById?, varianceNote?, lockedAt?
}
Sale {
  number @unique /* receipt no */, locationId, shiftId, customerId?, cashierId, status: SaleStatus,
  subtotal: Money, discountTotal: Money, total: Money, paidNow: Money, creditAmount: Money,
  prescriptionId?, heldLabel?, completedAt?, businessDate?: Date, voidedAt?, voidedById?, voidReason?,
  receiptEmailedAt?, receiptPdfFileId?, idempotencyKey? @unique, version
}
SaleLine {
  saleId, productId, packId?, qty: Qty /* in pack units if packId else base */, qtyBase: Qty, unitPrice: Money,
  discountAmount: Money, discountApprovalId?, lineTotal: Money, unitCost: UnitCost /* WAC snapshot per base unit */,
  lineCost: Money, prescriptionLineId?
}
SaleLineBatch { saleLineId, batchId, qtyBase: Qty }
SalePayment { saleId, method: PaymentMethod, amount: Money, reference? }
SaleReturn { number @unique, saleId, locationId, shiftId, status: DRAFT|PENDING_APPROVAL|COMPLETED|REJECTED, reason,
             refundAmount: Money, refundMethod: CASH|TRANSFER|CARD|CREDIT_NOTE, approvalId?, processedById, completedAt? }
SaleReturnLine { returnId, saleLineId, qtyBase: Qty, restock: Boolean /* false → waste write-off */, amount: Money }
ReceiptReprint { saleId, byId, at, reason? }
ThankYouLog { customerId, businessDate: Date, messageId?; @@unique([customerId, businessDate]) }
```

## 7. Advisory

```
enum ProblemKind { PEST DISEASE WEED DEFICIENCY ANIMAL_DISEASE PARASITE OTHER }
enum MoaScheme { IRAC FRAC HRAC ANTHELMINTIC ANTIBIOTIC ANTIPROTOZOAL OTHER }
enum Subject { CROP ANIMAL }
enum Outcome { RESOLVED IMPROVED NO_CHANGE WORSE NOT_RECORDED }

Crop { name @unique, botanicalName?, isActive, isDemo: Boolean }
CropStage { cropId, name, sortOrder: Int, isDemo }
AnimalSpecies { name @unique, isActive, isDemo }      // e.g. pig, poultry (broiler/layer), goat, cattle, fish, dog
AnimalClass { speciesId, name, minWeightKg?, maxWeightKg?, minAgeDays?, maxAgeDays?, isDemo }
Problem { name, kind: ProblemKind, subject: Subject, description?, photoFileIds: String[], isActive, isDemo }
ProblemHost { problemId, cropId?, speciesId? }       // which crops/species it affects
Symptom { description, subject: Subject, isActive, isDemo }
ProblemSymptom { problemId, symptomId, weight: Int @default(1) /* 1-5 */ ; @@unique([problemId, symptomId]) }
ActiveIngredient { name @unique, moaScheme: MoaScheme, moaGroup? /* e.g. "3A", "M5" */, notes?, isDemo }
Protocol {
  problemId, subject: Subject, cropId?, speciesId?, stageIds: String[] /* CropStage ids, empty = any */, animalClassIds: String[],
  productId, efficacyRating: Int /* 1-5 */, isFirstLine: Boolean,
  // crop dosing
  dosePerKnapsack?: Qty, dosePerKnapsackUom?: Uom, knapsackLitres?: Qty /* default setting advisory.defaultKnapsackLitres */,
  sprayVolumeLitresPerHa?: Qty, dosePerHa?: Qty, dosePerHaUom?: Uom,
  // animal dosing
  dosePerKgBw?: Qty, dosePerKgBwUom?: Uom, dosePerHead?: Qty, dosePerHeadUom?: Uom, route?: String, durationDays?: Int,
  // schedule & safety
  intervalDays?: Int, roundsRecommended?: Int, maxApplicationsPerSeason?: Int, phiDays?: Int, reiHours?: Int,
  withdrawalDaysMeat?: Int, withdrawalDaysMilk?: Int, withdrawalDaysEggs?: Int,
  method?: String, ppe?: String, warnings?: String, notes?: String,
  sourceRef?: String /* e.g. product label, NAFDAC leaflet */, isActive, isDemo,
  reviewedAt?, reviewedById?, nextReviewDue?: Date, version
}
ProtocolRevision { protocolId, version: Int, snapshot: Json, changedById, changedAt, changeNote? }
DoNotMix { ingredientAId, ingredientBId, note?; @@unique([ingredientAId, ingredientBId]) }
ProtocolFlag { protocolId?, problemId?, raisedById, message, status: OPEN|RESOLVED|DISMISSED, resolvedById?, resolvedAt?, resolutionNote? }

Consultation {
  number @unique, customerId?, locationId, advisorId, subject: Subject, farmId?, cropCycleId? /* farm-side use */,
  cropId?, stageId?, varietyText?, farmSize?: Qty, farmSizeUom?: HA|ACRE|M2|PLOT, plotSizeM2?: Qty,
  speciesId?, animalClassId?, animalCount?: Int, avgWeightKg?: Qty, ageText?,
  symptomIds: String[], extraSymptomsText?, photoFileIds: String[], severity?: LOW|MEDIUM|HIGH, spreadPct?: Int,
  previousTreatmentsText?, plannedHarvestDate?: Date, suggestedProblems: Json /* ranked snapshot */,
  confirmedProblemId?, status: DRAFT|PRESCRIBED|CLOSED_NO_PRESCRIPTION|CANCELLED, notes?, version
}
Prescription {
  number @unique, consultationId @unique, issuedById, issuedAt, status: DRAFT|AWAITING_CONFIRMATION|ISSUED|CANCELLED,
  requiresAdminConfirmation: Boolean, confirmedById?, confirmedAt?, followUpDate?: Date, emailedAt?, pdfFileId?, saleId?
}
PrescriptionLine {
  prescriptionId, protocolId, productId, packId?, doseSnapshot: Json /* all dose/safety fields copied from protocol */,
  qtyPerApplicationBase: Qty, rounds: Int, totalQtyBase: Qty, packsToBuy: Int, instructions: String,
  warnings: Json /* array of {code, message, severity, acknowledgedById?} */, sortOrder: Int
}
FollowUp { prescriptionId, dueDate: Date, status: DUE|DONE|SKIPPED, outcome: Outcome @default(NOT_RECORDED), notes?, recordedById?, recordedAt? }
```

## 8. Purchasing

```
Vendor {
  name, contactPerson?, phones: String[], emails: String[], address?, categoryKinds: CategoryKind[],
  paymentTermsDays: Int @default(0), paymentTermsText?, bankName?, bankAccountNoEnc?, bankAccountName?, taxId?,
  notes?, isActive, version
}
VendorProduct { vendorId, productId, packId, price: Money /* per pack */, effectiveFrom, leadTimeDays?: Int, minOrderQty?: Qty,
                isPreferred: Boolean, rank: Int @default(1), isActive; @@index([productId]) }
enum PoStatus { DRAFT PENDING_APPROVAL APPROVED SENT CONFIRMED PARTIALLY_RECEIVED RECEIVED CLOSED CANCELLED }
PurchaseOrder {
  number @unique, revision: Int @default(0), vendorId, deliveryLocationId?, deliverToPiggery: Boolean, status: PoStatus,
  orderDate: Date, expectedDate?: Date, promisedDate?: Date, notes?, subtotal: Money, total: Money,
  createdById, approvedById?, approvedAt?, sentById?, sentAt?, confirmedAt?, confirmedById?,
  cancelledAt?, cancelledById?, cancelReason?, splitFlagged: Boolean, pdfFileId?, version
}
PurchaseOrderLine { poId, productId, packId, qtyPacks: Qty, unitPrice?: Money, lineTotal?: Money, qtyReceivedBase: Qty @default(0), note? }
PoRevision { poId, revision: Int, snapshot: Json, changedById, changedAt, reason }
GoodsReceipt { number @unique, poId?, vendorId, locationId?, toPiggery: Boolean, receivedById, receivedAt, businessDate: Date,
               vendorInvoiceNo?, deliveryNoteNo?, notes?, costConfirmed: Boolean, costConfirmedById?, pdfFileId? }
GoodsReceiptLine { grnId, poLineId?, productId, packId, qtyPacks: Qty, qtyBase: Qty, batchNo?, expiryDate?: Date, batchId?,
                   unitCostPerBase?: UnitCost, condition: OK|SHORT|DAMAGED|WRONG_ITEM|EXPIRED, note?, photoFileIds: String[] }
VendorReturn { number @unique, vendorId, grnId?, locationId, status: DRAFT|PENDING_APPROVAL|COMPLETED|CANCELLED, reason, creditAmount?: Money, createdById, approvedById? }
VendorReturnLine { returnId, productId, batchId?, qtyBase: Qty, unitCost?: UnitCost }
VendorInvoice { vendorId, invoiceNo, invoiceDate: Date, dueDate: Date, amount: Money, vatAmount?: Money, whtAmount?: Money,
                amountPaid: Money @default(0), status: UNPAID|PART_PAID|PAID|OVERDUE|CANCELLED|WRITTEN_OFF,
                matchStatus: MATCHED|PRICE_VARIANCE|QTY_VARIANCE|UNMATCHED, fileId?; @@unique([vendorId, invoiceNo]) }
VendorInvoiceGrn { vendorInvoiceId, grnId }
VendorInvoicePo  { vendorInvoiceId, poId }
VendorPayment { number @unique, vendorId, paidAt, amount: Money, method: TRANSFER|CASH|CHEQUE|OTHER, reference?, recordedById, unallocated: Money }
VendorPaymentAllocation { paymentId, vendorInvoiceId, amount: Money }
VendorCreditNote { vendorId, vendorReturnId?, amount: Money, appliedAmount: Money @default(0), note? }
CostAdjustment { productId, locationId, grnLineId?, amount: Money /* signed value change */, qtyOnHandAtAdjust: Qty,
                 avgBefore: UnitCost, avgAfter: UnitCost, varianceExpenseId? /* part not on hand */, reason, createdById, at }
```

## 9. Supply

```
SupplySource { name, type: OWN_FARM|EXTERNAL, unitId? /* when OWN_FARM */, contactPerson?, phone?, location?,
               bankName?, bankAccountNoEnc?, bankAccountName?, produceSupplied?: String, notes?, isActive }
enum SupplyStatus { ORDERED SOURCED DISPATCHED DELIVERED INVOICED PAID CANCELLED }   // own-store orders end at DELIVERED
SupplyOrder {
  number @unique, destinationType: EXTERNAL_BUYER|OWN_STORE, customerId?, destinationLocationId?, orderDate: Date,
  requiredDate?: Date, deliveryAddress?, instructions?, status: SupplyStatus, createdById, cancelledReason?,
  invoiceId? @unique, transferId? @unique, version
}
SupplyOrderLine {
  supplyOrderId, productId /* PRODUCE */, qtyRequestedKg: Qty, qtySourcedKg: Qty @default(0), qtyDispatchedKg: Qty @default(0),
  qtyDeliveredKg?: Qty, qtyAcceptedKg?: Qty, qtyRejectedKg?: Qty, pricePerKg?: Money /* Admin/Ops, external only */, lineTotal?: Money
}
SupplySourcing {
  supplyOrderLineId, sourceId, harvestId?, collectedAt, qtyCollectedKg: Qty, qtyWeighedKg: Qty, grade?, wasteAtPickupKg: Qty @default(0),
  purchasePricePerKg?: Money /* Admin/Ops; OWN_FARM uses farm cost */, totalPurchaseCost?: Money, paymentStatus: UNPAID|PART_PAID|PAID|NOT_APPLICABLE,
  photoFileIds: String[], recordedById
}
DeliveryTrip { number @unique, tripDate: Date, vehicle?, driverName?, departedAt?, arrivedAt?, routeNote?, distanceKm?: Qty,
               cost?: Money /* Admin/Ops */, allocationBasis: WEIGHT|EQUAL|MANUAL, receiptFileIds: String[], recordedById }
TripOrder { tripId, supplyOrderId, allocatedCost?: Money; @@unique([tripId, supplyOrderId]) }
SupplyWaste { supplyOrderId, supplyOrderLineId?, stage: PICKUP|TRANSIT|DELIVERY_REJECT|HOLDING, qtyKg: Qty, reason, photoFileIds: String[], recordedById, at }
DeliveryAcceptance { supplyOrderId @unique, deliveredAt, receivedByName, receivedByPhone?, signatureFileId?, notes?, recordedById }
SourcePayment { number @unique, sourceId, paidAt, amount: Money, method, reference?, recordedById }
SourcePaymentAllocation { paymentId, sourcingId, amount: Money }
```

## 10. Farms

```
Farm { unitId @unique, locationId @unique, name, address?, sizeHa?: Qty, waterSource?, managerUserId?, isActive }
Plot { farmId, code, name?, areaM2: Qty, type: OPEN_FIELD|GREENHOUSE|GARDEN|NURSERY_AREA, beds?: Int, status: ACTIVE|FALLOW|RETIRED,
       allowMultipleCycles: Boolean @default(false), notes?; @@unique([farmId, code]) }
enum CropCycleStatus { PLANNED NURSERY GROWING HARVESTING CLOSED ABANDONED }
CropCycle { number @unique, farmId, plotId, cropId, varietyText?, botanicalName?, startDate: Date, expectedHarvestDate?: Date,
            status: CropCycleStatus, closedAt?, notes?, version }
SoilRecord { farmId, plotId, date: Date, observation, testResultFileIds: String[], operatorId?, operatorName?, notes? }
SoilApplication { soilRecordId, productId, batchId?, qtyBase: Qty, method?, equipment?, stockMovementId? }   // fertilizer/amendment
NurseryBatch { number @unique, farmId, cropCycleId?, cropId, varietyText?, sowDate: Date, seedBatchId?, seedQtyBase?: Qty,
               qtySown: Int, numberGerminated?: Int, germinationPct?: Pct, expectedTransplantDate?: Date, notes? }
Transplanting { cropCycleId, nurseryBatchId?, date: Date, noOfBeds?: Int, bedSpacing?, populationPerBed?: Int, totalPopulation?: Int,
                observations?, photoFileIds: String[] }
enum TreatmentKind { FOLIAR FERTILIZER_PELLET FUNGICIDE INSECTICIDE HERBICIDE NEMATICIDE GROWTH_BOOSTER OTHER }
Treatment {
  number @unique, cropCycleId, plotIds: String[], appliedAt: DateTime, kind: TreatmentKind, productId, batchId?,
  dosePerKnapsack?: Qty, dosePerKnapsackUom?: Uom, knapsacks?: Qty, qtyUsedBase: Qty,
  problemId?, problemText?, infestationSeverity?: LOW|MEDIUM|HIGH, operatorId?, operatorName?, consultationId?,
  warnings: Json, notes?, stockMovementId?, isPlanned: Boolean, plannedFor?: DateTime, status: PLANNED|DONE|CANCELLED
}
Equipment { farmId?, locationId?, name, type, serialNo?, status: ACTIVE|UNDER_REPAIR|RETIRED, serviceIntervalDays?: Int, lastServicedAt?: Date, notes? }
EquipmentLog { equipmentId, date: Date, kind: CLEANING|SERVICE|BREAKDOWN|REPAIR, byName?, byUserId?, notes?, expenseId?, photoFileIds: String[] }
Harvest { number @unique, cropCycleId, date: Date, marketableQty: Qty, uom: Uom /* KG default */, wasteQty: Qty, plantMortality?: Int, notes?, recordedById }
HarvestAllocation { harvestId, destination: STORE|SUPPLY|DIRECT_SALE|WASTE, qty: Qty, locationId?, transferId?, supplySourcingId?, farmSaleId?, unitCost?: UnitCost }
FarmSale {
  number @unique, farmId, harvestId?, date: Date, cropId, productId?, qtySold: Qty, uom: Uom, customerId?, buyerName?,
  marketDestination?, agentName?, status: RECORDED|PRICED|CANCELLED, recordedById,
  unitPrice?: Money, total?: Money, agentFee?: Money, logisticsCost?: Money, net?: Money, pricedById?, pricedAt?, invoiceId?
}
FarmTask { farmId, plotId?, cropCycleId?, equipmentId?, title, type: SPRAY|FERTILIZE|TRANSPLANT|HARVEST|WEED|SERVICE|CLEAN|OTHER,
           dueDate: Date, assignedToUserId?, assignedToName?, status: OPEN|DONE|CANCELLED, completedAt?, completedById?,
           recurrence?: Json /* {everyDays:n, until?} */, sourceType?, sourceId? }
```

## 11. Finance and piggery basic

```
ExpenseCategory { name @unique, unitTypes: UnitType[], isActive }
// seed: Transportation, Chemicals, Custom hire, Fertilizer and lime, Gasoline fuel and oil, Farm workers, Professional fees,
// Land rent, Seeds and seedlings, Utilities, Machinery, Maintenance, Construction, Feed, Drugs and vaccines, Labour (casual),
// Rent, Salaries (auto), Stock consumed (auto), Miscellaneous, Others
enum ExpenseStatus { SUBMITTED QUERIED CONFIRMED PENDING_APPROVAL APPROVED REJECTED }
enum ExpenseSource { MANUAL AUTO_STOCK AUTO_PAYROLL AUTO_PIGGERY_ISSUE AUTO_REPAIR RECURRING }
Expense {
  number @unique, unitId, locationId?, farmId?, cropCycleId?, plotId?, date: Date, categoryId, description,
  amount?: Money, vendorId?, receiptFileIds: String[], status: ExpenseStatus, source: ExpenseSource, sourceRefType?, sourceRefId?,
  submittedById, confirmedById?, confirmedAt?, approvedById?, approvedAt?, queryNote?, recurringRuleId?, version
}
RecurringExpenseRule { unitId, categoryId, description, amount: Money, frequency: MONTHLY|WEEKLY, dayOfPeriod: Int, startDate: Date, endDate?: Date, isActive }
PigSale { number @unique, date: Date, customerId?, buyerName?, pigsCount: Int, totalWeightKg?: Qty, amount: Money,
          status: UNPAID|PART_PAID|PAID, invoiceId?, notes?, recordedById }
HeadcountSnapshot { unitId, month: Date /* first day */, count: Int, note?; @@unique([unitId, month]) }
UnitPeriodSummary { unitId, periodType: DAY|WEEK|MONTH, periodStart: Date, metrics: Json, refreshedAt; @@unique([unitId, periodType, periodStart]) }
WeeklySummaryRun { windowStart, windowEnd, includedBusinessDates: Date[], status, pdfFileId?, sentAt? }
ClosedPeriod { month: Date @unique /* first day */, closedById, closedAt, reopenedById?, reopenedAt?, reason? }
DashboardPreference { userId @unique, layout: Json }
```

## 12. Payroll

```
enum PayFrequency { MONTHLY WEEKLY }
enum RateBasis { FIXED DAILY HOURLY }
Employee {
  staffCode @unique, fullName, designation, unitId, locationId?, startDate: Date, endDate?, status: ACTIVE|ON_LEAVE|EXITED,
  payFrequency: PayFrequency, rateBasis: RateBasis, email?, phone?, bankName?, bankAccountNoEnc?, bankAccountName?,
  pensionPin?, pfaName?, taxId?, pensionApplies: Boolean @default(true), nhfOptIn: Boolean, nhisAmount?: Money, annualRentPaid?: Money, rentEvidenceFileIds: String[],
  payslipPasswordEnc?, notes?, version
}
SalaryComponent { employeeId, type: BASIC|HOUSING|TRANSPORT|OTHER_ALLOWANCE|DAILY_RATE|HOURLY_RATE|OVERTIME_RATE, name,
                  amount: Money /* per pay period for FIXED; per day/hour for rates */, isPensionable: Boolean, isTaxable: Boolean,
                  effectiveFrom: Date, effectiveTo?: Date }
AttendanceEntry { employeeId, periodStart: Date, periodEnd: Date, daysWorked?: Qty, hoursWorked?: Qty, overtimeHours?: Qty,
                  absenceDays?: Qty, enteredById, confirmedById?, confirmedAt?, note?; @@unique([employeeId, periodStart]) }
TaxRuleSet {
  name, effectiveFrom: Date, bands: Json /* [{upTo: "800000", rate: "0"}, ...] annual, last band upTo null */,
  rentReliefPct: Pct, rentReliefCap: Money, pensionEmployeePct: Pct, pensionEmployerPct: Pct,
  pensionBase: GROSS|BASIC_HOUSING_TRANSPORT|PENSIONABLE_COMPONENTS, nhfPct: Pct, nhfBase: GROSS|BASIC,
  nsitfEmployerPct: Pct, minimumWageAnnual: Money, exemptAtOrBelowMinimumWage: Boolean,
  weeklyMethod: ANNUALISE_52|CUMULATIVE_MONTH, isActive, approvedNote? /* accountant sign-off */
}
enum PayrollRunStatus { DRAFT IN_REVIEW APPROVED PARTIALLY_PAID PAID LOCKED CANCELLED }
PayrollRun { number @unique, frequency: PayFrequency, periodStart: Date, periodEnd: Date, payDate: Date, taxRuleSetId,
             status: PayrollRunStatus, preparedById, submittedAt?, approvedById?, approvedAt?, lockedAt?, totals: Json, notes?, version }
PayrollLine {
  runId, employeeId, components: Json, basic: Money, allowances: Money, overtime: Money, bonus: Money, otherEarnings: Money,
  absenceDeduction: Money, gross: Money, pensionEmployee: Money, pensionEmployer: Money, nhf: Money, nhis: Money,
  rentRelief: Money /* annual relief used */, chargeableAnnual: Money, annualTax: Money, paye: Money,
  advanceRecovery: Money, otherDeductions: Json, otherDeductionsTotal: Money, broughtForward: Money /* unpaid balance from previous run */,
  netPay: Money, salaryDue: Money, amountPaid: Money @default(0), balanceRetained: Money, comment?, adminComment?,
  calcSnapshot: Json, manuallyAdjusted: Boolean, highlightForAdmin: Boolean, version; @@unique([runId, employeeId])
}
PayrollAdjustment { runId, employeeId, kind: BONUS|COMMISSION|ALLOWANCE|DEDUCTION|OVERTIME_AMOUNT, amount: Money, reason, createdById }
Advance { number @unique, employeeId, amount: Money, reason, requestedAt, approvedById?, approvedAt?, status: PENDING|ACTIVE|SETTLED|CANCELLED,
          plan: LUMP_SUM|INSTALMENTS, instalmentAmount?: Money, instalments?: Int, balance: Money }
AdvanceRepayment { advanceId, payrollLineId?, amount: Money, at, note? }
Payslip { payrollLineId @unique, pdfFileId, generatedAt, emailStatus: NOT_SENT|QUEUED|SENT|FAILED|NO_EMAIL, sentAt?, messageId? }
PayrollPayment { runId, employeeId, amount: Money, paidAt, reference?, recordedById }
BankScheduleExport { runId, format: String, fileId, createdById }
```

## 13. Notifications and files

```
enum Channel { EMAIL SMS IN_APP }
NotificationTemplate { key, channel: Channel, subject?, body /* handlebars */, allowedFieldClasses: String[], version: Int, isActive, updatedById?;
                       @@unique([key, channel, version]) }
OutboundMessage {
  channel: Channel, templateKey, templateVersion: Int, toAddress, toName?, customerId?, vendorId?, employeeId?, userId?,
  entityType?, entityId?, subject?, body /* rendered */, attachmentFileIds: String[], status: QUEUED|SENT|DELIVERED|FAILED|BOUNCED|SUPPRESSED,
  providerMessageId?, attempts: Int, lastError?, triggeredById?, scheduledFor?: DateTime, sentAt?, deliveredAt?
}
InAppNotification { userId, type, title, body, link?, entityType?, entityId?, severity: INFO|WARNING|CRITICAL, readAt? }
NotificationPreference { userId, type, email: Boolean, inApp: Boolean, digest: Boolean; @@unique([userId, type]) }
FileObject { key @unique, bucket, mimeType, sizeBytes: Int, originalName?, uploadedById?, entityType?, entityId?, purpose }
ReminderBatch { status: DRAFT|APPROVED|SENT|CANCELLED, items: Json /* invoiceIds + channels */, createdAt, approvedById?, approvedAt? }
ImportJob { type, fileId, status: UPLOADED|VALIDATING|VALID|INVALID|COMMITTING|COMMITTED|FAILED, summary: Json, errors: Json, createdById, committedAt? }
```

## 14. Key indexes and constraints (must exist)

- `StockMovement(productId, locationId, at)`, `StockMovement(refType, refId)`, `StockMovement(businessDate)`.
- `Sale(locationId, businessDate)`, `Sale(customerId)`, `Sale(status)`.
- `Invoice(customerId, status)`, `Invoice(dueDate)`.
- `PurchaseOrder(vendorId, orderDate)`, `PurchaseOrder(status)`.
- `Expense(unitId, date)`, `Expense(status)`.
- `Treatment(cropCycleId, appliedAt)`, `Harvest(cropCycleId, date)`.
- `OutboundMessage(status, createdAt)`, `OutboundMessage(entityType, entityId)`.
- `AuditLog(entityType, entityId)`, `AuditLog(actorId, at)`.
- Check constraints (raw SQL in migrations): `StockBalance.qtyOnHand >= 0` unless setting allows negative
  (enforce in service; DB check only when setting is false: implement in service, not DB, to keep it configurable);
  money columns `>= 0` where semantically non-negative (totals, amounts, limits).
