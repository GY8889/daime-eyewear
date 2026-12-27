import { imageCanvas } from './photo.js';

export const subjectMethodVersion = 'subject-mask-v1';
export const glassesCleanupMethod = 'eyewear-cleanup-v2';

export function subjectFor(project, asset) {
  const subject = asset && project.subjects?.[asset.id];
  return subject && subject.sourceUrl===asset.url &&
    [subjectMethodVersion,glassesCleanupMethod].includes(subject.methodVersion) && subject.url ? subject : null;
}

function checkedRegion(region = [0, 0, 1, 1]) {
  if (!Array.isArray(region) || region.length !== 4 || region.some(value => !Number.isFinite(value))) throw new Error('请重新框选眼镜范围');
  const [x, y, width, height] = region;
  if (x < 0 || y < 0 || width <= 0 || height <= 0 || x + width > 1.000001 || y + height > 1.000001) throw new Error('眼镜范围须位于照片内');
  return region;
}

const colorDistance = (a, b) => Math.sqrt((a[0] - b[0]) ** 2 * .3 + (a[1] - b[1]) ** 2 * .5 + (a[2] - b[2]) ** 2 * .2);

export function maskBounds(alpha, width, height) {
  let left = width, top = height, right = -1, bottom = -1, visible = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (alpha[y * width + x] < 30) continue;
    left = Math.min(left, x); right = Math.max(right, x);
    top = Math.min(top, y); bottom = Math.max(bottom, y); visible++;
  }
  if (!visible) throw new Error('未保留可见主体，请降低去底强度或用保留画笔补回镜架');
  return { bounds: [left / width, top / height, (right - left + 1) / width, (bottom - top + 1) / height], visibleFraction: visible / (width * height) };
}

export function backgroundMask({ data, width, height }, { region = [0, 0, 1, 1], tolerance = 28 } = {}) {
  checkedRegion(region);
  if (!Number.isFinite(tolerance) || tolerance < 5 || tolerance > 90) throw new Error('去底强度须为 5–90');
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 2 || height < 2 || data?.length !== width * height * 4) throw new Error('照片像素无效');
  const [rx, ry, rw, rh] = region;
  const left = Math.floor(rx * width), top = Math.floor(ry * height);
  const right = Math.min(width - 1, Math.ceil((rx + rw) * width) - 1);
  const bottom = Math.min(height - 1, Math.ceil((ry + rh) * height) - 1);
  const clusters = new Map();
  function sample(x, y) {
    const offset = (y * width + x) * 4;
    if (data[offset + 3] < 160) return;
    const rgb = [data[offset], data[offset + 1], data[offset + 2]];
    const key = rgb.map(value => Math.floor(value / 24)).join(',');
    const group = clusters.get(key) || { count: 0, sums: [0, 0, 0] };
    group.count++;
    rgb.forEach((value, channel) => { group.sums[channel] += value; });
    clusters.set(key, group);
  }
  const stride = Math.max(1, Math.floor(Math.max(right - left, bottom - top) / 180));
  for (let x = left; x <= right; x += stride) { sample(x, top); sample(x, bottom); }
  for (let y = top; y <= bottom; y += stride) { sample(left, y); sample(right, y); }
  const colors = [...clusters.values()].sort((a, b) => b.count - a.count).map(group => ({ count: group.count, color: group.sums.map(value => value / group.count) }));
  const dominant = colors[0];
  const palette = dominant ? colors.filter(group => group.count >= dominant.count * .12 && colorDistance(group.color, dominant.color) < 62).slice(0, 8).map(group => group.color) : [];
  const alpha = new Uint8ClampedArray(width * height);
  for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++) {
    const index = y * width + x, offset = index * 4;
    const rgb = [data[offset], data[offset + 1], data[offset + 2]];
    const distance = palette.length ? Math.min(...palette.map(color => colorDistance(rgb, color))) : 255;
    const opacity = Math.max(0, Math.min(1, (distance - tolerance + 6) / 12));
    alpha[index] = Math.round(data[offset + 3] * opacity);
  }
  const metrics = maskBounds(alpha, width, height);
  if (metrics.visibleFraction < .0003) throw new Error('背景与镜架颜色过于接近，请先框选眼镜并用保留画笔修正');
  return { alpha, ...metrics, region: [...region], tolerance };
}

export function applySubjectMask(source, alpha) {
  const canvas = document.createElement('canvas');
  canvas.width = source.width; canvas.height = source.height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(source, 0, 0);
  const image = context.getImageData(0, 0, canvas.width, canvas.height);
  for (let index = 0; index < alpha.length; index++) image.data[index * 4 + 3] = Math.min(image.data[index * 4 + 3], alpha[index]);
  context.putImageData(image, 0, 0);
  return canvas;
}

export async function extractSubject(url, options = {}) {
  const source = await imageCanvas(url, options.maxSize || 1800);
  const pixels = source.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, source.width, source.height);
  const result = backgroundMask(pixels, options);
  return { canvas: applySubjectMask(source, result.alpha), ...result, imageWidth: source.width, imageHeight: source.height, methodVersion: subjectMethodVersion };
}
