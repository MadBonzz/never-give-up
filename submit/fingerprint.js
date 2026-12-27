// Store a tiny luminance map plus the mean RGB in the gallery. Downsampling
// to a square makes the comparison independent of resolution and stretching.
const side = 16;
const cells = side * side;

export function fingerprint(image) {
  const canvas = document.createElement('canvas');
  const size = canvas.width = canvas.height = side * 8;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, size, size);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, 0, 0, size, size);
  const pixels = ctx.getImageData(0, 0, size, size).data;
  const sums = new Float64Array(cells + 3);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = 4 * (y * size + x);
      const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
      sums[cells] += r;
      sums[cells + 1] += g;
      sums[cells + 2] += b;
      sums[(y >> 3) * side + (x >> 3)] += 0.299 * r + 0.587 * g + 0.114 * b;
    }
  }
  const bytes = sums.map((value, i) => Math.round(value / (i < cells ? 64 : size * size)));
  return btoa(String.fromCharCode(...bytes));
}

export function visualKey({ hash, width, height }) {
  if (!hash) return null;
  const bytes = atob(hash);
  if (bytes.length !== cells + 3) return null;
  return { hash, aspect: width / height, values: Uint8Array.from(bytes, c => c.charCodeAt(0)) };
}

// Compare contrast-normalized maps. Also test the common central area when
// one copy has been cropped at the sides or top and bottom.
function correlation(a, b, scale = 1, vertical = false) {
  let sumA = 0, sumB = 0, aa = 0, bb = 0, ab = 0;
  const center = (side - 1) / 2;
  const step = vertical ? side : 1;
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      const index = y * side + x;
      const pos = vertical ? y : x;
      const from = center + (pos - center) * scale;
      const low = Math.floor(from);
      const start = index + (low - pos) * step;
      const u = from === low ? a[start] : a[start] + (a[start + step] - a[start]) * (from - low);
      const v = b[index];
      sumA += u;
      sumB += v;
      aa += u * u;
      bb += v * v;
      ab += u * v;
    }
  }
  const varianceA = aa - sumA * sumA / cells;
  const varianceB = bb - sumB * sumB / cells;
  if (Math.min(varianceA, varianceB) < cells * 25) return 0;
  return (ab - sumA * sumB / cells) / Math.sqrt(varianceA * varianceB);
}

export function sameImage(a, b) {
  if (!a || !b) return false;
  if (a.hash === b.hash) return true;
  const u = a.values, v = b.values;
  for (let i = cells; i < cells + 3; i++) {
    if (Math.abs(u[i] - v[i]) > 36) return false;
  }
  if (correlation(u, v) >= 0.985) return true;
  const ratio = a.aspect / b.aspect;
  const scale = Math.min(ratio, 1 / ratio);
  if (scale < 0.65 || scale > 0.97) return false;
  const [wide, tall] = ratio > 1 ? [u, v] : [v, u];
  return correlation(wide, tall, scale) >= 0.96 ||
    correlation(tall, wide, scale, true) >= 0.96;
}
