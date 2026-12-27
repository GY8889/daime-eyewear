import { imageCanvas } from './photo.js';
import { backgroundMask } from './subject-photo.js';

const retryMessage = '未找到两侧清晰的镜片开口，请补拍一张完整正面照';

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

function radialContour(hole, labels, width, height, frameLabels) {
  const [cx, cy] = hole.center;
  const points = [];
  const outer = [];
  const maxRim = Math.max(3, hole.width * .105);
  for (let angleIndex = 0; angleIndex < 40; angleIndex++) {
    const angle = angleIndex * Math.PI * 2 / 40;
    const dx = Math.cos(angle), dy = Math.sin(angle);
    let previous = null;
    let lastRadius = 0;
    for (let radius = .5; radius <= Math.max(hole.width, hole.height) * 1.5; radius += .5) {
      const x = cx + dx * radius, y = cy + dy * radius;
      const roundedX = Math.round(x), roundedY = Math.round(y);
      if (roundedX < 0 || roundedY < 0 || roundedX >= width || roundedY >= height) break;
      if (labels[roundedY * width + roundedX] === hole.label) { previous = [x, y]; lastRadius = radius; }
    }
    if (!previous) throw new Error(retryMessage);
    points.push([previous[0] / (width - 1), 1 - previous[1] / (height - 1)]);
    let rim = .8;
    for (; rim < maxRim; rim += .5) {
      const x = Math.round(cx + dx * (lastRadius + rim)), y = Math.round(cy + dy * (lastRadius + rim));
      if (x < 0 || x >= width || y < 0 || y >= height || frameLabels[y * width + x] !== hole.frame) break;
    }
    outer.push(rim < maxRim ? rim : null);
  }
  if (new Set(points.map(point => point.map(value => value.toFixed(4)).join(','))).size < 32) throw new Error(retryMessage);
  let smooth = points;
  for (let pass = 0; pass < 2; pass++) {
    smooth = smooth.map((point,index) => point.map((value,axis) =>
      (smooth[(index + smooth.length - 1) % smooth.length][axis] + value * 2 + smooth[(index + 1) % smooth.length][axis]) / 4));
  }
  const observed = outer.filter(value => value != null).sort((a, b) => a - b);
  const typical = observed[Math.floor(observed.length / 2)];
  const ring = observed.length >= 18 ? points.map(([x, y], index) => {
    const angle = index * Math.PI * 2 / points.length;
    const thickness = outer[index] ?? typical;
    return [x * (width - 1) + Math.cos(angle) * thickness, (1 - y) * (height - 1) + Math.sin(angle) * thickness];
  }) : null;
  return { points: smooth, ring, samplePoints: points.flatMap(([x,y], index)=>{
    if(outer[index]==null || outer[index]<1) return [];
    const angle = index * Math.PI * 2 / points.length;
    const half = outer[index] * .57;
    return [[x+Math.cos(angle)*half/(width-1),y-Math.sin(angle)*half/(height-1)]];
  }) };
}

function fillPolygon(mask, width, height, polygon) {
  const top = Math.max(0, Math.ceil(Math.min(...polygon.map(point => point[1]))));
  const bottom = Math.min(height - 1, Math.floor(Math.max(...polygon.map(point => point[1]))));
  for (let y = top; y <= bottom; y++) {
    const intersections = [];
    for (let i = 0; i < polygon.length; i++) {
      const [ax, ay] = polygon[i], [bx, by] = polygon[(i + 1) % polygon.length];
      if ((ay > y) !== (by > y)) intersections.push(ax + (bx - ax) * (y - ay) / (by - ay));
    }
    intersections.sort((a, b) => a - b);
    for (let i = 0; i + 1 < intersections.length; i += 2) {
      const start = Math.max(0, Math.ceil(intersections[i]));
      const end = Math.min(width - 1, Math.floor(intersections[i + 1]));
      if (start <= end) mask.fill(1, y * width + start, y * width + end + 1);
    }
  }
}

function simplifyPath(points, tolerance) {
  const first = points[0], last = points.at(-1);
  const dx = last[0] - first[0], dy = last[1] - first[1], length = dx * dx + dy * dy;
  let index = 0, farthest = tolerance ** 2;
  for (let i = 1; i < points.length - 1; i++) {
    const x = points[i][0] - first[0], y = points[i][1] - first[1];
    const t = length ? Math.max(0, Math.min(1, (x * dx + y * dy) / length)) : 0;
    const distance = (x - t * dx) ** 2 + (y - t * dy) ** 2;
    if (distance > farthest) { farthest = distance; index = i; }
  }
  return index ? [...simplifyPath(points.slice(0, index + 1), tolerance).slice(0, -1),
    ...simplifyPath(points.slice(index), tolerance)] : [first, last];
}

function outsideBoundary(component, width, height) {
  const stride = width + 1;
  const edges = new Map();
  const edge = (from, to) => {
    const links = edges.get(from) || [];
    links.push(to);
    edges.set(from, links);
  };
  for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
    const index = y * width + x;
    if (!component(index)) continue;
    const corner = y * stride + x;
    if (!component(index - width)) edge(corner, corner + 1);
    if (!component(index + 1)) edge(corner + 1, corner + stride + 1);
    if (!component(index + width)) edge(corner + stride + 1, corner + stride);
    if (!component(index - 1)) edge(corner + stride, corner);
  }
  const loops = [];
  while (edges.size) {
    const start = edges.keys().next().value;
    const loop = [];
    let current = start;
    do {
      loop.push([current % stride - .5, Math.floor(current / stride) - .5]);
      const next = edges.get(current);
      if (!next?.length) break;
      const previous = current;
      current = next.pop();
      if (!next.length) edges.delete(previous);
    } while (current !== start);
    if (current === start && loop.length > 4) loops.push(loop);
  }
  const area = loop => Math.abs(loop.reduce((sum, [x, y], i) => {
    const [nx, ny] = loop[(i + 1) % loop.length];
    return sum + x * ny - y * nx;
  }, 0)) / 2;
  loops.sort((a, b) => area(b) - area(a));
  const best = loops[0];
  if (!best || (loops[1] && area(loops[1]) > area(best) * .015)) return null;
  const half = Math.floor(best.length / 2);
  const tolerance = Math.max(1.1, width * .0018);
  const outline = [...simplifyPath(best.slice(0, half + 1), tolerance).slice(0, -1),
    ...simplifyPath([...best.slice(half), best[0]], tolerance).slice(0, -1)];
  return outline.map(([x, y]) => [x / (width - 1), 1 - y / (height - 1)]);
}

function frameOutline(left, right, contours, frames, width, height) {
  if (contours.some(contour => !contour.ring)) return null;
  const mask = new Uint8Array(width * height);
  for (const { ring } of contours) fillPolygon(mask, width, height, ring);
  const overlap = Math.round(Math.min(left.width, right.width) * .20);
  const top = Math.max(1, Math.min(left.top, right.top) - overlap);
  const bottom = Math.min(height - 2, Math.max(left.bottom, right.bottom));
  for (let y = top; y <= bottom; y++) for (let x = left.right - overlap; x <= right.left + overlap; x++) {
    const index = y * width + x;
    if (frames[index] === left.frame) mask[index] = 1;
  }
  const joined = components(closeSmallGaps(mask, width, height), width, height, 1);
  const [leftId, rightId] = [left, right].map(({ center: [x, y] }) => joined.labels[Math.round(y) * width + Math.round(x)]);
  if (!leftId || leftId !== rightId) return null;
  return outsideBoundary(index => joined.labels[index] === leftId, width, height);
}

export function lensContourFromMask(alpha, width, height, { oblique = false } = {}) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 40 || height < 30 || alpha?.length !== width * height) throw new Error('照片分辨率过低，请上传清晰正面图');
  const binary = closeSmallGaps(Uint8Array.from(alpha, value => value >= 100 ? 1 : 0), width, height);
  const holes = components(binary, width, height, 0);
  const frames = components(binary, width, height, 1);
  const candidates = holes.groups.filter(hole => !hole.edge && hole.area >= Math.max(45, width * height * .0008) && hole.area < width * height * .22
    && hole.width >= width * .035 && hole.height >= height * .035 && hole.width / hole.height >= (oblique ? .42 : .65) && hole.width / hole.height <= 3.2
    && hole.area / (hole.width * hole.height) > .48 && hole.center[1] < height * .8).map(hole => ({ ...hole, frame: enclosingFrame(hole, holes.labels, frames.labels, width, frames.groups) }));
  const pairs = [];
  for (let i = 0; i < candidates.length; i++) for (let j = i + 1; j < candidates.length; j++) {
    const [left, right] = [candidates[i], candidates[j]].sort((a, b) => a.center[0] - b.center[0]);
    const averageWidth = (left.width + right.width) / 2, averageHeight = (left.height + right.height) / 2;
    const gap = right.left - left.right;
    if (!left.frame || left.frame !== right.frame || gap < averageWidth * .05 || gap > averageWidth * 1.15) continue;
    if (Math.min(left.area, right.area) / Math.max(left.area, right.area) < (oblique ? .43 : .65)) continue;
    if (Math.min(left.width, right.width) / Math.max(left.width, right.width) < (oblique ? .53 : .75) || Math.min(left.height, right.height) / Math.max(left.height, right.height) < (oblique ? .62 : .75)) continue;
    if (Math.abs(left.center[1] - right.center[1]) > averageHeight * (oblique ? .38 : .2)) continue;
    const frame = frames.groups[left.frame - 1];
    const lensSpan = right.right - left.left;
    if (lensSpan < width * .16 || lensSpan > width * .96 || frame.width > lensSpan * (oblique ? 2.15 : 1.7) || frame.height > averageHeight * 2.5) continue;
    pairs.push([left, right]);
  }
  if (pairs.length !== 1) throw new Error(pairs.length > 1 ? '检测到多组相似开口，请每张照片只拍一副眼镜' : retryMessage);
  const [left, right] = pairs[0];
  const contours = [left, right].map(hole => radialContour(hole, holes.labels, width, height, frames.labels));
  const lensContours = contours.map(contour => contour.points);
  return { points: lensContours[1], lensContours, outerContour: frameOutline(left, right, contours, frames.labels, width, height),
    rimSamples: contours.flatMap(contour=>contour.samplePoints),
    lensBounds: [right.left / width, right.top / height, right.width / width, right.height / height],
    pairedBounds: [left.left / width, Math.min(left.top, right.top) / height, (right.right - left.left + 1) / width, (Math.max(left.bottom, right.bottom) - Math.min(left.top, right.top) + 1) / height],
    method: 'paired-lens-openings-v2', imageWidth: width, imageHeight: height, approximate: true };
}

export async function detectLensContour(url) {
  const canvas = await imageCanvas(url, 640);
  const pixels = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, canvas.width, canvas.height);
  return detectLensContourFromPixels(pixels);
}

export function detectLensContourFromPixels(pixels, options = {}) {
  const {width,height}=pixels;
  let transparent = 0;
  for (let index = 3; index < pixels.data.length; index += 4) if (pixels.data[index] < 30) transparent++;
  let reason = retryMessage;
  try {
    const alpha = transparent > width * height * .03
      ? Uint8ClampedArray.from({ length: width * height }, (_, index) => pixels.data[index * 4 + 3])
      : backgroundMask(pixels, { tolerance: 24 }).alpha;
    return lensContourFromMask(alpha, width, height, options);
  } catch (error) { reason = error.message; }
  // Reflections may tint the entire transparent lens. Dark rim masks retain its opening.
  for (const threshold of [55, 75, 95, 115, 135, 155]) {
    const alpha = new Uint8ClampedArray(width * height);
    for (let index = 0; index < alpha.length; index++) {
      const offset = index * 4;
      const light = pixels.data[offset] * .2126 + pixels.data[offset + 1] * .7152 + pixels.data[offset + 2] * .0722;
      alpha[index] = pixels.data[offset + 3] >= 100 && light < threshold ? 255 : 0;
    }
    try {
      return { ...lensContourFromMask(alpha, width, height, options), method: 'paired-lens-rim-v3', threshold };
    } catch {}
  }
  throw new Error(reason===retryMessage || reason.includes('多组') ? reason : retryMessage);
}
