import { imageCanvas } from './photo.js';
import { backgroundMask } from './subject-photo.js';

const retryMessage = '未找到两侧清晰且相似的镜片开口，请改用正面照片、先修正主体，或手动描绘镜片轮廓';

function closeSmallGaps(binary, width, height) {
  const expanded = new Uint8Array(binary.length);
  const closed = new Uint8Array(binary.length);
  for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
    const index = y * width + x;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (binary[index + dy * width + dx]) expanded[index] = 1;
    }
  }
  for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
    const index = y * width + x;
    let solid = 1;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!expanded[index + dy * width + dx]) solid = 0;
    }
    closed[index] = solid;
  }
  return closed;
}

function components(binary, width, height, value) {
  const labels = new Int32Array(binary.length);
  const queue = new Int32Array(binary.length);
  const groups = [];
  for (let start = 0; start < binary.length; start++) {
    if (binary[start] !== value || labels[start]) continue;
    const label = groups.length + 1;
    let read = 0, end = 1, area = 0, sumX = 0, sumY = 0;
    let left = width, top = height, right = 0, bottom = 0, edge = false;
    queue[0] = start; labels[start] = label;
    while (read < end) {
      const index = queue[read++], x = index % width, y = Math.floor(index / width);
      area++; sumX += x; sumY += y;
      left = Math.min(left, x); right = Math.max(right, x);
      top = Math.min(top, y); bottom = Math.max(bottom, y);
      if (!x || !y || x === width - 1 || y === height - 1) edge = true;
      const neighbours = [];
      if (x) neighbours.push(index - 1);
      if (x < width - 1) neighbours.push(index + 1);
      if (y) neighbours.push(index - width);
      if (y < height - 1) neighbours.push(index + width);
      for (const next of neighbours) if (binary[next] === value && !labels[next]) { labels[next] = label; queue[end++] = next; }
    }
    groups.push({ label, area, left, right, top, bottom, width: right - left + 1, height: bottom - top + 1, center: [sumX / area, sumY / area], edge });
  }
  return { labels, groups };
}

function enclosingFrame(hole, holeLabels, frameLabels, width, frameGroups) {
  const counts = new Map();
  for (let y = hole.top; y <= hole.bottom; y++) for (let x = hole.left; x <= hole.right; x++) {
    const index = y * width + x;
    if (holeLabels[index] !== hole.label) continue;
    for (const next of [index - 1, index + 1, index - width, index + width]) {
      const label = frameLabels[next];
      if (label) counts.set(label, (counts.get(label) || 0) + 1);
    }
  }
  const ranked = [...counts.entries()].filter(([label]) => {
    const frame = frameGroups[label - 1];
    return frame && frame.left <= hole.left && frame.right >= hole.right && frame.top <= hole.top && frame.bottom >= hole.bottom;
  }).sort((a, b) => b[1] - a[1]);
  const total = ranked.reduce((sum, [, count]) => sum + count, 0);
  return ranked[0]?.[1] >= total * .85 ? ranked[0][0] : null;
}

function radialContour(hole, labels, width, height) {
  const [cx, cy] = hole.center;
  const points = [];
  for (let angleIndex = 0; angleIndex < 40; angleIndex++) {
    const angle = angleIndex * Math.PI * 2 / 40;
    const dx = Math.cos(angle), dy = Math.sin(angle);
    let previous = null;
    for (let radius = .5; radius <= Math.max(hole.width, hole.height) * 1.5; radius += .5) {
      const x = cx + dx * radius, y = cy + dy * radius;
      const roundedX = Math.round(x), roundedY = Math.round(y);
      if (roundedX < 0 || roundedY < 0 || roundedX >= width || roundedY >= height) break;
      if (labels[roundedY * width + roundedX] === hole.label) previous = [x, y];
    }
    if (!previous) throw new Error(retryMessage);
    points.push([previous[0] / (width - 1), 1 - previous[1] / (height - 1)]);
  }
  if (new Set(points.map(point => point.map(value => value.toFixed(4)).join(','))).size < 32) throw new Error(retryMessage);
  let smooth = points;
  for (let pass = 0; pass < 2; pass++) {
    smooth = smooth.map((point,index) => point.map((value,axis) =>
      (smooth[(index + smooth.length - 1) % smooth.length][axis] + value * 2 + smooth[(index + 1) % smooth.length][axis]) / 4));
  }
  return smooth;
}

export function lensContourFromMask(alpha, width, height) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 40 || height < 30 || alpha?.length !== width * height) throw new Error('照片分辨率过低，请上传清晰正面图或手动描绘');
  const binary = closeSmallGaps(Uint8Array.from(alpha, value => value >= 100 ? 1 : 0), width, height);
  const holes = components(binary, width, height, 0);
  const frames = components(binary, width, height, 1);
  const candidates = holes.groups.filter(hole => !hole.edge && hole.area >= Math.max(45, width * height * .0008) && hole.area < width * height * .22
    && hole.width >= width * .035 && hole.height >= height * .035 && hole.width / hole.height >= .65 && hole.width / hole.height <= 3.2
    && hole.area / (hole.width * hole.height) > .48 && hole.center[1] < height * .8).map(hole => ({ ...hole, frame: enclosingFrame(hole, holes.labels, frames.labels, width, frames.groups) }));
  const pairs = [];
  for (let i = 0; i < candidates.length; i++) for (let j = i + 1; j < candidates.length; j++) {
    const [left, right] = [candidates[i], candidates[j]].sort((a, b) => a.center[0] - b.center[0]);
    const averageWidth = (left.width + right.width) / 2, averageHeight = (left.height + right.height) / 2;
    const gap = right.left - left.right;
    if (!left.frame || left.frame !== right.frame || gap < averageWidth * .05 || gap > averageWidth * 1.15) continue;
    if (Math.min(left.area, right.area) / Math.max(left.area, right.area) < .65) continue;
    if (Math.min(left.width, right.width) / Math.max(left.width, right.width) < .75 || Math.min(left.height, right.height) / Math.max(left.height, right.height) < .75) continue;
    if (Math.abs(left.center[1] - right.center[1]) > averageHeight * .2) continue;
    const frame = frames.groups[left.frame - 1];
    const lensSpan = right.right - left.left;
    if (lensSpan < width * .16 || lensSpan > width * .96 || frame.width > lensSpan * 1.7 || frame.height > averageHeight * 2.5) continue;
    pairs.push([left, right]);
  }
  if (pairs.length !== 1) throw new Error(pairs.length > 1 ? '检测到多组相似开口，请只保留同一副眼镜，或手动描绘轮廓' : retryMessage);
  const [left, right] = pairs[0];
  return { points: radialContour(right, holes.labels, width, height), lensBounds: [right.left / width, right.top / height, right.width / width, right.height / height],
    pairedBounds: [left.left / width, Math.min(left.top, right.top) / height, (right.right - left.left + 1) / width, (Math.max(left.bottom, right.bottom) - Math.min(left.top, right.top) + 1) / height],
    method: 'paired-lens-openings-v2', imageWidth: width, imageHeight: height, approximate: true };
}

export async function detectLensContour(url) {
  const canvas = await imageCanvas(url, 640);
  const pixels = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, canvas.width, canvas.height);
  let transparent = 0;
  for (let index = 3; index < pixels.data.length; index += 4) if (pixels.data[index] < 30) transparent++;
  let reason = retryMessage;
  try {
    const alpha = transparent > canvas.width * canvas.height * .03
      ? Uint8ClampedArray.from({ length: canvas.width * canvas.height }, (_, index) => pixels.data[index * 4 + 3])
      : backgroundMask(pixels, { tolerance: 24 }).alpha;
    return lensContourFromMask(alpha, canvas.width, canvas.height);
  } catch (error) { reason = error.message; }
  // Reflections may tint the entire transparent lens. Dark rim masks retain its opening.
  for (const threshold of [55, 75, 95, 115, 135, 155]) {
    const alpha = new Uint8ClampedArray(canvas.width * canvas.height);
    for (let index = 0; index < alpha.length; index++) {
      const offset = index * 4;
      const light = pixels.data[offset] * .2126 + pixels.data[offset + 1] * .7152 + pixels.data[offset + 2] * .0722;
      alpha[index] = pixels.data[offset + 3] >= 100 && light < threshold ? 255 : 0;
    }
    try {
      return { ...lensContourFromMask(alpha, canvas.width, canvas.height), method: 'paired-lens-rim-v3', threshold };
    } catch {}
  }
  throw new Error(reason.includes('手动描绘') ? reason : reason + '，也可手动描绘镜片轮廓');
}
