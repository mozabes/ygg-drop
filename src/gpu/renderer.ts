import type { GPU } from 'ygg-engine';
import { UNIFORM_BYTES } from './uniforms.js';
import { AUDIO_SAMPLES } from './prelude.js';
import { BLUR_WGSL, WAVE_WGSL, WAVE_SEGMENTS } from './builtinShaders.js';
import { createNoiseTextures } from './noise.js';
import type { CompileTarget } from './compile.js';

const FEEDBACK_FORMAT: GPUTextureFormat = 'rgba16float';

/**
 * Per frame:
 *   warp   prev feedback --(motion + user warp shader)--> next feedback
 *   wave   oscilloscope drawn into next feedback (so it feeds the loop)
 *   blur   next feedback -> blur1 (1/2) -> blur2 (1/4) -> blur3 (1/8)
 *   comp   next feedback + blurs --(user comp shader)--> canvas (not fed back)
 */
export class DropRenderer {
  readonly device: GPUDevice;
  readonly gpu: GPU;

  private uniformBuf: GPUBuffer;
  private audioBuf: GPUBuffer;
  private clampSampler: GPUSampler;
  private repeatSampler: GPUSampler;
  private noise: ReturnType<typeof createNoiseTextures>;

  readonly presetLayout: GPUBindGroupLayout;
  readonly warpTarget: CompileTarget;
  readonly compTarget: CompileTarget;

  private waveBlend: GPURenderPipeline;
  private waveAdd: GPURenderPipeline;
  private waveGroup: GPUBindGroup;
  private blurH: GPURenderPipeline;
  private blurV: GPURenderPipeline;

  private feedback: GPUTexture[] = [];
  private blurs: GPUTexture[] = [];   // blur1..3
  private blurTmp: GPUTexture[] = [];
  private readGroups: GPUBindGroup[] = []; // [i] binds feedback[i] as t_main
  private blurGroups: { first: GPUBindGroup[]; rest: GPUBindGroup[]; tmp: GPUBindGroup[] } = { first: [], rest: [], tmp: [] };
  private current = 0; // index of the feedback texture holding the latest frame

  private warpPipeline: GPURenderPipeline | null = null;
  private compPipeline: GPURenderPipeline | null = null;

  width = 0;
  height = 0;

  constructor(gpu: GPU) {
    this.gpu = gpu;
    const device = (this.device = gpu.device);

    this.uniformBuf = device.createBuffer({ size: UNIFORM_BYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.audioBuf = device.createBuffer({ size: AUDIO_SAMPLES * 2 * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    this.clampSampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
    this.repeatSampler = device.createSampler({
      magFilter: 'linear', minFilter: 'linear',
      addressModeU: 'repeat', addressModeV: 'repeat', addressModeW: 'repeat',
    });
    this.noise = createNoiseTextures(device);

    const F = GPUShaderStage.FRAGMENT;
    const tex = (binding: number, viewDimension: GPUTextureViewDimension = '2d'): GPUBindGroupLayoutEntry =>
      ({ binding, visibility: F, texture: { sampleType: 'float', viewDimension } });
    this.presetLayout = device.createBindGroupLayout({
      label: 'preset',
      entries: [
        { binding: 0, visibility: F | GPUShaderStage.VERTEX, buffer: { type: 'uniform' } },
        { binding: 1, visibility: F, sampler: {} },
        { binding: 2, visibility: F, sampler: {} },
        tex(3), tex(4), tex(5), tex(6), tex(7), tex(8), tex(9), tex(10, '3d'), tex(11, '3d'),
        { binding: 12, visibility: F, buffer: { type: 'read-only-storage' } },
      ],
    });
    const layout = device.createPipelineLayout({ bindGroupLayouts: [this.presetLayout] });
    this.warpTarget = { layout, format: FEEDBACK_FORMAT };
    this.compTarget = { layout, format: gpu.format };

    // Waveform
    const waveModule = device.createShaderModule({ label: 'wave', code: WAVE_WGSL });
    const waveLayout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX | F, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
      ],
    });
    const wavePipe = (blend: GPUBlendState) => device.createRenderPipeline({
      label: 'wave',
      layout: device.createPipelineLayout({ bindGroupLayouts: [waveLayout] }),
      vertex: { module: waveModule, entryPoint: 'vs' },
      fragment: { module: waveModule, entryPoint: 'fs', targets: [{ format: FEEDBACK_FORMAT, blend }] },
    });
    this.waveBlend = wavePipe({
      color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' },
      alpha: { srcFactor: 'one', dstFactor: 'one' },
    });
    this.waveAdd = wavePipe({
      color: { srcFactor: 'src-alpha', dstFactor: 'one' },
      alpha: { srcFactor: 'one', dstFactor: 'one' },
    });
    this.waveGroup = device.createBindGroup({
      layout: waveLayout,
      entries: [{ binding: 0, resource: { buffer: this.uniformBuf } }, { binding: 1, resource: { buffer: this.audioBuf } }],
    });

    // Blur
    const blurModule = device.createShaderModule({ label: 'blur', code: BLUR_WGSL });
    const blurPipe = (entryPoint: string) => device.createRenderPipeline({
      label: `blur ${entryPoint}`,
      layout: 'auto',
      vertex: { module: blurModule, entryPoint: 'vs' },
      fragment: { module: blurModule, entryPoint, targets: [{ format: FEEDBACK_FORMAT }] },
    });
    this.blurH = blurPipe('fs_h');
    this.blurV = blurPipe('fs_v');
  }

  resize(width: number, height: number) {
    width = Math.max(8, Math.floor(width));
    height = Math.max(8, Math.floor(height));
    if (width === this.width && height === this.height) return;
    this.width = width;
    this.height = height;

    for (const t of [...this.feedback, ...this.blurs, ...this.blurTmp]) t.destroy();
    const make = (w: number, h: number, label: string) => this.device.createTexture({
      label, size: [Math.max(1, w), Math.max(1, h)], format: FEEDBACK_FORMAT,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    this.feedback = [make(width, height, 'feedback0'), make(width, height, 'feedback1')];
    this.blurs = [1, 2, 3].map(i => make(width >> i, height >> i, `blur${i}`));
    this.blurTmp = [1, 2, 3].map(i => make(width >> i, height >> i, `blurtmp${i}`));

    const v = (t: GPUTexture) => t.createView();
    this.readGroups = this.feedback.map(fb => this.device.createBindGroup({
      layout: this.presetLayout,
      entries: [
        { binding: 0, resource: { buffer: this.uniformBuf } },
        { binding: 1, resource: this.clampSampler },
        { binding: 2, resource: this.repeatSampler },
        { binding: 3, resource: v(fb) },
        { binding: 4, resource: v(this.blurs[0]) },
        { binding: 5, resource: v(this.blurs[1]) },
        { binding: 6, resource: v(this.blurs[2]) },
        { binding: 7, resource: v(this.noise.lq) },
        { binding: 8, resource: v(this.noise.mq) },
        { binding: 9, resource: v(this.noise.hq) },
        { binding: 10, resource: v(this.noise.vol_lq) },
        { binding: 11, resource: v(this.noise.vol_hq) },
        { binding: 12, resource: { buffer: this.audioBuf } },
      ],
    }));

    const blurGroup = (pipe: GPURenderPipeline, src: GPUTexture) => this.device.createBindGroup({
      layout: pipe.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: this.clampSampler }, { binding: 1, resource: v(src) }],
    });
    this.blurGroups = {
      first: this.feedback.map(fb => blurGroup(this.blurH, fb)),
      rest: [this.blurs[0], this.blurs[1]].map(b => blurGroup(this.blurH, b)),
      tmp: this.blurTmp.map(t => blurGroup(this.blurV, t)),
    };
    this.clear();
  }

  /** Black out the feedback loop (e.g. after a resize, or on demand). */
  clear() {
    const enc = this.device.createCommandEncoder();
    for (const t of [...this.feedback, ...this.blurs]) {
      enc.beginRenderPass({
        colorAttachments: [{ view: t.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] }],
      }).end();
    }
    this.device.queue.submit([enc.finish()]);
  }

  setPipelines(warp: GPURenderPipeline | null, comp: GPURenderPipeline | null) {
    if (warp) this.warpPipeline = warp;
    if (comp) this.compPipeline = comp;
  }

  render(uniforms: Float32Array<ArrayBuffer>, audio: Float32Array<ArrayBuffer>, waveMode: number, waveAdditive: boolean) {
    if (!this.warpPipeline || !this.compPipeline || !this.width) return;
    const { device } = this;
    device.queue.writeBuffer(this.uniformBuf, 0, uniforms);
    device.queue.writeBuffer(this.audioBuf, 0, audio);

    const prev = this.current;
    const next = 1 - prev;
    const enc = device.createCommandEncoder();

    const pass = (view: GPUTextureView, load: GPULoadOp = 'clear') => enc.beginRenderPass({
      colorAttachments: [{ view, loadOp: load, storeOp: 'store', clearValue: [0, 0, 0, 1] }],
    });

    // warp + wave into the next feedback buffer
    const nextView = this.feedback[next].createView();
    const warp = pass(nextView);
    warp.setPipeline(this.warpPipeline);
    warp.setBindGroup(0, this.readGroups[prev]);
    warp.draw(3);
    if (waveMode >= 1) {
      warp.setPipeline(waveAdditive ? this.waveAdd : this.waveBlend);
      warp.setBindGroup(0, this.waveGroup);
      warp.draw(6, WAVE_SEGMENTS);
    }
    warp.end();

    // blur chain
    for (let i = 0; i < 3; i++) {
      const h = pass(this.blurTmp[i].createView());
      h.setPipeline(this.blurH);
      h.setBindGroup(0, i === 0 ? this.blurGroups.first[next] : this.blurGroups.rest[i - 1]);
      h.draw(3);
      h.end();
      const vp = pass(this.blurs[i].createView());
      vp.setPipeline(this.blurV);
      vp.setBindGroup(0, this.blurGroups.tmp[i]);
      vp.draw(3);
      vp.end();
    }

    // composite to screen
    const comp = pass(this.gpu.context.getCurrentTexture().createView());
    comp.setPipeline(this.compPipeline);
    comp.setBindGroup(0, this.readGroups[next]);
    comp.draw(3);
    comp.end();

    device.queue.submit([enc.finish()]);
    this.current = next;
  }
}
