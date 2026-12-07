# Oath Forge

Editor for a TrinityCore 3.3.5 server (Electron + TypeScript + electron-vite; dark and light themes, orange accent by default). See README.md for commands and the project layout.

## Database access rules

- **On startup the app only reads what it needs.** Each list (creatures, items…) is loaded with one read-only `SELECT` of just the columns the list shows. Startup never writes to the database and never runs anything else.
- **Writes happen only when the user presses a button**: Save, New/Create, Duplicate, Delete. Nothing is written automatically (no autosave, no writes on page change, close or load).
- **The one exception, asked for by the user:** opening the DBC page when the DBC database (settings: `mysql.dbcDatabase`, default `dbc`) doesn't exist creates it and imports the DBC folder. Everything else on that page (import, re-import, export, delete) runs from a button, and delete/re-import ask first.
- Everything else is a read made on demand: loading the record the user opened, and resolving ids to names for the fields on screen. Loot and Other lists are not loaded at startup; each tab’s list is read the first time the tab is opened.

## Conventions

- All SQL lives in the query catalog (`src/main/database/queries/trinitycore-335.ts`, run with `sql(name)`), never inline, so query set files can swap it for other servers. See README → "Adding a query".
- Tables are described column by column in `src/shared` (see `schema.ts`, `creature/tables.ts`, `item/tables.ts`). The UI, validation and SQL all work from those definitions.
- Shared helpers come first: `src/shared/text.ts` (errorText, plural…), `src/main/database/repository.ts` (entry/name checks), `components/record/` (sorts, addon tab, Delete dialogs), `components/callout.ts`, `components/folder-input.ts`. Use them instead of writing a new copy.
- Every table editor page is built on `src/renderer/src/components/record/` (list, tabbed editor, page with New/Duplicate/Delete/Save) — configure it, don't copy it. README.md → "Adding a table editor" has the steps.
- When saving inside a transaction, read the record back on the same connection, or the read returns the old row.
- DBC files are described in `src/main/dbc/meta/*.meta.json` (DBCTool's format; see the README there). After changing one, run Compare on the DBC page: every file must still come back identical.
- DBC export never writes into the DBC folder unless the user set the export folder to it (and then confirms each export).
- Value lists come from trinitycore.info, with gaps filled from the TrinityCore source in `D:\TrinityCore\Source`. If something can't be found in either, ask the user instead of guessing.
- The app is built and run as a packaged exe (`package.bat`); there is no dev server. Stylesheets are linked from `index.html` because the CSP blocks inline `<style>` tags.
- All settings live in `%APPDATA%\Oath Forge\settings.json` (`src/shared/settings.ts`).
- Colours come from the CSS variables in `styles/base.css`, never hard-coded in a component's CSS: the app has a light and a dark theme and a user-chosen accent colour (`--accent`, `--accent-hover`, `--accent-text`, `--accent-contrast`, `--accent-soft`), so check a UI change in both themes.
- The UI is dense but not cramped: 13px text, 28px controls, full-width layouts.
- Optional tools (Loot boxes, Chests) are plugins kept outside this repository, written with the plugin API. New optional editors go there, not into core.
