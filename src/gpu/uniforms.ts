// One field list drives both the WGSL `Uniforms` struct and the JS packing,
// so the two can never drift apart. vec4 fields come first so the scalar
// tail packs tightly with no alignment holes.

export const VEC4_FIELDS = [
  'texsize',        // w, h, 1/w, 1/h of the feedback buffer
  'aspect',         // w/h, h/w, 1, 1
  'rand_preset',    // fixed per preset load
  'rand_frame',     // new every frame
  'roam_cos',       // slowly drifting values in 0..1
  'roam_sin',
  'slow_roam_cos',
  'slow_roam_sin',
] as const;

/** Motion + wave knobs: set by per-frame code, reset to the preset's base each frame. */
export const MOTION_FIELDS = [
  'decay', 'zoom', 'zoomexp', 'rot', 'warp', 'warpanimspeed', 'warpscale',
  'cx', 'cy', 'dx', 'dy', 'sx', 'sy',
  'wave_mode', 'wave_r', 'wave_g', 'wave_b', 'wave_a',
  'wave_scale', 'wave_x', 'wave_y', 'wave_thick', 'wave_additive',
] as const;

export const Q_FIELDS = Array.from({ length: 32 }, (_, i) => `q${i + 1}`);

/** Read-only inputs written by the host each frame. */
export const INPUT_FIELDS = [
  'time', 'fps', 'frame', 'progress',
  'bass', 'mid', 'treb', 'vol',
  'bass_att', 'mid_att', 'treb_att', 'vol_att',
] as const;

export const SCALAR_FIELDS: readonly string[] = [...INPUT_FIELDS, ...MOTION_FIELDS, ...Q_FIELDS];

export const MOTION_DEFAULTS: Record<string, number> = {
  decay: 0.98, zoom: 1, zoomexp: 1, rot: 0, warp: 0, warpanimspeed: 1, warpscale: 1,
  cx: 0.5, cy: 0.5, dx: 0, dy: 0, sx: 1, sy: 1,
  wave_mode: 1, wave_r: 1, wave_g: 1, wave_b: 1, wave_a: 0.8,
  wave_scale: 1, wave_x: 0.5, wave_y: 0.5, wave_thick: 2, wave_additive: 0,
};

const SCALAR_OFFSET = VEC4_FIELDS.length * 4;
export const UNIFORM_FLOATS = Math.ceil((SCALAR_OFFSET + SCALAR_FIELDS.length) / 4) * 4;
export const UNIFORM_BYTES = UNIFORM_FLOATS * 4;

const scalarIndex = new Map(SCALAR_FIELDS.map((f, i) => [f, SCALAR_OFFSET + i]));

export function uniformStructWGSL(): string {
  const lines = [
    ...VEC4_FIELDS.map(f => `  ${f}: vec4f,`),
    ...SCALAR_FIELDS.map(f => `  ${f}: f32,`),
  ];
  return `struct Uniforms {\n${lines.join('\n')}\n};`;
}

export type Vec4 = [number, number, number, number];

export class UniformBlock {
  readonly data: Float32Array<ArrayBuffer> = new Float32Array(UNIFORM_FLOATS);

  setVec4(name: (typeof VEC4_FIELDS)[number], v: Vec4) {
    this.data.set(v, VEC4_FIELDS.indexOf(name) * 4);
  }

  /** Copy every scalar field that exists in `src` (the frame VM's state). */
  setScalars(src: Record<string, unknown>) {
    for (const [name, idx] of scalarIndex) {
      const v = src[name];
      this.data[idx] = typeof v === 'number' && Number.isFinite(v) ? v : 0;
    }
  }
}
