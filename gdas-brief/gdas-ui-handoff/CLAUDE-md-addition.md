## UI design (approved 25 Nov 2026)

- The UI follows the **Neubrutalism harvest** design system. Before building or changing any screen,
  read `design-system/gdas-operations-platform/MASTER.md`, then `design-system/gdas-operations-platform/pages/<page>.md`
  if it exists (page rules override Master), then that screen's section in `docs/design/ui-handoff.md`.
- Reference layouts: `docs/design/canvas-source/NB-*.dc.html` (inline-styled HTML from the design canvas — translate to
  React + Tailwind + shadcn/ui; do not copy inline styles or the `<x-dc>`/`sc-if` template tags).
- Theme tokens live in `apps/web/src/styles/gdas-neubrutalism.css`. Use semantic Tailwind/shadcn tokens
  (`bg-primary`, `bg-cta`, `border-border`) — never raw hex in components.
- Use the `ui-ux-pro-max` plugin (UI UX Pro Max) for UI decisions and reviews, with `--stack shadcn` for
  implementation guidance. Treat its output as recommendations; the non-negotiable rules above win.
- Design rules that are also product rules: money fields the role can't see are removed by the API and shown as a lock
  note; Send buttons for POs, supply invoices, payslips and reminders stay disabled until approved; status is always
  symbol + word + colour; contrast ≥ 4.5:1; touch targets ≥ 44px (48+ on tablet screens).
- Advisory screens show placeholders for rates, PHIs and withdrawal periods unless they come from approved KB rows.
