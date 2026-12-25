# Architecture

This document gives a high-level map of how Kumiko is built: the technology
choices, the state-management strategy, and where code lives. For the "why"
behind specific design decisions, follow the links to the deeper notes at the
end.

## Technology choices

Kumiko is a **pure frontend application** — there is no long-running backend.
The only server-side code is a thin set of Cloudflare Pages Functions that
proxy GitHub (OAuth and archive downloads), so the editor itself runs entirely
in the browser.

| Concern              | Choice                                                                 |
| -------------------- | ---------------------------------------------------------------------- |
| UI framework         | **React 19** + **TypeScript**                                          |
| Build tooling        | **Vite** (with `vite-plugin-svgr` for icon components)                 |
| Component library    | **Chakra UI** + Emotion, **Framer Motion** for animation               |
| Global state         | **Zustand** (with **zundo** for temporal undo/redo)                    |
| Server state / cache | **TanStack Query** (GitHub API reads)                                  |
| Geometry / curves    | **paper.js**, **bezier-js**, and ported algorithms in `fontra-ported/` |
| Font I/O             | **opentype.js**, **fonteditor-core**, **harfbuzzjs** (shaping)         |
| Font compilation     | **Pyodide** running fontTools for export                               |
| Persistence          | Browser **IndexedDB** (drafts)                                         |
| i18n                 | **i18next** / react-i18next                                            |
| Long lists           | **react-virtuoso** virtualization                                      |

Server-side code lives in `functions/api/github/` and runs as Cloudflare Pages
Functions: GitHub OAuth, viewer/repo metadata, the archive proxy, and
fork/commit/merge endpoints.

## State-management strategy

Global, editable state lives in a single Zustand store under `src/store/`. The
key ideas:

- **The data model lives below the store.** `src/domain/` owns the font / glyph /
  path types (`FontData`, `GlyphData`, `PathNode`, ...) and the pure functions
  over them: `glyphLayer.ts` (active / archive layer reads), `glyphGeometry.ts`
  (node and segment helpers), `glyphLayerOps.ts`, `glyphCopy.ts`,
  `reconnectNodes.ts`, `componentTransform.ts`, `glyphGeometryState.ts`, and
  `deterministicStringify.ts`. It imports nothing from the app layers and only
  takes types from `src/lib/`, so `lib`, `font`, and workers can use the model
  without touching the store.
- **One store, composed actions.** `src/store/index.ts` creates the store,
  composes the mutation actions, and wires the temporal (undo/redo) entry point
  via zundo. UI and session state types (`GlobalState`, selection, viewport,
  persistence) live in `src/store/types.ts` and build on the domain types.
- **Store logic is split by concern**, not dumped into one file:
  - `glyphSearch.ts` — glyph overview/search filtering and IDS dictionary
    support.
  - `editorLine.ts` — editor glyph line, cursor, and active glyph index sync.
  - `dirtyState.ts` — dirty / local-dirty flag updates.
- **Undo never works out of sight.** The steps of all glyphs are in one line,
  oldest first, and each remembers where it was made (`history.ts`). Undo and
  redo go through `features/common/stepHistory.ts`: a step on another glyph
  first opens that glyph, or is named where there is nothing to open (several
  glyphs, added or deleted ones, the whole font, and in the overview
  everything made in the editor). Only a new press a moment later takes
  it, never a held key or the next of several quick taps. What was done in the
  same place is taken at once, naming the glyphs that are not on the canvas.
  The note keeps the way back to the line and master where undo began. Never
  call `temporal.undo()` from the UI.
- **Server state stays out of the store.** GitHub reads go through TanStack
  Query so caching and revalidation aren't reinvented in Zustand.
- **Feature-local state is preferred when possible.** If a feature only needs to
  shape data for its own UI, it uses a feature-local hook rather than adding to
  the global store.

The low-level canvas (controller, scene view, rendering layers) lives in
`src/sceneView/` and is deliberately decoupled from React — it does not own
React UI. Editor interaction tools (pointer, pen, brush, etc.) live separately
under `src/features/editor/tools/`.

## Project structure

### Frontend `src/`

- `src/features/home/`: home screen, project import entry points, recent project list, and local UFO / GitHub import flows.
- `src/features/editor/`: overall editor layout composition and feature entry points. The canvas fills the window and the panels float over it.
- `src/features/editor/canvas/`: main glyph editing canvas, canvas lifecycle, tool shortcuts, clipboard, and text input integration.
- `src/features/editor/windows/`: the floating windows and bars around the canvas, and the sheets that replace them on a phone. `partsRules.ts` decides when the parts window opens by itself, `freeArea.ts` what the windows leave free for the character. Opening a window never moves the canvas. The rules are in [editor-layout.md](editor-layout.md).
- `src/features/editor/leftPanel/`: component search, preview, and insertion UI in the parts window.
- `src/features/editor/tools/`: editor interaction tools such as pointer, pen, brush, hand, text, and scene controller tools.
- `src/features/editor/comments/`: review comments on a glyph: pins and their box over the canvas, and the list in the glyph tab. How they are stored and merged is in `src/lib/glyph/glyphComments.ts` and `glyphCommentMerge.ts`.
- `src/features/editor/strokes/`: drawing and changing strokes by their centre line. The geometry is in `src/lib/strokes/`.
- `src/features/editor/proof/`: the glyph being drawn shown in text, above the comparison switches.
- `src/features/fontOverview/`: full font overview, grouping, search, new glyph creation, and overview grid.
- `src/features/featureWorkspace/`: the OpenType feature workspace screen (feature index, rule detail, glyph classes, kern pairs).
- `src/features/common/`: feature-level UI and hooks shared across major features. A module belongs here only when two or more screens use it.
- `src/features/common/openTypeFeatures/`: the OpenType feature authoring UI (document workspace, rule editor, shaping preview) shared by the font settings modal and the feature workspace screen.
- `src/features/common/navigation/` and `viewTransition/`: cross-screen intents and hand-off state (open a glyph in the editor, pending editor viewport, view-transition landing glyph, new-project intent). Screens talk to each other only through these modules and the store, never by importing one another.
- `src/features/common/glyphInspector/`: glyph inspector shared by the editor and overview, including glyph summary, node inspector, metrics, save, and GitHub commit flow.
- `src/sceneView/`: low-level canvas controller, scene view, and rendering layers. It should not directly own React UI.
- `src/domain/`: the font / glyph / path data model and pure functions over it. Bottom layer: no imports from `store`, `features`, `sceneView`, or `workers`, and only type imports from `lib`.
- `src/store/`: Zustand global state, UI / session state types, and mutation actions (see the breakdown above).
- `src/lib/`: data processing and integration logic shared by multiple features, such as UFO/Glyphs formats, GitHub API, IndexedDB persistence, and export worker clients.
- `src/workers/`: Web Worker entry points for heavier background work such as search and large exports.
- `src/hooks/`: React hooks shared across features.
- `src/assets/icons/`: shared project icon assets.
- `src/font/`: glyph path data structures and font-specific helpers.
  - `src/font/fontra-ported/`: pure algorithm modules ported file-by-file from Fontra, such as curve fitting and variable font interpolation. See that folder's README and [fontra-parity.md](fontra-parity.md).
- `src/assets/`: frontend static assets.

### Backend and public assets

- `functions/api/github/`: Cloudflare Pages Functions for GitHub OAuth, viewer, repository metadata, archive proxy, fork/commit/merge, and related APIs.
- `public/`: public static files served without bundler processing, such as the manifest, favicon, and Hanseeker data.

### Placement guidelines

- Add new pages or user flows under the relevant `src/features/<feature>/` folder first.
- Put logic in `src/lib/` only when it is shared across multiple features and owns data processing, external integration, or domain rules.
- Keep feature-internal helpers inside the feature folder. For example, canvas clipboard formats belong in `src/features/editor/canvas/`.
- Put canvas rendering in `src/sceneView/`; put editor interaction tools in `src/features/editor/tools/`; React components should not be placed directly in `src/sceneView/`.
- Keep global state in `src/store/`. If a feature only needs to shape data for UI, prefer a feature-local hook.
- Import through the `@/` alias. Inside `src/`, parent-relative paths (`../`) and the old `src/` prefix are rejected by ESLint.
- Pair every worker entry `src/workers/<name>Worker.ts` with a `<name>WorkerClient.ts` next to the domain code that owns it; callers import the client, never the worker.

### Enforced boundaries

The placement rules above are checked by tooling:

- `eslint.config.js` fails the build on every layering rule: shared layers (`domain`, `lib`, `font`, `store`, `hooks`, `design`, `components`, `workers`) never import from `src/features/`; `lib` and `font` never import the store; `src/domain/` never imports `store`, `sceneView`, or `workers` and takes only types from `lib`; `src/sceneView/` never imports React, the store, or features; a feature imports only from itself and `features/common`; and `features/common` never imports a specific feature. When a shared module needs something from a feature, move that piece into `features/common` or the store instead of adding an exception.
- `pnpm lint:circular` runs madge over the `src/main.tsx` graph and fails when the number of circular dependencies rises above the baseline in `scripts/check-circular-deps.mjs`. Lower the baseline when you break a cycle.

## Deeper notes

This document is the overview. The following notes in [docs/](README.md) cover
specific decisions and the "why" that code and git history don't show:

- [Product direction & roadmap](product-direction.md) — Kumiko as a collaborative glyph-completion platform, and the agreed sync / kerning / IDS routes.
- [Editor layout](editor-layout.md) — what goes into which window, why opening one never moves the canvas, and where a new feature belongs.
- [CJK component strategy & data pipeline](cjk-component-strategy.md) — why outlines are copied rather than referenced as components; the BabelStone / GlyphWiki pipeline and coordinate conventions.
- [Strokes with an adjustable weight](live-strokes.md) — centre lines bound to ordinary contours, how they are stored and when they stop counting.
- [Brush with pen pressure](pressure-brush.md) — telling real pressure from none, pen versus fingers, simulated pressure, and how the outline gets few points.
- [Proof while drawing](live-proof.md) — how its neighbours are chosen and why they stay out of the store.
- [Quality-check architecture](quality-check-architecture.md) — qualityCheck layering, ResolvedGlyph decoupling, the worker boundary, and editor-page insights.
- [Glyphs files as they are](glyphs-files.md) — how a Glyphs file is written back unchanged where nothing was edited, and how what cannot be drawn is recognised.
- [Glyph naming & name mapping](glyph-naming.md) — Glyphs nice name vs production name, the GlyphData.xml pipeline, and why AGL isn't enough.
- [Fontra parity & tracking strategy](fontra-parity.md) — UFO interop, the ported algorithm layer, baseline SHA, and re-sync process.
- [Variable font support](variable-fonts.md) — interpolation data flow, current status, phased plan, and corresponding Fontra files.
- [Kerning roadmap](kerning.md) — UFO kerning/group model, open-source UI references, and the proposed Kumiko implementation order.
- [Multi-master](multi-master.md) — multi-master design notes.
- [Kumiko project persistence](kumiko-project-persistence.md) — format-independent project/glyph IndexedDB records and the no-duplicated-vectors storage rule.
