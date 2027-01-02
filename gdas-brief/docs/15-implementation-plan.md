# 15. Implementation plan for docs 13 and 14

Written 2 Dec 2026. It puts the fixes in `docs/13-problems-to-solve.md` (written "13 #n" or "13 Cn") and
`docs/14-ui-improvements.md` (written "14-An", "14-Dn" and so on) into stages. Each stage ends in something GDAS can test.
The order follows what each fix depends on. Every item in both documents is placed below.

> **Signed off.** Stages 1 to 7 are checked and approved by GDAS, on the owner's instruction of 2 January 2027.

## Stage 1: Quick fixes and the bug GDAS reported

Small items that need no decision.

| Item | What |
|---|---|
| 14-A7 | Fix the blank camera scanner: a time limit with a "why" message, "Type the code instead", switch camera, torch, 44px Cancel. Then add the scanner to stock counts and receiving |
| 14-A1 | `CLAUDE.md` and `PROGRESS.md` say the design is Leaf; the earlier design files are removed |
| 14-A3 | The three `Number()` money sums use the shared decimal helpers |
| 14-A4, E3 | A confirmation on every Send, write-off, void and payment action |
| 14-A5, A6 | Each role gets the tab bar the spec lists; store attendants go to `/counter` when they sign in |
| 14-B1 | "Request transfer" on the till opens a filled-in form, with a 44px tap area |
| 14-C2, C4 | The prescription says "Not set in the knowledge base"; a payroll check links to the employee |

## Stage 2: Ground rules for the books

Do these before any automatic expense exists.

| Item | What |
|---|---|
| 13 #13 + 14-D10 | A closed-month check on every document type; only the Admin can act in a closed month, with a reason |
| 13 #14 | Harvest allocations get their own business date; existing rows are filled in from `createdAt` |
| 13 #10 | Cash collected is credited to the unit that earned the sale, through the payment's allocations |

## Stage 3: Costs missing from the P&L

The biggest effect: profit is overstated today.

| Item | What |
|---|---|
| 13 #1 + 14-D1 | An "Inputs used" line on the farm P&L, plus a line for inputs not linked to a crop cycle |
| 13 #3 + 14-D3 | Stock losses booked as `AUTO_STOCK` expenses. Stock gains wait for decision D-4 |
| 13 #4 + 14-D4 | Writing off an invoice creates a bad-debt expense |
| 13 #8 | Purchase price differences found at receiving are booked as an expense |
| 13 #12 + 14-D9 | Till shortages become an expense; a cash-variance report per attendant |
| 13 #11 + 14-D8 | Expenses can be marked paid; the cash position includes them |

## Stage 4: Farm and pig sales

Needs decision D-1.

| Item | What |
|---|---|
| 13 #5 + 14-D5 | A dashboard item, a daily alert and a filter for farm sales waiting for a price |
| 13 #6 + 14-D6 | The amount paid is recorded; an invoice is raised for the balance |
| 13 #7, C8 + 14-D7 | Every sale is checked against what its harvest has left; a harvested / sent / sold / wasted report |
| 13 #16 + 14-D16 | The Admin can void a pig sale |
| 14-B4 | One Piggery item in the navigation |

## Stage 5: Moving stock between places

Store-to-farm requests need decision D-3.

| Item | What |
|---|---|
| 13 #2 + 14-D2 | Unused requisitioned items can be returned to the store (new transfer kind `REQUISITION_RETURN`) |
| 13 C5 + 14-D14 | A weekly prompt listing farm inputs that haven't been used or are near expiry |
| 13 C4 + 14-D13 | The requisition form shows how much each source store holds |
| 13 C1 + 14-B2, D11 | A "Where else is it?" lookup across all stores, farms and unallocated harvest |
| 13 C3 | Refer the customer to another place, with an optional hold on the stock |
| 13 C2 + 14-D12 | Stores request stock from another store or a farm; the source sees an incoming queue |

## Stage 6: Field evidence and farm attendance

| Item | What |
|---|---|
| 14-A2 | One shared photo picker on the advisory, farm and supply screens, plus a signature pad on the delivery form |
| 13 #15 + 14-B3 | Farm managers enter attendance for their own weekly-paid workers, with no pay shown |

## Stage 7: Admin view and produce cost

Needs decisions D-2 and D-5.

| Item | What |
|---|---|
| 13 #9 | Early harvests are re-valued, either by a true-up at cycle close or a standard cost per crop |
| 13 C6 + 14-D15 | An Admin-only "Money flow" page (only useful once Stages 3 to 5 exist) |
| 13 C7 | Farm input budgets (optional) |

## Throughout every stage

- **14-E1:** each stage's screens are checked in a browser for every role, at 375, 768 and 1280px wide. Playwright tests are
  added for one finance, one payroll and one piggery journey.
- **14-E2:** a large file is split when it is next changed, not as a project of its own.
- **14-E4:** loading skeletons last.

## Decisions from GDAS (3 Dec 2026)

- **D-1: No.** Farm managers do not price their own farm sales (decision D29).
- **D-2: No.** Money flow is for the Admin only (D30).
- **D-3: Yes, the Admin approves.** A store may request stock from a farm (D31).
- **D-5: True-up** at cycle close (D32).
- **D-4 is still open**: stock gains are not booked yet.

## Open questions for GDAS (as first asked)

Send these now so Stages 3 to 7 aren't held up.

- **D-1:** should farm managers price their own farm sales?
- **D-3:** can a store request stock from a farm, and who approves?
- **D-4:** how are stock gains booked? The accountant needs to confirm.
- **D-5:** true-up at cycle close, or a standard cost per crop?
- **D-2:** blank in the decisions table of doc 13, although 13 C6 refers to it. It is assumed to ask whether the Operations
  Manager sees Money flow.
- **Old audit items:** 14-C1 needs a hazard-class decision, 14-C5 needs the timing of the sale number, and 14-C6 needs an
  expected-yield field. 14-C3 (register export) and 14-C7 (consultation steps) can be planned for whenever they are wanted.

## Notes on doc 13 Part E

Partly out of date as of 2 Dec 2026:

- **Test site:** up again on a new Azure subscription (France Central).
- **CI:** the API type check and unit tests run in CI from the repository-root workflow and passed on 2 Dec. The web and
  integration tests still don't run there.
