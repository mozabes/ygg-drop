import { uniformStructWGSL } from './uniforms.js';
import { AUDIO_SAMPLES } from './prelude.js';

export const WAVE_SEGMENTS = AUDIO_SAMPLES - 1;

// Built-in oscilloscope, drawn into the feedback buffer after the warp pass so
// it feeds the loop. Thick lines are expanded from segments in the vertex stage.
export const WAVE_WGSL = /* wgsl */ `
${uniformStructWGSL()}
@group(0) @binding(0) var<uniform> u: Uniforms;
@group(0) @binding(1) var<storage, read> audio: array<f32, ${AUDIO_SAMPLES * 2}>;

const TAU: f32 = 6.28318531;
const N: f32 = ${AUDIO_SAMPLES - 1}.0;

fn sample_at(base: u32, t: f32) -> f32 {
  return audio[base + u32(clamp(t, 0.0, 1.0) * N + 0.5)];
}
// Mirror the tail back onto the head so closed loops have no seam.
fn looped(base: u32, t: f32) -> f32 {
  return mix(sample_at(base, t), sample_at(base, 1.0 - t), smoothstep(0.75, 1.0, t));
}

fn point(i: u32) -> vec2f {
  let t = f32(i) / N;
  let mode = i32(u.wave_mode + 0.5);
  let c = vec2f(u.wave_x * 2.0 - 1.0, u.wave_y * 2.0 - 1.0);
  let inv_a = vec2f(1.0 / u.aspect.x, 1.0);
  switch mode {
    case 2: { // circle scope
      let r = 0.4 + looped(0u, t) * 0.2 * u.wave_scale;
      return c + vec2f(cos(t * TAU), sin(t * TAU)) * r * inv_a;
    }
    case 3: { // spectrum line
      return vec2f(t * 2.0 - 1.0, c.y + sample_at(${AUDIO_SAMPLES}u, t) * 0.6 * u.wave_scale);
    }
    case 4: { // spectrum circle
      let r = 0.25 + looped(${AUDIO_SAMPLES}u, t) * 0.35 * u.wave_scale;
      return c + vec2f(cos(t * TAU), sin(t * TAU)) * r * inv_a;
    }
    default: { // line scope
      return vec2f(t * 2.0 - 1.0, c.y + sample_at(0u, t) * 0.3 * u.wave_scale);
    }
  }
}

@vertex
fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) seg: u32) -> @builtin(position) vec4f {
  let p0 = point(seg);
  let p1 = point(seg + 1u);
  let px = vec2f(u.texsize.x, u.texsize.y) * 0.5;         // NDC -> pixels
  let d = (p1 - p0) * px;
  let dir = select(vec2f(1.0, 0.0), normalize(d), length(d) > 1e-5);
  let n = vec2f(-dir.y, dir.x);
  let h = max(u.wave_thick, 0.5) * 0.5;
  // two triangles: (0,1,2) (2,1,3) over corners {p0-n, p0+n, p1-n, p1+n}
  var corners = array<vec2f, 6>(vec2f(0.0, -1.0), vec2f(0.0, 1.0), vec2f(1.0, -1.0),
                                vec2f(1.0, -1.0), vec2f(0.0, 1.0), vec2f(1.0, 1.0));
  let corner = corners[vi];
  let base = mix(p0, p1, corner.x);
  let off = (n * corner.y + dir * (corner.x * 2.0 - 1.0)) * h / px;
  return vec4f(base + off, 0.0, 1.0);
}

@fragment
fn fs() -> @location(0) vec4f {
  return vec4f(u.wave_r, u.wave_g, u.wave_b, clamp(u.wave_a, 0.0, 1.0));
}
`;

// Separable gaussian. The horizontal pass also halves resolution.
export const BLUR_WGSL = /* wgsl */ `
@group(0) @binding(0) var s: sampler;
@group(0) @binding(1) var src: texture_2d<f32>;

struct VOut { @builtin(position) pos: vec4f, @location(0) uv: vec2f };

@vertex
fn vs(@builtin(vertex_index) i: u32) -> VOut {
  let xy = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return VOut(vec4f(xy * 2.0 - 1.0, 0.0, 1.0), vec2f(xy.x, 1.0 - xy.y));
}

fn blur(uv: vec2f, step: vec2f) -> vec4f {
  var w = array<f32, 5>(0.227027, 0.1945946, 0.1216216, 0.054054, 0.016216);
  var c = textureSampleLevel(src, s, uv, 0.0) * w[0];
  for (var i = 1; i < 5; i++) {
    let o = step * f32(i);
    c += (textureSampleLevel(src, s, uv + o, 0.0) + textureSampleLevel(src, s, uv - o, 0.0)) * w[i];
  }
  return c;
}

@fragment fn fs_h(in: VOut) -> @location(0) vec4f {
  return blur(in.uv, vec2f(2.0 / f32(textureDimensions(src).x), 0.0));
}
@fragment fn fs_v(in: VOut) -> @location(0) vec4f {
  return blur(in.uv, vec2f(0.0, 1.0 / f32(textureDimensions(src).y)));
}
`;
