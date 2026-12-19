// Audio helpers. #include "audio"

/** Spectrum averaged over `w` either side of x. Hides the steps in the lowest notes. */
fn spectrum_soft(x: f32, w: f32) -> f32 {
  var v = 0.0;
  for (var i = -4; i <= 4; i++) {
    v += spectrum(x + w * f32(i) / 4.0) * (5.0 - abs(f32(i)));
  }
  return v / 25.0;
}

/** Waveform averaged over `w` either side of x, for slow ripples instead of fuzz. */
fn wave_soft(x: f32, w: f32) -> f32 {
  var v = 0.0;
  for (var i = -4; i <= 4; i++) {
    v += wave(x + w * f32(i) / 4.0) * (5.0 - abs(f32(i)));
  }
  return v / 25.0;
}
