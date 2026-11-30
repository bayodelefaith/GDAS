# GDAS UI handoff — set up on your development machine

This folder carries everything from the design sessions in Claude to the repo you develop in with VS Code.

```
gdas-ui-handoff/
├── README-HANDOFF.md                     ← this file
├── CLAUDE-md-addition.md                 ← paste into your repo's CLAUDE.md
├── design-system/gdas-operations-platform/
│   ├── MASTER.md                         ← source of truth (Neubrutalism harvest)
│   ├── MASTER.generated.md               ← first skill output (Swiss), reference only
│   └── alternative-themes.css            ← the 5 colour variants, if you ever switch
├── apps/web/src/styles/gdas-neubrutalism.css   ← shadcn/Tailwind theme to import
├── docs/design/
│   ├── ui-handoff.md                     ← screen-by-screen spec for developers
│   ├── screens/index.html                ← open in a browser: static previews
│   └── canvas-source/*.dc.html           ← original canvas files (reference markup)
└── optional-offline-plugin/              ← copy of the UI UX Pro Max skills (MIT), only if
                                            the machine can't reach GitHub
```

## 1. Copy the files into the repo

1. Unzip this into any folder on the development machine.
2. From the unzipped folder, copy these into the **root of the GDAS repo** (merge folders, don't replace):
   - `design-system/`
   - `apps/web/src/styles/gdas-neubrutalism.css`
   - `docs/design/`
3. Open `CLAUDE-md-addition.md` and paste its contents at the end of the repo's `CLAUDE.md`.
4. Commit on a branch, e.g. `git checkout -b feat/ui-neubrutalism` then
   `git commit -m "docs(design): add Neubrutalism harvest design system and screens"`.

## 2. Install the plugin in Claude Code (VS Code)

You need the Claude Code extension for VS Code, signed in with your Claude account.
In the Claude Code panel (or its terminal), run:

```
/plugin marketplace add nextlevelbuilder/ui-ux-pro-max-skill
/plugin install ui-ux-pro-max@ui-ux-pro-max-skill
```

That installs the same plugin used here (v2.15.0 at the time of design), with all seven skills:
`ui-ux-pro-max`, `ui-styling`, `design-system`, `design`, `brand`, `banner-design`, `slides`.
Restart the Claude Code session, then check with `/plugin` that it is enabled.
The skills need **Python 3** on the machine (no extra packages).

**No GitHub access on that machine?** Copy `optional-offline-plugin/skills/ui-ux-pro-max` and
`optional-offline-plugin/skills/ui-styling` into the repo at `.claude/skills/` instead. Claude Code
loads skills from that folder automatically. Don't do both, or you'll have duplicate skills.

## 3. Wire the theme into the web app

1. In `apps/web`, make sure shadcn/ui is initialised (`npx shadcn@latest init`) — Phase 0 may already have done this.
2. Import the theme after Tailwind in your main stylesheet:
   ```css
   @import "./styles/gdas-neubrutalism.css";
   ```
3. Add the fonts to `apps/web/index.html`:
   ```html
   <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Lexend+Mega:wght@700;800&family=Public+Sans:wght@400;600;700;800&display=swap">
   ```
4. Add a `cta` button variant (yellow) to `components/ui/button.tsx` — see `docs/design/ui-handoff.md`.

## 4. Ask Claude Code to build from the design

Good first prompts in VS Code:

- `/ui-ux-pro-max:ui-ux-pro-max Build the dashboard page in apps/web following design-system/gdas-operations-platform/MASTER.md and docs/design/ui-handoff.md. Reference docs/design/canvas-source/NB-Dashboard.dc.html for layout.`
- `Implement the Button, Card, Badge and StepIndicator components in the Neubrutalism style from MASTER.md, with Storybook-style examples.`
- `Build the purchase-order approval page; remember Send stays disabled until approved and money fields come from the API already filtered by role.`

## 5. Viewing the live design

The interactive canvas (with the role switch on the dashboard) stays on claude.ai:
https://claude.ai/artifact/AD46S8MnYLYSJrVzQF44Dy — open it on any machine where you're signed in.
For offline viewing, open `docs/design/screens/index.html` in a browser.
