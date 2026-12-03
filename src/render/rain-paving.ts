type StoneTile = {
  size: number;
  sums: Uint32Array;
  span: number;
  reach: number;
  gray: number;
  midtone: number;
};

const atlasUrl = new URL('../../assets/rain-stone.webp', import.meta.url).href;

export async function loadRainPaving() {
  const image = new Image();
  image.src = atlasUrl;
  await image.decode();
  const size = image.naturalHeight;
  if (!size || image.naturalWidth !== size * 2) throw new Error('Invalid rain paving atlas');
  const tile = document.createElement('canvas');
  tile.width = tile.height = size;
  const ctx = tile.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Rain paving requires a 2D canvas');

  const read = (index: number, span: number, reach: number, gray: number, midtone: number): StoneTile => {
    ctx.drawImage(image, index * size, 0, size, size, 0, 0, size, size);
    const { data } = ctx.getImageData(0, 0, size, size);
    const stride = size + 1;
    const sums = new Uint32Array(stride * stride);
    // A summed-area table preserves the shallow, elongated pixel footprint toward the horizon.
    for (let y = 0; y < size; y++) {
      let sum = 0;
      for (let x = 0; x < size; x++) {
        sum += data[(y * size + x) * 4];
        sums[(y + 1) * stride + x + 1] = sums[y * stride + x + 1] + sum;
      };
    }
    return { size, sums, span, reach, gray, midtone };
  }

  return {
    road: read(0, .30, .84, 43, 148),
    sidewalk: read(1, .32, .76, 49, 112)
  };
}

function splitTile(value: number, size: number) {
  const repeat = Math.floor(value / size);
  const wrapped = value - repeat * size;
  const texel = Math.floor(wrapped);
  return { repeat, texel, fraction: wrapped - texel };
}

export function paintPaving(
  ctx: CanvasRenderingContext2D, tile: StoneTile, outline: Path2D,
  width: number, vanishingX: number, horizon: number, drop: number,
  left: number, right: number, far: number, near: number
) {
  const { size, sums, span, reach, gray, midtone } = tile;
  const scale = ctx.getTransform().a;
  const firstY = Math.max(0, Math.floor((horizon + drop * far) * scale));
  const lastY = Math.min(ctx.canvas.height, Math.ceil((horizon + drop * near) * scale));
  if (lastY <= firstY) return;
  const stride = size + 1;
  const band = new Float64Array(stride);
  const layer = document.createElement('canvas');
  layer.width = ctx.canvas.width;
  layer.height = lastY - firstY;
  const buffer = layer.getContext('2d');
  if (!buffer) throw new Error('Rain paving requires a 2D canvas');
  const image = buffer.createImageData(layer.width, layer.height);
  const originX = vanishingX * scale;
  const phaseX = size * (left > 0 ? .62 : .23);
  const phaseY = size * (left > 0 ? .47 : .13);
  const integral = (u: number) => {
    const repeat = Math.floor(u / size);
    const x = u - repeat * size;
    const i = Math.floor(x);
    return repeat * band[size] + band[i] + (x - i) * (band[i + 1] - band[i]);
  };

  for (let y = firstY; y < lastY; y++) {
    const back = Math.max(far, (y / scale - horizon) / drop);
    const front = Math.min(near, ((y + 1) / scale - horizon) / drop);
    if (front <= back) continue;
    const depth = (back + front) * .5;
    const projectedWidth = width * scale * depth;
    const firstX = Math.max(0, Math.floor(originX + left * width * scale * (left < 0 ? front : back)));
    const lastX = Math.min(layer.width, Math.ceil(originX + right * width * scale * (right > 0 ? front : back)));
    if (lastX <= firstX) continue;

    // The street projects with inverse depth. Integrate along both axes before sampling the scan.
    const v0 = phaseY - size / (reach * back);
    const v1 = phaseY - size / (reach * front);
    const start = splitTile(v0, size);
    const end = splitTile(v1, size);
    const a = start.texel * stride;
    const b = end.texel * stride;
    const cycles = end.repeat - start.repeat;
    for (let x = 1; x <= size; x++) {
      band[x] = cycles * sums[size * stride + x]
        + sums[b + x] + end.fraction * (sums[b + stride + x] - sums[b + x])
        - sums[a + x] - start.fraction * (sums[a + stride + x] - sums[a + x]);
    }
    const du = size / (span * projectedWidth);
    const area = 1 / (du * (v1 - v0));
    const distance = 1 / depth;
    const offset = phaseX + size * .037 * Math.sin(distance * 3);
    const opacity = 255 * (.13 + .85 * Math.min(1, (depth - far) / .54));
    let previous = integral(offset + (firstX - originX) * du);
    for (let x = firstX; x < lastX; x++) {
      const current = integral(offset + (x + 1 - originX) * du);
      const value = (current - previous) * area;
      previous = current;
      const across = (x + .5 - originX) / projectedWidth;
      const wetness = 3.8 * Math.sin(across * 29 + distance * 3) + 2.4 * Math.sin(across * 71 - distance * 7);
      const shade = gray + (value - midtone) * .39 + wetness;
      const tone = shade + .25 * Math.max(0, 24 - shade);
      const i = ((y - firstY) * layer.width + x) * 4;
      image.data[i] = tone;
      image.data[i + 1] = tone + 8;
      image.data[i + 2] = tone + 13;
      image.data[i + 3] = opacity;
    }
  }
  buffer.putImageData(image, 0, 0);
  ctx.save();
  ctx.clip(outline);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(layer, 0, firstY);
  ctx.restore();
}
