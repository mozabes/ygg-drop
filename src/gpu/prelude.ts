import { uniformStructWGSL } from './uniforms.js';

// Everything a preset's warp/comp shader can see. Kept in one place so the
// editor's reference panel and the real bindings are the same text.

export const AUDIO_SAMPLES = 512; // waveform samples, then the same count of spectrum bins

export const PRELUDE = /* wgsl */ `
${uniformStructWGSL()}

@group(0) @binding(0)  var<uniform> u: Uniforms;
@group(0) @binding(1)  var s_clamp: sampler;
@group(0) @binding(2)  var s_repeat: sampler;
@group(0) @binding(3)  var t_main: texture_2d<f32>;
@group(0) @binding(4)  var t_blur1: texture_2d<f32>;
@group(0) @binding(5)  var t_blur2: texture_2d<f32>;
@group(0) @binding(6)  var t_blur3: texture_2d<f32>;
@group(0) @binding(7)  var t_noise_lq: texture_2d<f32>;
@group(0) @binding(8)  var t_noise_mq: texture_2d<f32>;
@group(0) @binding(9)  var t_noise_hq: texture_2d<f32>;
@group(0) @binding(10) var t_noisevol_lq: texture_3d<f32>;
@group(0) @binding(11) var t_noisevol_hq: texture_3d<f32>;
@group(0) @binding(12) var<storage, read> audio: array<f32, ${AUDIO_SAMPLES * 2}>;

const PI: f32 = 3.14159265;
const TAU: f32 = 6.28318531;

struct Pixel {
  uv: vec2f,       // where this pixel samples from (after motion); same as uv_orig in comp
  uv_orig: vec2f,  // this pixel's screen position, 0..1, y down
  x: f32,          // -1..1, left to right
  y: f32,          // -1..1, bottom to top
  rad: f32,        // 0 at centre, 1 at the corners (aspect-correct)
  ang: f32,        // angle around the centre, radians
};

struct Motion {
  zoom: f32, zoomexp: f32, rot: f32, warp: f32,
  cx: f32, cy: f32, dx: f32, dy: f32, sx: f32, sy: f32,
};

// ── sampling ────────────────────────────────────────────────────────────
fn tex_main(uv: vec2f) -> vec3f       { return textureSampleLevel(t_main, s_repeat, uv, 0.0).rgb; }
fn tex_main_clamp(uv: vec2f) -> vec3f { return textureSampleLevel(t_main, s_clamp, uv, 0.0).rgb; }
fn blur1(uv: vec2f) -> vec3f { return textureSampleLevel(t_blur1, s_clamp, uv, 0.0).rgb; }
fn blur2(uv: vec2f) -> vec3f { return textureSampleLevel(t_blur2, s_clamp, uv, 0.0).rgb; }
fn blur3(uv: vec2f) -> vec3f { return textureSampleLevel(t_blur3, s_clamp, uv, 0.0).rgb; }
fn noise_lq(uv: vec2f) -> vec4f { return textureSampleLevel(t_noise_lq, s_repeat, uv, 0.0); }
fn noise_mq(uv: vec2f) -> vec4f { return textureSampleLevel(t_noise_mq, s_repeat, uv, 0.0); }
fn noise_hq(uv: vec2f) -> vec4f { return textureSampleLevel(t_noise_hq, s_repeat, uv, 0.0); }
fn noisevol_lq(p: vec3f) -> vec4f { return textureSampleLevel(t_noisevol_lq, s_repeat, p, 0.0); }
fn noisevol_hq(p: vec3f) -> vec4f { return textureSampleLevel(t_noisevol_hq, s_repeat, p, 0.0); }

// ── audio ───────────────────────────────────────────────────────────────
fn audio_at(base: u32, x: f32) -> f32 {
  let f = clamp(x, 0.0, 1.0) * f32(${AUDIO_SAMPLES - 1});
  let i = u32(f);
  let j = min(i + 1u, ${AUDIO_SAMPLES - 1}u);
  return mix(audio[base + i], audio[base + j], fract(f));
}
/** Oscilloscope sample at x in 0..1. Roughly -1..1. */
fn wave(x: f32) -> f32 { return audio_at(0u, x); }
/** Log-frequency spectrum at x in 0..1 (20 Hz .. 16 kHz). Roughly 0..1. */
fn spectrum(x: f32) -> f32 { return audio_at(${AUDIO_SAMPLES}u, x); }

// ── helpers ─────────────────────────────────────────────────────────────
fn aspect_uv(uv: vec2f) -> vec2f { return (uv - 0.5) * vec2f(u.aspect.x, 1.0); }

fn make_pixel(uv: vec2f) -> Pixel {
  var p: Pixel;
  p.uv = uv;
  p.uv_orig = uv;
  p.x = uv.x * 2.0 - 1.0;
  p.y = 1.0 - uv.y * 2.0;
  let a = u.aspect.x;
  p.rad = length(vec2f(p.x * a, p.y)) / length(vec2f(a, 1.0));
  p.ang = atan2(p.y, p.x * a);
  return p;
}

fn base_motion() -> Motion {
  return Motion(u.zoom, u.zoomexp, u.rot, u.warp, u.cx, u.cy, u.dx, u.dy, u.sx, u.sy);
}

// The classic zoom / stretch / warp / rotate / translate, evaluated per pixel.
// The zoom-exponent curve and the warp (its four frequencies, phases and 0.0035 strength) follow
// MilkDrop 2 by Ryan Geiss (Nullsoft), released under the BSD license, so presets move the way
// MilkDrop users expect. See Credits in the README.
fn apply_motion(m: Motion, p: Pixel) -> vec2f {
  let a = vec2f(u.aspect.x, 1.0);
  let c = vec2f(m.cx, 1.0 - m.cy);
  let zoom2 = pow(max(m.zoom, 1e-4), pow(max(m.zoomexp, 1e-4), p.rad * 2.0 - 1.0));
  var q = (p.uv_orig - c) * a / zoom2;
  q = q / vec2f(m.sx, m.sy);
  if (m.warp != 0.0) {
    let t = u.time * u.warpanimspeed;
    let si = 1.0 / max(u.warpscale, 1e-4);
    let f0 = 11.68 + 4.0 * cos(u.time * 1.413 + 10.0);
    let f1 = 8.77  + 3.0 * cos(u.time * 1.113 + 7.0);
    let f2 = 10.54 + 3.0 * cos(u.time * 1.233 + 3.0);
    let f3 = 11.49 + 4.0 * cos(u.time * 0.933 + 5.0);
    let k = m.warp * 0.0035;
    q.x += k * sin(t * 0.333 + si * (p.x * f0 - p.y * f3));
    q.y += k * cos(t * 0.375 - si * (p.x * f2 + p.y * f1));
    q.x += k * cos(t * 0.753 - si * (p.x * f1 - p.y * f2));
    q.y += k * sin(t * 0.825 + si * (p.x * f0 + p.y * f3));
  }
  let cs = cos(m.rot);
  let sn = sin(m.rot);
  q = vec2f(q.x * cs - q.y * sn, q.x * sn + q.y * cs);
  return q / a + c - vec2f(m.dx, -m.dy);
}

struct VOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
};

@vertex
fn vs_fullscreen(@builtin(vertex_index) i: u32) -> VOut {
  let xy = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  var o: VOut;
  o.pos = vec4f(xy * 2.0 - 1.0, 0.0, 1.0);
  o.uv = vec2f(xy.x, 1.0 - xy.y);
  return o;
}
`;

export const WARP_ENTRY = /* wgsl */ `
@fragment
fn fs_entry(in: VOut) -> @location(0) vec4f {
  var p = make_pixel(in.uv);
  let m = motion(base_motion(), p);
  p.uv = apply_motion(m, p);
  let c = warp(p) * u.decay;
  return vec4f(clamp(c, vec3f(0.0), vec3f(64.0)), 1.0);
}
`;

export const COMP_ENTRY = /* wgsl */ `
@fragment
fn fs_entry(in: VOut) -> @location(0) vec4f {
  return vec4f(comp(make_pixel(in.uv)), 1.0);
}
`;

/** Injected when a preset doesn't define its own. */
export const STUBS = {
  motion: 'fn motion(m: Motion, p: Pixel) -> Motion { return m; }',
  warp: 'fn warp(p: Pixel) -> vec3f { return tex_main(p.uv); }',
  comp: 'fn comp(p: Pixel) -> vec3f { return tex_main_clamp(p.uv); }',
};
