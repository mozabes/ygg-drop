import { StreamLanguage, type StreamParser } from '@codemirror/language';
import { javascript } from '@codemirror/lang-javascript';
import type { CompletionContext, CompletionResult, Completion } from '@codemirror/autocomplete';
import { INPUT_FIELDS, MOTION_FIELDS, Q_FIELDS, VEC4_FIELDS } from '../gpu/uniforms.js';

const KEYWORDS = new Set([
  'fn', 'let', 'var', 'const', 'override', 'struct', 'return', 'if', 'else', 'for', 'while', 'loop',
  'break', 'continue', 'switch', 'case', 'default', 'discard', 'true', 'false', 'alias', 'continuing',
]);
const TYPES = /^(f32|i32|u32|f16|bool|vec[234][fiuh]?|mat[234]x[234][fh]?|array|ptr|sampler|texture_\w+|atomic)$/;
const BUILTIN_FNS = new Set([
  'abs', 'acos', 'asin', 'atan', 'atan2', 'ceil', 'clamp', 'cos', 'cosh', 'cross', 'degrees', 'distance',
  'dot', 'exp', 'exp2', 'floor', 'fma', 'fract', 'inverseSqrt', 'length', 'log', 'log2', 'max', 'min',
  'mix', 'modf', 'normalize', 'pow', 'radians', 'reflect', 'round', 'select', 'sign', 'sin', 'sinh',
  'smoothstep', 'sqrt', 'step', 'tan', 'tanh', 'trunc', 'saturate', 'textureSample', 'textureSampleLevel',
  'textureDimensions', 'textureLoad', 'dpdx', 'dpdy', 'fwidth', 'arrayLength', 'any', 'all',
]);

const wgslParser: StreamParser<{ comment: boolean }> = {
  startState: () => ({ comment: false }),
  token(stream, state) {
    if (state.comment) {
      if (stream.skipTo('*/')) { stream.match('*/'); state.comment = false; } else stream.skipToEnd();
      return 'comment';
    }
    if (stream.eatSpace()) return null;
    if (stream.match('//')) { stream.skipToEnd(); return 'comment'; }
    if (stream.match('/*')) { state.comment = true; return 'comment'; }
    if (stream.match(/^#include\b/)) return 'meta';
    if (stream.match(/^"[^"]*"/)) return 'string';
    if (stream.match(/^@\w+/)) return 'meta';
    if (stream.match(/^(0x[\da-fA-F]+|\d+\.?\d*([eE][-+]?\d+)?|\.\d+([eE][-+]?\d+)?)[fhiu]?/)) return 'number';
    const w = stream.match(/^[A-Za-z_]\w*/) as RegExpMatchArray | null;
    if (w) {
      const word = w[0];
      if (KEYWORDS.has(word)) return 'keyword';
      if (TYPES.test(word)) return 'typeName';
      if (BUILTIN_FNS.has(word) || PRELUDE_FNS.has(word)) return 'function(variableName)';
      if (word === 'u') return 'variableName.special';
      return 'variableName';
    }
    stream.next();
    return 'operator';
  },
  languageData: { commentTokens: { line: '//', block: { open: '/*', close: '*/' } } },
};

// ── completions ───────────────────────────────────────────────────────────

const PRELUDE_DOCS: [string, string][] = [
  ['tex_main', 'fn tex_main(uv) -> vec3f — previous frame, wrapping'],
  ['tex_main_clamp', 'fn tex_main_clamp(uv) -> vec3f — previous frame, clamped'],
  ['blur1', 'fn blur1(uv) -> vec3f — 1/2 res gaussian'],
  ['blur2', 'fn blur2(uv) -> vec3f — 1/4 res'],
  ['blur3', 'fn blur3(uv) -> vec3f — 1/8 res'],
  ['noise_lq', 'fn noise_lq(uv) -> vec4f — 256² tiling noise'],
  ['noise_mq', 'fn noise_mq(uv) -> vec4f — 64² tiling noise'],
  ['noise_hq', 'fn noise_hq(uv) -> vec4f — 16², very smooth'],
  ['noisevol_lq', 'fn noisevol_lq(p: vec3f) -> vec4f — 32³ volume noise'],
  ['noisevol_hq', 'fn noisevol_hq(p: vec3f) -> vec4f — 8³ volume noise'],
  ['wave', 'fn wave(x) -> f32 — oscilloscope, x 0..1'],
  ['spectrum', 'fn spectrum(x) -> f32 — log spectrum, x 0..1'],
  ['aspect_uv', 'fn aspect_uv(uv) -> vec2f — centred, aspect-correct'],
  ['make_pixel', 'fn make_pixel(uv) -> Pixel'],
  ['apply_motion', 'fn apply_motion(m: Motion, p: Pixel) -> vec2f'],
  ['Pixel', 'struct Pixel { uv, uv_orig, x, y, rad, ang }'],
  ['Motion', 'struct Motion { zoom, zoomexp, rot, warp, cx, cy, dx, dy, sx, sy }'],
  ['PI', 'const'], ['TAU', 'const'],
];
const PRELUDE_FNS = new Set(PRELUDE_DOCS.map(d => d[0]));

const U_FIELDS: Completion[] = [
  ...VEC4_FIELDS.map(f => ({ label: f, type: 'property', detail: 'vec4f' })),
  ...INPUT_FIELDS.map(f => ({ label: f, type: 'property', detail: 'input' })),
  ...MOTION_FIELDS.map(f => ({ label: f, type: 'property', detail: 'motion' })),
  ...Q_FIELDS.map(f => ({ label: f, type: 'property', detail: 'q' })),
];

function wgslComplete(libNames: () => string[]) {
  return (ctx: CompletionContext): CompletionResult | null => {
    const member = ctx.matchBefore(/\bu\.\w*/);
    if (member) return { from: member.from + 2, options: U_FIELDS };
    const inc = ctx.matchBefore(/#include\s+"[\w-]*/);
    if (inc) return { from: inc.text.lastIndexOf('"') + inc.from + 1, options: libNames().map(n => ({ label: n, type: 'namespace' })) };
    const word = ctx.matchBefore(/\w+/);
    if (!word || (word.from === word.to && !ctx.explicit)) return null;
    return {
      from: word.from,
      options: [
        ...PRELUDE_DOCS.map(([label, detail]) => ({ label, detail, type: 'function' })),
        ...[...BUILTIN_FNS].map(label => ({ label, type: 'function' })),
        ...[...KEYWORDS].map(label => ({ label, type: 'keyword' })),
        { label: 'u', type: 'variable', detail: 'uniforms' },
      ],
    };
  };
}

const JS_VARS: Completion[] = [
  ...INPUT_FIELDS.map(f => ({ label: f, type: 'variable', detail: 'input' })),
  ...MOTION_FIELDS.map(f => ({ label: f, type: 'variable', detail: 'motion' })),
  ...Q_FIELDS.map(f => ({ label: f, type: 'variable', detail: 'to shaders' })),
  ...['sin', 'cos', 'tan', 'atan2', 'sqrt', 'pow', 'abs', 'min', 'max', 'clamp', 'mix', 'fract',
    'floor', 'sqr', 'rand', 'above', 'below', 'smoothstep', 'sigmoid', 'PI', 'TAU'].map(f => ({ label: f, type: 'function' })),
];

function jsComplete(ctx: CompletionContext): CompletionResult | null {
  const word = ctx.matchBefore(/\w+/);
  if (!word || (word.from === word.to && !ctx.explicit)) return null;
  return { from: word.from, options: JS_VARS };
}

const wgslLanguage = StreamLanguage.define(wgslParser);

export function wgsl(libNames: () => string[]) {
  return [wgslLanguage, wgslLanguage.data.of({ autocomplete: wgslComplete(libNames) })];
}

export function frameJs() {
  const lang = javascript();
  return [lang, lang.language.data.of({ autocomplete: jsComplete })];
}
