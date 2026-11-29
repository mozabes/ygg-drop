// Procedural noise built on the noise textures. #include "noise"

/** Smooth signed 2D noise, -1..1. */
fn snoise(p: vec2f) -> f32 { return noise_hq(p / 16.0).x * 2.0 - 1.0; }

/** Fractal noise, 0..1. */
fn fbm(p: vec2f) -> f32 {
  var v = 0.0;
  var a = 0.5;
  var q = p;
  for (var i = 0; i < 5; i++) {
    v += a * noise_mq(q / 64.0).x;
    q = q * 2.03 + vec2f(1.7, 9.2);
    a *= 0.5;
  }
  return v;
}

/** Divergence-free-ish flow: curl of a noise potential, for advecting the feedback. */
fn curl(p: vec2f) -> vec2f {
  let e = 0.05;
  let n1 = snoise(p + vec2f(0.0, e));
  let n2 = snoise(p - vec2f(0.0, e));
  let n3 = snoise(p + vec2f(e, 0.0));
  let n4 = snoise(p - vec2f(e, 0.0));
  return vec2f(n1 - n2, n4 - n3) / (2.0 * e);
}
