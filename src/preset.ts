// A preset is one `.drop` text file. Sections start with a line that is
// exactly `@init`, `@frame`, `@warp` or `@comp`. Anything before the first
// section is a free-form header comment.
//
//   @init    JS, runs once on load: set base zoom/decay/wave_* etc.
//   @frame   JS, runs every frame: audio + time in, motion knobs + q1..q32 out
//   @warp    WGSL, feedback shader: may define fn motion(m, p) and fn warp(p)
//   @comp    WGSL, display shader: fn comp(p)

export const SECTIONS = ['init', 'frame', 'warp', 'comp'] as const;
export type Section = (typeof SECTIONS)[number];

export interface Preset {
  header: string;
  init: string;
  frame: string;
  warp: string;
  comp: string;
}

const MARK = /^@(init|frame|warp|comp)\s*$/;

export function parsePreset(text: string): Preset {
  const p: Preset = { header: '', init: '', frame: '', warp: '', comp: '' };
  let cur: keyof Preset = 'header';
  const buf: Record<keyof Preset, string[]> = { header: [], init: [], frame: [], warp: [], comp: [] };
  for (const line of text.replace(/\r\n/g, '\n').split('\n')) {
    const m = MARK.exec(line);
    if (m) cur = m[1] as Section;
    else buf[cur].push(line);
  }
  for (const k of Object.keys(buf) as (keyof Preset)[]) p[k] = trimBlankEdges(buf[k]).join('\n');
  return p;
}

export function serializePreset(p: Preset): string {
  const parts: string[] = [];
  if (p.header.trim()) parts.push(p.header.trimEnd(), '');
  for (const s of SECTIONS) parts.push(`@${s}`, p[s].trimEnd(), '');
  return parts.join('\n');
}

function trimBlankEdges(lines: string[]) {
  let a = 0, b = lines.length;
  while (a < b && !lines[a].trim()) a++;
  while (b > a && !lines[b - 1].trim()) b--;
  return lines.slice(a, b);
}

export const BLANK_PRESET: Preset = {
  header: '// New preset',
  init: 'decay = 0.97;\nwave_mode = 2;',
  frame: 'zoom = 1.01 + 0.03*(bass_att - 1);\nrot = 0.01*sin(time*0.3);\nwave_r = 0.5 + 0.5*sin(time);\nwave_g = 0.5 + 0.5*sin(time*1.3);\nwave_b = 0.5 + 0.5*sin(time*1.7);',
  warp: 'fn warp(p: Pixel) -> vec3f {\n  return tex_main(p.uv);\n}',
  comp: 'fn comp(p: Pixel) -> vec3f {\n  return tex_main_clamp(p.uv_orig) + blur1(p.uv_orig) * 0.3;\n}',
};
