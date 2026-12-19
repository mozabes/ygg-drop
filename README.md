# ygg-drop

A MilkDrop-style music visualizer on WebGPU, with a live code editor beside it. Every preset
is a small text file: a few lines of JS that turn audio into motion each frame, plus WGSL
shaders for the feedback warp and the final composite. Edit a preset and the visual updates
as you type.

Lives at `~/Yggdrasil/Projects/ygg-drop`, public repo [mozabes/ygg-drop](https://github.com/mozabes/ygg-drop). Chrome/Edge only
(WebGPU).

## Running

Needs the sibling repos beside it in `~/Yggdrasil/Projects/`: `ygg-engine` (build it with
`npm run build`) and `ygg-ui` (linked as a directory, so `yarn build` it first and after any
change).

```bash
npm install
npm run dev        # http://localhost:5185, player at /player/
npm run typecheck
npm run build      # static dist/
```

## Using it

**Audio:** drop an audio or video file onto the page, use the microphone, or capture a
browser tab (pick the tab and tick "share audio"; this is how to visualize Spotify or YouTube).

**Keys** (outside the editor):

| Key | Action |
|---|---|
| Space | Play / pause |
| → or N, ← or P | Next / previous preset |
| E | Show or hide the editor |
| F | Fullscreen |
| C | Clear the feedback buffer |
| H | Show or hide the preset and audio toolbars over the canvas |
| Ctrl+S | Save the preset (in the editor) |

The browser pane lists packs and their presets, plus the shared shader library. Unsaved edits
are kept as drafts (marked ●) until saved. **export** downloads a pack as JSON, with the
library files it includes; **import** (or dropping a file on the page) takes a pack `.json`
or a single `.drop` preset.

In `npm run dev`, saving writes straight to `packs/` and `lib/` in this repo, so presets are
versioned with the code. In a static build there's no file API: saves go to localStorage,
and export/import is how to move them.

## Writing a preset

`packs/<pack>/<name>.drop`, in sections:

```
@init      JS, once when the preset loads: starting values
@frame     JS, every frame: audio/time in, motion knobs and q1..q32 out
@warp      WGSL: motion(m, p) moves the previous frame; warp(p) recolours it
@comp      WGSL: comp(p) draws the screen from the feedback and its blurs
```

Each frame the previous image is warped, the waveform is drawn into it, it's blurred at
three scales, and `comp` draws the result to the screen (display only; it isn't fed back).
`bass`, `mid`, `treb` and `vol` are relative to the track's own average (1.0 = normal), with
smoothed `_att` versions. `#include "color"` pulls in `lib/color.wgsl`. The in-app reference
panel lists every variable and helper.

A small example, `packs/core/ripple.drop`: rings that travel outward, pushed by the bass.

```
@init
decay = 0.975;
wave_mode = 4;

@frame
q1 = bass_att;
q2 = time;

@warp
fn motion(m: Motion, p: Pixel) -> Motion {
  var o = m;
  o.zoom = 1.0 + 0.02 * sin(p.rad * 28.0 - u.q2 * 4.0) * u.q1;
  return o;
}

@comp
#include "color"
fn comp(p: Pixel) -> vec3f {
  return tonemap(tex_main_clamp(p.uv) + blur2(p.uv) * 0.5);
}
```

A compile error never blanks the screen: the last working version keeps running and the
error shows in the editor.

## Not done yet

- Importing real MilkDrop `.milk` presets (needs an EEL interpreter and HLSL → WGSL).
- Custom shapes, multiple custom waves, user textures, crossfades between presets.
- Code-splitting the ~600 kB bundle (CodeMirror) before hosting it.

`CLAUDE.md` covers the render pipeline, the content format and the conventions for changing them.

## Credits

- **MilkDrop 2** by Ryan Geiss (Nullsoft), released as open source under the BSD license. ygg-drop's
  preset model follows it: the per-frame variables, the warp / blur / composite feedback loop and
  the names shaders use. The built-in motion (`apply_motion` in `src/gpu/prelude.ts`) uses
  MilkDrop's zoom-exponent curve and warp formula so presets move the way MilkDrop users expect.
  The code is a fresh WGSL and JavaScript implementation.
- **Inigo Quilez**: the cosine palette in `lib/color.wgsl`.

## License

MIT. See [LICENSE](LICENSE).
