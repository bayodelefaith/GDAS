# Design System Master: GDAS Operations Platform

> **Superseded on 30 Nov 2026.** The app now follows the Leaf screen templates in `templates/` (repository root), with
> tokens in `apps/web/src/styles/gdas-leaf.css`. The Neubrutalism styling rules below no longer apply; the product rules
> (lock notes, Send buttons that wait for a person, symbol + word + colour, contrast, 44px targets) still do.

> Global source of truth for UI work. Page files in `pages/` override this file for their page.
> Chosen direction: **Neubrutalism harvest** (approved 25 Nov 2026). Built with the UI UX Pro Max
> skill (v2.15.0): style "Neubrutalism", font pairing "Neubrutalist Bold", palette anchored on the
> skill's "Agriculture/Farm Tech" green. This replaces the first generated Master (Swiss minimal);
> the original output is kept in `MASTER.generated.md` for reference.

## Product context
- Internal operations app for GDAS (Nigeria): 2 stores, 2 farms, produce supply, piggery,
  purchasing, payroll, staff-assisted advisory. Staff only.
- Stack: React + Vite, Tailwind CSS, shadcn/ui, Recharts (see `CLAUDE.md` and `docs/02-architecture.md`).
- Users: managing director and finance (desktop), store managers (desktop/tablet), cashiers (tablet at the counter).

## Style: Neubrutalism
- Borders: 3px solid #000 on cards, inputs, buttons, table header. Row dividers 2px #000.
- Shadows: hard offset only — `4px 4px 0 #000` (default), `5–6px` for hero tiles. No blur, no gradients.
- Corners: 0 radius everywhere.
- Pressed state: element moves 2px down-right into its shadow (150ms). Disabled: dashed border, no shadow, label says why.
- Layout: sidebar + content on desktop; Bento grid (varied spans, 20px gap) for dashboards; header-only layout on the counter tablet.

## Colours (all text pairs ≥ 4.5:1; checked)
| Role | Hex | Use |
|---|---|---|
| Primary | `#15803D` | Brand, Approve/Done, positive, links. White text (5.0:1). |
| CTA / highlight | `#FFDB58` | The one "do this next" action per area, current step, warnings chips. Black text. |
| Ink | `#000000` | Text, borders, shadows |
| Background | `#FFFBEB` | Page |
| Card | `#FFFFFF` | Surfaces |
| Selected / OK | `#BBF7D0` | Selected chips, OK fill |
| Muted surface | `#F5F5F4` | Disabled, empty |
| Muted text | `#262626` | Secondary text |
| Warning text | `#9A3412` | Warning words on white (7.3:1) |
| Danger | `#B91C1C` | Out of stock, reject, failed. White text (6.5:1) |

## Typography
- Headings: **Lexend Mega** 800, uppercase, letter-spacing −0.04em. Page title 26px, card heading 13px.
  Never for body text or numbers (too wide).
- Body / tables / numbers: **Public Sans** 400–800, 14–16px, line-height 1.5, `font-variant-numeric: tabular-nums` for figures.
- Google Fonts: `https://fonts.googleapis.com/css2?family=Lexend+Mega:wght@700;800&family=Public+Sans:wght@400;600;700;800&display=swap`

## Spacing
4 · 8 · 12 · 16 · 20 · 28 px. Card padding 16–20px. Touch targets 44px minimum, 48px default buttons, 56–60px on the counter tablet.

## Components (map to shadcn/ui)
- Card → `Card` + `.nb-card`. Button → `Button` variants: `default` (green), `cta` (yellow), `outline` (white), `destructive-outline` (white, red text).
- Status badge → `Badge`: always symbol + word + colour (✓ OK, ▲ LOW, ● OUT SOON, DEMO).
- Step indicator → ordered list, current step yellow with `aria-current="step"`, done steps green with ✓.
- Data table → shadcn `DataTable` (TanStack). Yellow header row, 2px row lines, `overflow-x-auto` wrapper, checkbox column + green bulk-action bar.
- Charts (Recharts): trends = line chart, solid green vs dashed black, 4px strokes, direct end labels, "View as table" link.
  Targets = bullet chart with number and target as text. Comparisons = bars sorted largest first.
- Locked money field → dashed card with lock icon: "Margin and stock value aren't sent to your role."

## Interaction rules
- Anything that sends money or documents out (PO, supply invoice, payslips, reminders) has a disabled Send until approved, then shows "Sending…" → "Sent HH:MM".
- Motion 150ms; none under `prefers-reduced-motion`.
- Focus: 3px #15803D outline, 3px offset. Never removed.
- Icons: inline SVG (Lucide-style), 2.4–2.5 stroke. No emoji as icons.

## Anti-patterns
- Colour-only status. Gradients or blurred shadows. Rounded corners. Lexend Mega for body text.
- More than one yellow action per area. Hiding money fields only in the UI (the API must remove them).

## Pre-delivery checklist
- [ ] Contrast ≥ 4.5:1 for all text, including on green and yellow
- [ ] 3px focus ring visible on every interactive element
- [ ] Touch targets ≥ 44px (48+ on tablet screens)
- [ ] Naira as ₦1,234,567.89; dates as 25 Nov 2026; WAT
- [ ] Works at 375, 768, 1024, 1440px; wide tables scroll inside their box
- [ ] Reduced motion respected
