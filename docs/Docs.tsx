import { Code, Heading, Kbd, TableOfContents, Text } from '@mozabes/ygg-ui';
import type { ReactNode } from 'react';
import { Hero } from './Hero';

// The reference here mirrors src/gpu/prelude.ts and src/ui/reference.ts: change all three together.

const SECTIONS = [
  { id: 'frame', label: 'How a frame is drawn' },
  { id: 'preset', label: 'A preset' },
  { id: 'frame-code', label: 'Frame code' },
  { id: 'shaders', label: 'Shaders' },
  { id: 'library', label: 'Shader library' },
  { id: 'embed', label: 'Embedding' },
  { id: 'keys', label: 'Keys' },
  { id: 'packs', label: 'Bundled packs' },
];

const packs = Object.keys(import.meta.glob('../packs/**/*.drop')).reduce<Record<string, string[]>>((acc, path) => {
  const m = /\/packs\/([^/]+)\/([^/]+)\.drop$/.exec(path);
  if (m) (acc[m[1]] ??= []).push(m[2]);
  return acc;
}, {});

const RIPPLE = `// Ripple: per-pixel motion. Zoom oscillates with distance from the centre,
// so rings travel outward; bass sets their strength.

@init
decay = 0.975;
wave_mode = 4;
wave_thick = 2;
wave_additive = 1;

@frame
q1 = bass_att;
q2 = time;
wave_g = 0.4 + 0.3*sin(time);

@warp
fn motion(m: Motion, p: Pixel) -> Motion {
  var o = m;
  o.zoom = 1.0 + 0.02 * sin(p.rad * 28.0 - u.q2 * 4.0) * u.q1;
  o.rot = 0.01 * cos(p.rad * 12.0 - u.q2);
  return o;
}

fn warp(p: Pixel) -> vec3f {
  return tex_main(p.uv) * vec3f(0.99, 0.995, 1.0);
}

@comp
#include "color"

fn comp(p: Pixel) -> vec3f {
  return tonemap(tex_main_clamp(p.uv) + blur2(p.uv) * 0.5);
}`;

const STRUCTS = `struct Pixel {
  uv: vec2f,       // where this pixel samples from, after motion
  uv_orig: vec2f,  // its screen position, 0..1, y down
  x: f32,          // -1..1, left to right
  y: f32,          // -1..1, bottom to top
  rad: f32,        // 0 at the centre, 1 at the corners
  ang: f32,        // angle around the centre, radians
};

struct Motion {
  zoom: f32, zoomexp: f32, rot: f32, warp: f32,
  cx: f32, cy: f32, dx: f32, dy: f32, sx: f32, sy: f32,
};`;

const EMBED = `import { mountDrop } from 'ygg-drop/embed';

const drop = await mountDrop(canvas, {
  audioContext,          // the context your audio lives in
  source: playerNode,    // tapped, never re-routed to the speakers
  preset: 'flow/aurora', // optional; random by default
  cycle: 30,             // seconds per preset; 0 stays put
});

drop.onPreset = (name) => console.log('now playing', name);
await drop.next();
drop.resize(width, height);
drop.destroy();`;

function Section({ id, title, lede, children }: { id: string; title: string; lede?: ReactNode; children: ReactNode }) {
  return (
    <section id={id} className="doc-section">
      <Heading level={2} className="doc-h2">
        {title}
      </Heading>
      {lede && (
        <Text size="large" className="doc-lede">
          {lede}
        </Text>
      )}
      {children}
    </section>
  );
}

/** name → what it is, as a two-column definition list. */
function Defs({ rows }: { rows: [ReactNode, ReactNode][] }) {
  return (
    <dl className="doc-defs">
      {rows.map(([k, v], i) => (
        <div key={i}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

const c = (s: string) => <Code>{s}</Code>;

function Pipeline() {
  const stages: [string, string, string][] = [
    ['Frame code', 'JS', 'audio and time in, motion and q values out'],
    ['Warp', 'WGSL', 'last frame, moved and recoloured'],
    ['Wave', 'built in', 'the scope, drawn into the buffer'],
    ['Blur', 'built in', '½, ¼ and ⅛ resolution copies'],
    ['Comp', 'WGSL', 'what reaches the screen'],
  ];
  return (
    <figure className="pipeline">
      <ol>
        {stages.map(([name, kind, what]) => (
          <li key={name}>
            <span className="pipeline-kind">{kind}</span>
            <strong>{name}</strong>
            <span className="pipeline-what">{what}</span>
          </li>
        ))}
      </ol>
      <div className="pipeline-loop" aria-hidden="true" />
      <figcaption>
        Warp and wave write the feedback buffer, which becomes the next frame’s input. Comp is display only: nothing it
        does feeds back.
      </figcaption>
    </figure>
  );
}

export function Docs() {
  return (
    <>
      <Hero />
      <div className="doc-layout">
        <aside className="doc-aside">
          <TableOfContents items={SECTIONS} />
        </aside>
        <main className="doc-main">
          <Section
            id="frame"
            title="How a frame is drawn"
            lede="Every frame starts from the last one. Small moves, repeated sixty times a second, become the trails, tunnels and smoke."
          >
            <Pipeline />
          </Section>

          <Section
            id="preset"
            title="A preset"
            lede={
              <>
                One {c('.drop')} file in four sections. Each section starts with a line that is exactly {c('@init')},{' '}
                {c('@frame')}, {c('@warp')} or {c('@comp')}. Leave one out and a default takes its place.
              </>
            }
          >
            <Code block language="ts" copyable>
              {RIPPLE}
            </Code>
            <Defs
              rows={[
                [c('@init'), 'JavaScript, once when the preset loads: starting values for the motion and wave knobs.'],
                [c('@frame'), 'JavaScript, every frame: read audio and time, set knobs and q1 to q32.'],
                [c('@warp'), <>WGSL for the feedback pass: optional {c('fn motion(m, p)')} and {c('fn warp(p)')}.</>],
                [c('@comp'), <>WGSL for the display pass: {c('fn comp(p)')}.</>],
              ]}
            />
          </Section>

          <Section
            id="frame-code"
            title="Frame code"
            lede={
              <>
                Bare assignments, MilkDrop style. A name you haven’t set reads as 0 and keeps its value between frames, so{' '}
                {c('t = t + 0.01*bass')} accumulates. Motion knobs and q values reset to their {c('@init')} values every
                frame.
              </>
            }
          >
            <Defs
              rows={[
                ['Time', <>{c('time')} {c('fps')} {c('frame')} {c('progress')} (0 to 1 through the preset’s slot)</>],
                [
                  'Audio',
                  <>
                    {c('bass')} {c('mid')} {c('treb')} {c('vol')}, and smoothed {c('bass_att')} {c('mid_att')}{' '}
                    {c('treb_att')} {c('vol_att')}. Relative to the track: 1 is average for this song.
                  </>,
                ],
                [
                  'Motion',
                  <>
                    {c('zoom')} {c('zoomexp')} {c('rot')} {c('warp')} {c('warpanimspeed')} {c('warpscale')}, centre{' '}
                    {c('cx')} {c('cy')}, translate {c('dx')} {c('dy')}, stretch {c('sx')} {c('sy')}, and {c('decay')}{' '}
                    (multiplies the warp output; 1 never fades)
                  </>,
                ],
                [
                  'Wave',
                  <>
                    {c('wave_mode')} (0 off, 1 line, 2 circle, 3 spectrum line, 4 spectrum circle), {c('wave_r')}{' '}
                    {c('wave_g')} {c('wave_b')} {c('wave_a')} {c('wave_scale')} {c('wave_x')} {c('wave_y')}{' '}
                    {c('wave_thick')} {c('wave_additive')}
                  </>,
                ],
                ['To the GPU', <>{c('q1')} to {c('q32')}, read in shaders as {c('u.q1')} to {c('u.q32')}</>],
                [
                  'Helpers',
                  <>
                    {c('sin cos tan atan2 sqrt pow abs min max floor fract clamp mix smoothstep')}, plus {c('sqr')}{' '}
                    {c('rand(n)')} {c('above(a, b)')} {c('below(a, b)')} {c('sigmoid')} {c('PI')} {c('TAU')}
                  </>,
                ],
              ]}
            />
          </Section>

          <Section
            id="shaders"
            title="Shaders"
            lede={
              <>
                WGSL, compiled as you type. A shader that fails to compile never blanks the screen: the last good one keeps
                running and the error lands on its line. Every uniform is on {c('u')}: {c('u.time')}, {c('u.bass_att')},{' '}
                {c('u.q1')}, {c('u.zoom')} and the rest.
              </>
            }
          >
            <Defs
              rows={[
                [c('fn warp(p: Pixel) -> vec3f'), <>The feedback colour. Default {c('tex_main(p.uv)')}.</>],
                [c('fn motion(m: Motion, p: Pixel) -> Motion'), 'Per-pixel changes to the motion knobs, before warp samples.'],
                [c('fn comp(p: Pixel) -> vec3f'), <>The final colour on screen. Default {c('tex_main_clamp(p.uv)')}.</>],
              ]}
            />
            <Code block language="ts">
              {STRUCTS}
            </Code>
            <Defs
              rows={[
                [<>{c('tex_main(uv)')} {c('tex_main_clamp(uv)')}</>, 'The feedback buffer: last frame in warp, this frame in comp. Repeating or clamped.'],
                [<>{c('blur1')} {c('blur2')} {c('blur3')}</>, 'Gaussian copies at ½, ¼ and ⅛ resolution, for glow and bloom.'],
                [<>{c('noise_lq/mq/hq(uv)')} {c('noisevol_lq/hq(p)')}</>, 'Tiling 2D and 3D noise textures.'],
                [<>{c('wave(x)')} {c('spectrum(x)')}</>, 'The oscilloscope and the log-frequency spectrum, x from 0 to 1.'],
                [<>{c('u.texsize')} {c('u.aspect')} {c('u.rand_preset')} {c('u.rand_frame')} {c('u.roam_cos')}</>, 'Buffer size, aspect ratio, randomness per preset and per frame, slowly drifting values.'],
              ]}
            />
          </Section>

          <Section
            id="library"
            title="Shader library"
            lede={
              <>
                Shared WGSL in {c('lib/')}, pulled in with {c('#include "name"')}. Includes are hoisted, so error line
                numbers still match your file.
              </>
            }
          >
            <Defs
              rows={[
                [c('"color"'), <>{c('hsv2rgb')} {c('rgb2hsv')} {c('hue_shift')} {c('palette')} (cosine palettes) {c('luma')} {c('tonemap')}</>],
                [c('"noise"'), <>{c('snoise')} {c('fbm')}, and {c('curl')} for divergence-free flow fields</>],
                [c('"space"'), <>{c('rot2')} {c('kaleido')} {c('from_aspect')} {c('mirror_uv')}</>],
                [c('"hash"'), <>{c('hash21')} {c('hash22')}: repeatable random numbers from a point</>],
                [c('"audio"'), <>{c('spectrum_soft')} {c('wave_soft')}: the same readings, averaged over a width</>],
              ]}
            />
          </Section>

          <Section
            id="embed"
            title="Embedding"
            lede="The visualizer without the editor, for other apps: give it a canvas and an audio node you already have. It taps the node and never plays it, so your app stays in charge of the sound."
          >
            <Code block language="ts" copyable>
              {EMBED}
            </Code>
          </Section>

          <Section id="keys" title="Keys" lede="Outside the editor.">
            <Defs
              rows={[
                [<Kbd>E</Kbd>, 'Show or hide the editor'],
                [<><Kbd>→</Kbd> or <Kbd>N</Kbd>, <Kbd>←</Kbd> or <Kbd>P</Kbd></>, 'Next or previous preset'],
                [<Kbd>F</Kbd>, 'Fullscreen'],
                [<Kbd>C</Kbd>, 'Clear the feedback buffer'],
                [<Kbd>Space</Kbd>, 'Play or pause'],
                [<Kbd>H</Kbd>, 'Show or hide the toolbars over the canvas'],
                [<><Kbd>Ctrl</Kbd> <Kbd>S</Kbd></>, 'Save the preset, in the editor'],
              ]}
            />
          </Section>

          <Section id="packs" title="Bundled packs" lede="Open any of these in the editor and change it.">
            <Defs
              rows={Object.entries(packs)
                .sort(([a], [b]) => a.localeCompare(b))
                .map(([pack, names]) => [<strong key={pack}>{pack}</strong>, names.sort().join(', ')])}
            />
          </Section>
        </main>
      </div>
    </>
  );
}
