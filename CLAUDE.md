# ygg-drop — Claude Code Context

MilkDrop-style music visualizer on WebGPU, with a live code editor taking half the screen.
Presets are WGSL + small JS equation blocks, organised into packs; a shared WGSL library is
pulled in with `#include`. Chrome/Edge only (WebGPU).

```bash
npm run dev        # http://localhost:5185 (player at /player/) — editor saves straight to packs/ and lib/
npm run typecheck
npm run build      # static dist/; edits there go to localStorage, move them with pack export/import
```

Depends on `file:../ygg-engine` (only `initWebGPU` and `createLoop`) and `file:../ygg-ui` (linked
directory, so run `yarn build` in ygg-ui after changing it; `resolve.dedupe` keeps one React).

## Embedding

`src/embed.ts` (`exports["./embed"]`) is the visualizer without the editor: `mountDrop(canvas,
{ audioContext, source })` renders the bundled packs and taps an AudioNode the host owns
(`AudioEngine.useNode`, which never routes it to the speakers). YggMe imports it from source for its
music player, so keep it free of React and ygg-ui, and keep its API stable.

## UI

All chrome is ygg-ui: Splitter (editor pane, browser pane; `collapsed` keeps the canvas
mounted), Tabs (`size="small" stretch actions`), TreeView (packs → presets, shader lib),
Toolbar, Dialog/AlertDialog, ToastProvider, useHotkeys.
- `src/ui/theme.css` is the **only** place colours/fonts are chosen: it overrides `--ygg-*`.
- `src/ui/app.css` is layout only and reads tokens.
- `src/ui/editorTheme.ts` themes CodeMirror from the same tokens (syntax = tint foregrounds).
- Missing library pieces get added to ygg-ui, not hand-rolled here.

## Pipeline (per frame)

```
frame JS (audio/time -> zoom, rot, decay, wave_*, q1..q32)   src/frameVm.ts
   │
warp pass   prev feedback ─(apply_motion + user motion() + warp())─> next feedback   rgba16float
wave pass   built-in scope drawn into next feedback (feeds the loop)
blur chain  next -> blur1 (1/2) -> blur2 (1/4) -> blur3 (1/8)
comp pass   next + blurs ─(user comp())─> canvas   (display only, never fed back)
```

`src/gpu/renderer.ts` owns all of that. `src/gpu/prelude.ts` is everything a preset shader
can see (bindings, `Pixel`, `Motion`, helpers); `src/ui/reference.ts` is the user-facing
cheat sheet for the same, and `docs/Docs.tsx` the docs page — **update all three together**.

## Docs

Three Vite pages (inputs in `vite.config.ts`): `/` is the landing page and docs (`index.html`, code in
`docs/`), `/player/` is the app (`player/index.html`, code in `src/`), and `/docs/` redirects to `/`
for old links. The landing page is React + ygg-ui, coloured by
`src/ui/theme.css`, with Unbounded as the display face (`docs/docs.css`). The hero runs the real
visualizer through `src/embed.ts`, fed by a silent synthetic beat (tapped, never played). The
packs list is read from `packs/` at build time.

## Content

- `packs/<pack>/<name>.drop`: one preset. Sections are lines that are exactly `@init`,
  `@frame`, `@warp`, `@comp` (parser in `src/preset.ts`). Missing `fn motion`/`warp`/`comp`
  get stubs (`STUBS` in prelude.ts).
- `lib/<name>.wgsl`: shared snippets. `#include "name"` is hoisted (WGSL module scope is
  order-independent) and the include line blanked, so error line numbers stay right.
- Dev: `vite.config.ts` has a loopback-only `/api/fs` (GET all, PUT, DELETE) restricted to
  those two path shapes. The watcher ignores `packs/` and `lib/` so saving doesn't reload.
- Unsaved edits are drafts in localStorage (`ygg-drop:drafts`) until Ctrl+S.

## Conventions

- One field list (`src/gpu/uniforms.ts`) generates both the WGSL `Uniforms` struct and the JS
  packing. Add a uniform there, nowhere else.
- Frame code runs in `with (Proxy)`: every identifier resolves to preset state (default 0),
  then builtins. Motion knobs and q vars reset to their post-`@init` values every frame;
  other vars persist. Same semantics as MilkDrop.
- Compile errors never stop the visual: the last good pipeline / frame function keeps running.
  A freshly loaded preset that fails falls back to the stub stage.
- Audio levels are relative to a long-run average (1.0 = normal for this track), not absolute.
- Per-frame values (meters, fps, seek bar) go to the DOM via refs, not React state.

## Not done yet

- Importing real `.milk` presets (needs an EEL interpreter + HLSL→WGSL translation).
- Custom shapes / multiple custom waves, user textures, preset crossfade transitions.
- Main bundle is ~600 kB (CodeMirror); fine locally, split it if it gets hosted.
