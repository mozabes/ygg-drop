// Colour helpers. #include "color"

fn hsv2rgb(c: vec3f) -> vec3f {
  let k = vec3f(1.0, 2.0 / 3.0, 1.0 / 3.0);
  let p = abs(fract(c.xxx + k) * 6.0 - 3.0);
  return c.z * mix(vec3f(1.0), clamp(p - 1.0, vec3f(0.0), vec3f(1.0)), c.y);
}

fn rgb2hsv(c: vec3f) -> vec3f {
  let k = vec4f(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
  let p = mix(vec4f(c.bg, k.wz), vec4f(c.gb, k.xy), step(c.b, c.g));
  let q = mix(vec4f(p.xyw, c.r), vec4f(c.r, p.yzx), step(p.x, c.r));
  let d = q.x - min(q.w, q.y);
  let e = 1.0e-10;
  return vec3f(abs(q.z + (q.w - q.y) / (6.0 * d + e)), d / (q.x + e), q.x);
}

/** Rotate hue by `turns` (1.0 = full circle). */
fn hue_shift(c: vec3f, turns: f32) -> vec3f {
  var h = rgb2hsv(c);
  h.x = fract(h.x + turns);
  return hsv2rgb(h);
}

/** Inigo Quilez cosine palette. */
fn palette(t: f32, a: vec3f, b: vec3f, c: vec3f, d: vec3f) -> vec3f {
  return a + b * cos(TAU * (c * t + d));
}

fn luma(c: vec3f) -> f32 { return dot(c, vec3f(0.299, 0.587, 0.114)); }

/** Filmic-ish tonemap so bright feedback rolls off instead of clipping. */
fn tonemap(c: vec3f) -> vec3f { return c / (1.0 + c * 0.6) * 1.3; }
