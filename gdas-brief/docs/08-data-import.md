# 08. Data import (Excel)

GDAS's existing sheets are empty templates, so go-live starts from clean imports. Each import type has a downloadable
`.xlsx` template (header row + one example row marked `EXAMPLE` in column A that the importer ignores + a "Notes" sheet
explaining each column, allowed values and the units).

## 1. Process

Upload → validate (worker) → preview (counts: create/update/skip; row-level errors with row number, column, message) →
commit (single transaction per import; all-or-nothing) → summary. Imports are ADMIN-only (OPS for catalogue/vendors/knowledge base).
Every commit is audited with the file reference. Re-running the same file is idempotent (match on natural keys).

## 2. Templates

| Type | Natural key | Columns (required*) |
|---|---|---|
| `categories` | name | name*, kind* (CategoryKind) |
| `products` | sku | sku*, name*, category*, type*, baseUom*, allowDecimalQty, brand, formulation, nafdacNo, isRestricted, tracksBatch, tracksExpiry, sellAtStore, useOnFarm, withdrawalDaysMeat, withdrawalDaysMilk, withdrawalDaysEggs, sellWithinDays, barcode, packName, packUom, unitsPerPack, sellingPrice, notes |
| `packs` | sku + packName | sku*, packName*, uom*, unitsPerPack*, barcode, isSellable, isPurchasable, isDefaultSale, sellingPrice |
| `prices` | sku + packName + effectiveFrom | sku*, packName (blank = base unit), sellingPrice*, effectiveFrom* |
| `reorder` | sku + locationCode | sku*, locationCode*, minLevel*, reorderQty, coverDays |
| `vendors` | name | name*, contactPerson, phones (comma), emails (comma), address, categoryKinds, paymentTermsDays, bankName, bankAccountNo, bankAccountName, taxId |
| `vendor-products` | vendor + sku + packName | vendor*, sku*, packName*, price*, effectiveFrom*, leadTimeDays, minOrderQty, isPreferred |
| `opening-stock` | locationCode + sku + batchNo | locationCode*, sku*, qtyBase*, unitCost*, batchNo (required if tracksBatch), expiryDate (required if tracksExpiry), receivedDate |
| `customers` | phone | name*, phone*, email, type, address, farmLocation, isSupplyBuyer, consentSms, consentEmail, creditStatus (ADMIN only), creditLimit |
| `opening-receivables` | invoiceRef | customerPhone*, invoiceRef*, issueDate*, dueDate*, amount*, amountPaid, unitCode* |
| `opening-payables` | vendor + invoiceNo | vendor*, invoiceNo*, invoiceDate*, dueDate*, amount*, amountPaid |
| `employees` | staffCode | staffCode*, fullName*, designation*, unitCode*, locationCode, startDate*, payFrequency*, rateBasis*, email, phone, bankName, bankAccountNo, bankAccountName, pensionApplies, pfaName, pensionPin, taxId, nhfOptIn, nhisAmount, annualRentPaid |
| `salary-components` | staffCode + type + name + effectiveFrom | staffCode*, type*, name*, amount*, isPensionable, isTaxable, effectiveFrom* |
| `supply-sources` | name | name*, type*, unitCode (OWN_FARM), contactPerson, phone, location, produceSupplied |
| `plots` | farmCode + plotCode | farmCode*, plotCode*, name, areaM2*, type*, beds |
| `kb-crops` | name | name*, botanicalName, stages (pipe-separated in order) |
| `kb-species` | name | name*, classes (pipe-separated; `name:minKg-maxKg`) |
| `kb-active-ingredients` | name | name*, moaScheme*, moaGroup |
| `kb-product-ingredients` | sku + ingredient | sku*, ingredient*, concentration |
| `kb-problems` | name + subject | name*, kind*, subject*, hosts* (pipe-separated crop/species names), description |
| `kb-symptoms` | description + subject | description*, subject*, problems (pipe-separated `problem:weight`) |
| `kb-protocols` | problem + host + sku + stages | problem*, subject*, host*, stages, animalClasses, sku*, efficacyRating*, isFirstLine, dosePerKnapsack, dosePerKnapsackUom, knapsackLitres, sprayVolumeLitresPerHa, dosePerHa, dosePerHaUom, dosePerKgBw, dosePerKgBwUom, dosePerHead, dosePerHeadUom, route, durationDays, intervalDays, roundsRecommended, maxApplicationsPerSeason, phiDays, reiHours, withdrawalDaysMeat, withdrawalDaysMilk, withdrawalDaysEggs, method, ppe, warnings, sourceRef*, reviewedAt* |
| `kb-do-not-mix` | ingredientA + ingredientB | ingredientA*, ingredientB*, note |

## 3. Validation rules (examples)

- **Selling prices** can go on the products sheet (for the pack named there, or the pack the product is sold in, or one base
  unit if it has no pack), on the packs sheet (for that pack), or on the prices sheet when a price should start on a chosen
  date. On the first two a price counts from the moment of the import, and a blank cell leaves the price as it is. A price for
  one ML, G, L or KG with no pack is allowed with a warning.
- **Blank cells when a row updates something already saved:** for products, packs and the knowledge base's crops, animals, ingredients,
  problems and symptoms, a blank cell (or a column left out) leaves that detail as it is; clear a detail on its own page. A
  `kb-protocols` row is the whole protocol: a blank there means "none", and the version before it is kept in the history.
- Enum values case-insensitive; trimmed; Nigerian phone numbers accepted as `080…`, `+23480…`, `23480…` → E.164.
- Money and quantities: numbers only, no currency symbols (strip "₦" and commas with a warning).
- Dates: Excel date cells or `YYYY-MM-DD` or `DD/MM/YYYY`.
- Foreign keys by natural key must exist (or be created earlier in the same import batch where the template allows).
- Opening stock: one import per location; creates OPENING movements dated go-live date (setting `system.goLiveDate`); refuses
  if the location already has movements other than OPENING.
- Knowledge base protocols: crop subject requires dosePerKnapsack or dosePerHa; animal requires dosePerKgBw or dosePerHead;
  `sourceRef` and `reviewedAt` mandatory (production content must be traceable).
- Bank account numbers: 10 digits (NUBAN) check; stored encrypted.
