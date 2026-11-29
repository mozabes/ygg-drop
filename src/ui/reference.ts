export const REFERENCE = `PRESET FILE (.drop)
  @init   JS, once on load      set base values (decay, wave_mode, ...)
  @frame  JS, every frame       audio/time in -> motion knobs + q1..q32 out
  @warp   WGSL, feedback pass   optional fn motion(m, p), fn warp(p)
  @comp   WGSL, display pass    fn comp(p)
  Each frame: warp(prev frame) -> draw wave -> blur chain -> comp -> screen.
  Only warp output (and the wave) feeds back. comp is display only.

FRAME CODE (JS)
  Bare assignments. Unknown names start at 0 and persist between frames.
  Motion knobs and q1..q32 reset to their @init values every frame.
  inputs   time fps frame progress
           bass mid treb vol          1.0 = average for this track
           bass_att mid_att treb_att vol_att   (smoothed)
  motion   zoom zoomexp rot warp warpanimspeed warpscale
           cx cy (centre, 0..1, y up)  dx dy (translate, y up)  sx sy (stretch)
           decay (multiplies warp output; 1 = no fade)
  wave     wave_mode  0 off, 1 line, 2 circle, 3 spectrum line, 4 spectrum circle
           wave_r wave_g wave_b wave_a wave_scale wave_x wave_y wave_thick (px)
           wave_additive (0/1)
  to GPU   q1..q32  -> u.q1..u.q32
  helpers  sin cos tan atan2 sqrt pow abs min max floor fract clamp mix
           smoothstep sqr rand(n) above(a,b) below(a,b) sigmoid PI TAU

SHADERS (WGSL)
  fn warp(p: Pixel) -> vec3f        default: tex_main(p.uv)
  fn motion(m: Motion, p: Pixel) -> Motion
                                    per-pixel tweak of the motion knobs
  fn comp(p: Pixel) -> vec3f        default: tex_main_clamp(p.uv)
  Pixel   uv (motion applied; = uv_orig in comp)  uv_orig (0..1, y down)
          x y (-1..1, y up)  rad (0 centre .. 1 corner)  ang
  Motion  zoom zoomexp rot warp cx cy dx dy sx sy
  u.*     everything above: u.time u.bass u.bass_att u.q1 u.zoom ...
          u.texsize (w,h,1/w,1/h)  u.aspect (w/h,h/w,1,1)
          u.rand_preset u.rand_frame u.roam_cos u.roam_sin
          u.slow_roam_cos u.slow_roam_sin   (vec4f, 0..1)
  textures
    tex_main(uv) tex_main_clamp(uv)     previous frame (comp: this frame)
    blur1(uv) blur2(uv) blur3(uv)       1/2, 1/4, 1/8 res gaussian
    noise_lq/mq/hq(uv) -> vec4f         tiling 2D noise, lq = finest grain
    noisevol_lq/hq(p: vec3f) -> vec4f   tiling 3D noise
  audio   wave(x) spectrum(x)           x in 0..1
  misc    aspect_uv(uv)  PI  TAU
  #include "name"                       pulls in lib/name.wgsl

KEYS (outside the editor)
  E editor   ← → prev/next   F fullscreen   C clear feedback   Space play/pause
  H hide overlay   Ctrl+S save (in editor)
`;
