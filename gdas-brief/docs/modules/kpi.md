# Staff scorecards (KPI, D43)

Source: the owner's "Staff KPI system for GDAS proposal" (Dec 2026). Decision D43 is authoritative.

## What a scorecard is

One per person per month (`kpi_scorecards`), for every active user except the Admin, and for every employee with no app
account who worked in the month (`kpiRole = NO_APP`). Worked out from records only; nothing is typed in except the
supervisor's rating and, for staff without the app, a "quality of work" mark.

- **Parts:** compliance 45%, performance 35%, supervisor rating 20% (`kpi.partWeights`).
- **Each KPI** is measured (a percentage, a count, hours, a day of the month, a share of target or a trend) and scored by
  bands: by default 100 at the top limit, 70 at the middle one, 30 otherwise (`kpi.rules`). Lower-is-better measures end
  in `_LOW`. A KPI with no activity is left out; the others in its part share its weight. A part with no score is left
  out of the total the same way.
- **Supervisor rating:** punctuality, conduct, teamwork and (attendants, Sales Manager) customer care, 1 to 5 each, average
  × 20. A written comment is required and the person can read it.
- **Rating and colour:** `kpi.ratingBands`, `kpi.colours`. Status is shown as score + word + colour.
- **Complete** once the supervisor has rated.

The KPI list per role is `KPI_DEFINITIONS` in `packages/shared/src/calc/kpi.ts`; how each is measured from the records,
with the records behind it, is in `apps/api/src/kpi/kpi-measures.service.ts`. Each result carries its evidence list,
which the scorecard page shows under "The records behind it".

## Who sees and rates

| Person | Rated by (falls back up the line if nobody holds the role) |
| --- | --- |
| Operations Manager | Admin |
| Sales Manager, farm manager, supply officer | Operations Manager |
| Store attendant | Sales Manager covering their store |
| Staff without the app at a store / farm / supply | That store's Sales Manager / that farm's manager / the supply officer |
| Anyone else without the app | Operations Manager |

A person sees their own card, a supervisor the cards they rate, the Admin and Operations Manager every card. Money in a
KPI (sales against target, margin) is removed for roles that may not see it. Every list view, card view, rating,
calculation, rule change, target, appeal and decision writes an audit row (`KPI_*`).

## Month cycle

- The job `kpi-scorecards` (03:15 WAT nightly) works out last month while it has open cards, then the month so far,
  starting at `kpi.firstMonth`. The Admin can also work out any past or current month on demand.
- After the month ends a card is **FINAL**; recalculating keeps the rating and any appeal result.
- Months inside `kpi.trial` are marked as trial months: shown, with no consequences.
- People are told when their final card is ready; supervisors when they have people to rate.

## Appeals

Once per card, by the person, within `kpi.appealDays` (14) of the card becoming final. The supervisor comments; the
Admin confirms or changes the score (`adjustedTotal`), with a reason. The Admin's decision is final.

## Rules and targets

Admin only, on Scorecards → Targets and rules, effective from the month chosen (not a past month). Targets
(`kpi_targets`): store sales, attendant sales, group sales, gross margin %, expected yield per crop (kg/ha). Past
scorecards keep the rules they were scored under (a copy is stored on each card).

## API

`/api/v1/kpi`: `GET scorecards?month&role`, `POST scorecards/calculate`, `GET scorecards/:id`, `PUT scorecards/:id/rating`,
`POST scorecards/:id/appeal`, `POST scorecards/:id/appeal/comment`, `POST scorecards/:id/appeal/decision`, `GET appeals`,
`GET rules?month`, `PUT rules`, `PUT targets`.
