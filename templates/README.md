# GDAS Operations Platform: screen templates

A clickable preview of the proposed screens, for management approval. It is plain HTML, CSS and JavaScript.
It is not connected to the app in `gdas-brief/` and does not change it.

## How to open

Double-click `index.html`. It opens in any modern browser and needs no server or install.
An internet connection is only used to load the Inter font; without it the pages fall back to the system font.

- Pick a role on the index page, or switch role from the initials button (top right) on any screen.
- Switch light and dark theme from the same menu.
- Narrow the browser window to see the phone layout (bottom tab bar), or open the folder on a phone or tablet.

## Phone and tablet behaviour

- Every tap target is at least 44px; form fields use 16px text so iPhones don't zoom in.
- Tables turn into labelled cards on phones; empty fields are left out.
- Dialogs open as bottom sheets with the main button pinned at the bottom.
- KPI tiles sit two or three per row; charts keep only the highlighted value label.
- Point of sale: on phones a running total with View cart / Pay sits above the tab bar;
  on tablets the products and cart stay side by side.
- Task and supply boards show one column at a time and snap when swiped.

## Screens

| File | Screen | Main users |
|---|---|---|
| `login.html` | Sign in, 2-step code, POS PIN | Everyone |
| `dashboard.html` | Overview dashboard | Admin, Operations manager |
| `store-home.html` | Store home | Store attendant |
| `pos.html` | Point of sale (working cart, weighing, payment, receipt) | Store attendant, managers |
| `advisory.html` | Consultation, 6 steps | Store attendant, Admin, Ops |
| `inventory.html` | Stock on hand, ledger, transfers, counts | All roles |
| `approvals.html` | Approvals inbox | Admin, Operations manager |
| `purchasing.html` | Purchase orders and Send | Admin, Operations manager |
| `supply.html` | Produce supply board | Supply officer, managers |
| `farms.html` | Farm monitoring (crop cycle) | Farm manager, managers |
| `farm-tasks.html` | Farm task board | Farm manager, managers |
| `finance.html` | Finance | Admin, Operations manager (partial) |
| `payroll.html` | Payroll run | Admin, Operations manager |
| `customers.html` | Customers and credit | Store attendant, managers |
| `reports.html` | Report catalogue | All roles |
| `settings.html` | Settings (own account for all; the rest Admin only) | Admin |

## What the preview demonstrates

- Role-based screens: menus, columns and panels change per role. Money a role may not see is removed and shown as a lock note.
- The ₦200,000.00 PO rule, the split-PO flag, and Send buttons that wait for a person.
- Payroll approval by Admin, with the Operations manager's own line highlighted.
- Status shown as symbol, word and colour.

## Not real

All names, figures and document numbers are invented. Advisory rates, pre-harvest intervals and withdrawal
periods are placeholders. Buttons that approve, send or save only show a confirmation.

## Files

- `assets/css/gdas.css`: design tokens (colours, type, spacing), light and dark themes, all components.
- `assets/js/gdas.js`: app shell (top bar, side rail, notifications drawer), role switching, money masking,
  modals, charts, and the isometric farm illustration.
