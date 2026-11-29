import { PRELUDE, WARP_ENTRY, COMP_ENTRY, STUBS } from './prelude.js';

export type ShaderStage = 'warp' | 'comp';

export interface Diagnostic {
  /** 'warp' | 'comp' | 'frame' | 'init' | 'lib/<name>' | 'prelude' */
  file: string;
  line: number; // 1-based, within `file`
  col: number;
  message: string;
  severity: 'error' | 'warning';
}

interface Composed {
  code: string;
  /** For each line of `code`, where it came from. */
  origin: { file: string; line: number }[];
}

const INCLUDE = /^\s*#include\s+"([\w-]+)"\s*$/;

function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
}

export function definesFn(src: string, name: string): boolean {
  return new RegExp(`\\bfn\\s+${name}\\s*\\(`).test(stripComments(src));
}

/**
 * Prelude + included lib files + the user's section + stubs for whatever the
 * user didn't define + the entry point. WGSL module-scope declarations are
 * order-independent, so includes are hoisted and the user's `#include` line is
 * blanked in place to keep its line numbers stable.
 */
export function compose(stage: ShaderStage, userSrc: string, lib: Record<string, string>): Composed | Diagnostic[] {
  const code: string[] = [];
  const origin: Composed['origin'] = [];
  const errors: Diagnostic[] = [];
  const push = (file: string, text: string) => {
    text.split('\n').forEach((l, i) => { code.push(l); origin.push({ file, line: i + 1 }); });
  };

  const included = new Set<string>();
  const chunks: { file: string; text: string }[] = [];

  const expand = (file: string, text: string): string =>
    text.split('\n').map((line, i) => {
      const m = INCLUDE.exec(line);
      if (!m) return line;
      const name = m[1];
      if (!(name in lib)) {
        errors.push({ file, line: i + 1, col: 1, message: `unknown include "${name}" (no lib/${name}.wgsl)`, severity: 'error' });
      } else if (!included.has(name)) {
        included.add(name);
        const body = expand(`lib/${name}`, lib[name]); // depth-first so dependencies land first
        chunks.push({ file: `lib/${name}`, text: body });
      }
      return '';
    }).join('\n');

  const user = expand(stage, userSrc);
  if (errors.length) return errors;

  push('prelude', PRELUDE);
  for (const c of chunks) push(c.file, c.text);
  push(stage, user);

  const all = stripComments(userSrc + '\n' + chunks.map(c => c.text).join('\n'));
  const needs = stage === 'warp' ? (['motion', 'warp'] as const) : (['comp'] as const);
  for (const fn of needs) if (!definesFn(all, fn)) push('prelude', STUBS[fn]);
  push('prelude', stage === 'warp' ? WARP_ENTRY : COMP_ENTRY);

  return { code: code.join('\n'), origin };
}

export interface CompileTarget {
  layout: GPUPipelineLayout;
  format: GPUTextureFormat;
}

export async function compileStage(
  device: GPUDevice,
  stage: ShaderStage,
  userSrc: string,
  lib: Record<string, string>,
  target: CompileTarget,
): Promise<{ pipeline: GPURenderPipeline; warnings: Diagnostic[] } | { errors: Diagnostic[] }> {
  const composed = compose(stage, userSrc, lib);
  if (Array.isArray(composed)) return { errors: composed };

  // errors are reported through getCompilationInfo; keep them out of the uncaptured-error log
  device.pushErrorScope('validation');
  const module = device.createShaderModule({ label: `preset ${stage}`, code: composed.code });
  void device.popErrorScope();
  const info = await module.getCompilationInfo();
  const diags: Diagnostic[] = info.messages
    .filter(m => m.type !== 'info')
    .map(m => {
      const o = composed.origin[Math.max(0, m.lineNum - 1)] ?? { file: 'prelude', line: m.lineNum };
      return {
        file: o.file, line: o.line, col: m.linePos,
        message: m.message, severity: m.type === 'error' ? 'error' : 'warning',
      } satisfies Diagnostic;
    });
  const errors = diags.filter(d => d.severity === 'error');
  if (errors.length) return { errors };

  try {
    const pipeline = await device.createRenderPipelineAsync({
      label: `preset ${stage}`,
      layout: target.layout,
      vertex: { module, entryPoint: 'vs_fullscreen' },
      fragment: { module, entryPoint: 'fs_entry', targets: [{ format: target.format }] },
      primitive: { topology: 'triangle-list' },
    });
    return { pipeline, warnings: diags };
  } catch (e) {
    return { errors: [{ file: stage, line: 1, col: 1, message: (e as Error).message, severity: 'error' }] };
  }
}
