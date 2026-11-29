// Tiling noise textures. lq = lots of texels (fine grain); hq = few texels,
// so linear filtering makes them smooth. Same idea as MilkDrop's set.

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function fill(n: number, seed: number) {
  const r = rng(seed);
  const data = new Uint8Array(n * 4);
  for (let i = 0; i < data.length; i++) data[i] = Math.floor(r() * 256);
  return data;
}

function tex2d(device: GPUDevice, size: number, seed: number, label: string) {
  const t = device.createTexture({
    label, size: [size, size], format: 'rgba8unorm',
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });
  device.queue.writeTexture({ texture: t }, fill(size * size, seed), { bytesPerRow: size * 4 }, [size, size]);
  return t;
}

function tex3d(device: GPUDevice, size: number, seed: number, label: string) {
  const t = device.createTexture({
    label, size: [size, size, size], format: 'rgba8unorm', dimension: '3d',
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });
  device.queue.writeTexture(
    { texture: t }, fill(size * size * size, seed),
    { bytesPerRow: size * 4, rowsPerImage: size }, [size, size, size],
  );
  return t;
}

export function createNoiseTextures(device: GPUDevice) {
  return {
    lq: tex2d(device, 256, 1, 'noise_lq'),
    mq: tex2d(device, 64, 2, 'noise_mq'),
    hq: tex2d(device, 16, 3, 'noise_hq'),
    vol_lq: tex3d(device, 32, 4, 'noisevol_lq'),
    vol_hq: tex3d(device, 8, 5, 'noisevol_hq'),
  };
}
