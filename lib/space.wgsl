// Coordinate tricks. #include "space"

fn rot2(a: f32) -> mat2x2f {
  let c = cos(a);
  let s = sin(a);
  return mat2x2f(c, s, -s, c);
}

/** Fold a centred, aspect-correct point into `n` mirrored wedges. */
fn kaleido(q: vec2f, n: f32) -> vec2f {
  let r = length(q);
  let seg = TAU / n;
  var a = atan2(q.y, q.x);
  a = abs((a - seg * floor(a / seg)) - seg * 0.5);
  return vec2f(cos(a), sin(a)) * r;
}

/** Centred aspect-correct coords back to 0..1 uv. */
fn from_aspect(q: vec2f) -> vec2f { return q / vec2f(u.aspect.x, 1.0) + 0.5; }

/** Mirror-repeat uv into 0..1 so out-of-range lookups bounce instead of tiling. */
fn mirror_uv(uv: vec2f) -> vec2f { return 1.0 - abs(1.0 - fract(uv * 0.5) * 2.0); }
