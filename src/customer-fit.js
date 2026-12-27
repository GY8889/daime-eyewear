export const FIT_METHOD = 'coin-projection-v1';

const noResult = '暂无法判断尺码';

export function projectionMm(coinMm, coinPx, facePx) {
  return [coinMm, coinPx, facePx].every(value => Number.isFinite(value) && value > 0)
    ? coinMm * facePx / coinPx
    : null;
}

export function fitScore(product, measurement) {
  const face = measurement?.width;
  if (!product.verified || !Number.isFinite(face) || !Number.isFinite(product.fitMin) ||
      !Number.isFinite(product.fitMax) || product.fitMin > product.fitMax) {
    return { score: null, reason: noResult };
  }
  const below = product.fitMin - face;
  const above = face - product.fitMax;
  const difference = Math.max(below, above, 0);
  const penalty = Number.isFinite(product.fitPenalty) && product.fitPenalty >= 0 ? product.fitPenalty : 5;
  return {
    score: Math.max(0, Math.round(100 - difference * penalty)),
    reason: difference === 0 ? '面宽在推荐区间内' : above > 0 ? '镜框可能偏窄' : '镜框可能偏宽',
  };
}

const visionInstances = new Map();
let faceTriangles;
export function getLandmarker(mode) {
  if (!visionInstances.has(mode)) {
    const task = Promise.all([
      import('@mediapipe/tasks-vision'),
      import('@mediapipe/tasks-vision/vision_wasm_internal.js?url'),
      import('@mediapipe/tasks-vision/vision_wasm_internal.wasm?url'),
    ]).then(async ([{ FaceLandmarker }, loader, binary]) => {
      faceTriangles ||= FaceLandmarker.FACE_LANDMARKS_TESSELATION
        .reduce((triangles, edge, index, edges) => {
          if (index % 3 === 0 && edges[index + 1]?.start === edge.end &&
            edges[index + 2]?.start === edges[index + 1].end && edges[index + 2].end === edge.start) {
            triangles.push(edge.start, edge.end, edges[index + 1].end);
          }
          return triangles;
        }, []);
      const wasm = { wasmLoaderPath: loader.default, wasmBinaryPath: binary.default };
      return FaceLandmarker.createFromOptions(wasm, {
        baseOptions: { modelAssetPath: '/vision/face_landmarker.task', delegate: 'CPU' },
        runningMode: mode,
        numFaces: 2,
        minFaceDetectionConfidence: 0.55,
        minTrackingConfidence: 0.55,
      });
    }).catch(error => {
      visionInstances.delete(mode);
      throw error;
    });
    visionInstances.set(mode, task);
  }
  return visionInstances.get(mode);
}

export const faceMeshTriangles = () => faceTriangles;

export const pointDistance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

export function faceGeometry(result, width, height) {
  const faces = result?.faceLandmarks;
  if (faces?.length !== 1) return null;
  const points = faces[0];
  const p = i => ({ x: points[i].x * width, y: points[i].y * height, z: -(points[i].z || 0) * width });
  const [leftEye, rightEye, nose, left, right, brow, forehead] = [33, 263, 1, 234, 454, 168, 10].map(p);
  const center = { x: (leftEye.x + rightEye.x) / 2, y: (leftEye.y + rightEye.y) / 2 };
  const eyeWidth = pointDistance(leftEye, rightEye);
  const roll = Math.atan2(rightEye.y - leftEye.y, rightEye.x - leftEye.x);
  const yaw = (nose.x - center.x) / Math.max(eyeWidth, 1);
  const depth = points.length >= 468 && [33, 263, 168, 10, 152].every(index => Number.isFinite(points[index]?.z));
  return { center, eyeWidth, roll, yaw, endpoints: [left, right], brow, forehead,
    ...(depth ? { mesh: points, eyeCorners: [leftEye, rightEye], chin: p(152) } : {}) };
}

export function suggestCoin(canvas, face) {
  if (!face) return null;
  const region = Math.round(face.eyeWidth * 0.6);
  const originX = Math.max(0, Math.round(face.brow.x - region));
  const originY = Math.max(0, Math.round(face.brow.y - region * 1.25));
  const width = Math.min(region * 2, canvas.width - originX);
  const height = Math.min(Math.round(region * 1.65), canvas.height - originY);
  if (width < 20 || height < 20) return null;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const { data } = ctx.getImageData(originX, originY, width, height);
  const gray = new Float32Array(width * height);
  for (let i = 0; i < gray.length; i++) gray[i] = (data[i * 4] + data[i * 4 + 1] * 2 + data[i * 4 + 2]) / 4;
  const pixel = (x, y) => gray[Math.round(y) * width + Math.round(x)];
  const directions = Array.from({ length: 16 }, (_, i) => [Math.cos(i * Math.PI / 8), Math.sin(i * Math.PI / 8)]);
  const minimum = Math.max(12, Math.round(face.eyeWidth * 0.105));
  const maximum = Math.min(Math.round(face.eyeWidth * 0.24), Math.floor((height - 4) / 2));
  const stride = Math.max(2, Math.round(face.eyeWidth / 55));
  let best = null;
  for (let r = minimum; r <= maximum; r += stride) {
    for (let y = r + 3; y < height - r - 2; y += stride) {
      for (let x = r + 3; x < width - r - 2; x += stride) {
        const edges = directions.map(([dx, dy]) => Math.abs(
          pixel(x + dx * (r - 2), y + dy * (r - 2)) -
          pixel(x + dx * (r + 2), y + dy * (r + 2)),
        )).sort((a, b) => a - b);
        const strength = edges[4] * 0.7 + edges[8] * 0.3;
        if (strength > 16 && (!best || strength > best.strength)) best = { x, y, r, strength };
      }
    }
  }
  if (!best) return null;
  const x = originX + best.x;
  const y = originY + best.y;
  return {
    pairs: [[{ x: x - best.r, y }, { x: x + best.r, y }], [{ x, y: y - best.r }, { x, y: y + best.r }]],
    strength: best.strength,
  };
}

export function evaluateMeasurement({ points, face, diameter, confirmed, manualFrontal, imageWidth, imageHeight }) {
  if (!confirmed) return { reason: '请先确认币种直径、硬币完整且与脸部尽量同一平面。' };
  if (!Number.isFinite(diameter) || diameter < 10 || diameter > 60) return { reason: '请录入 10–60 mm 的已知参考直径。' };
  if (!face && !manualFrontal) return { reason: '请核对照片为正面，且面颊和参考物清晰可见。' };
  if (face && (Math.abs(face.yaw) > 0.13 || Math.abs(face.roll) > 0.2)) return { reason: '脸部偏转或倾斜超过演示阈值，请重拍正面。' };
  if (points.length !== 6 || Array.from(points).some(p => !p)) return { reason: '请确认面宽、硬币横径和纵径端点。' };
  if (points.some(p => p.x < 2 || p.y < 2 || p.x > imageWidth - 2 || p.y > imageHeight - 2)) {
    return { reason: '测点紧邻画面边缘，请检查遮挡并重新拍照。' };
  }
  const facePx = pointDistance(points[0], points[1]);
  const horizontal = pointDistance(points[2], points[3]);
  const vertical = pointDistance(points[4], points[5]);
  if (Math.min(horizontal, vertical) < 24 || facePx < 90) return { reason: '参考物或面部过小，请靠近并重新拍照。' };
  if (Math.min(horizontal, vertical) / Math.max(horizontal, vertical) < 0.86) return { reason: '参考物形变偏大，请让硬币表面正对镜头。' };
  const coinCenter = { x: (points[2].x + points[3].x) / 2, y: (points[2].y + points[3].y) / 2 };
  const verticalCenter = { x: (points[4].x + points[5].x) / 2, y: (points[4].y + points[5].y) / 2 };
  if (pointDistance(coinCenter, verticalCenter) > Math.max(horizontal, vertical) * 0.24) return { reason: '硬币两组端点中心不一致，请重新标定。' };
  const maxReferenceDistance = face ? pointDistance(face.brow, coinCenter) : 0;
  if (face && maxReferenceDistance > face.eyeWidth * 0.65) return { reason: '硬币离眉间较远，请按提示重新摆放。' };
  const value = projectionMm(diameter, (horizontal + vertical) / 2, facePx);
  if (value < 75 || value > 240) return { reason: '估测结果超出演示范围，请检查参考直径及端点。' };
  return {
    width: Math.round(value * 10) / 10,
    confidence: face ? '中 · 端点人工复核' : '低 · 手动标点',
    method: FIT_METHOD,
    location: '正脸面颊外侧投影长度',
    unit: 'mm',
    measuredAt: new Date().toISOString(),
  };
}

const coverSize = (source, max = 1600) => {
  const width = source.videoWidth || source.naturalWidth || source.width;
  const height = source.videoHeight || source.naturalHeight || source.height;
  const ratio = Math.min(1, max / Math.max(width, height));
  return [Math.round(width * ratio), Math.round(height * ratio)];
};

export function copyFrame(source) {
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = coverSize(source);
  canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

function paintGlasses(ctx, product) {
  const isSun = /太阳|sun/.test(product.category ?? product.id ?? '');
  const color = /金|gold/.test(product.color) ? '#95805e' : /银|silver/.test(product.color) ? '#565652' : '#221913';
  const lensWidth = 46;
  const lensHeight = isSun ? 36 : 31;
  const radius = isSun ? 12 : 8;
  ctx.lineWidth = isSun ? 4 : 1.9;
  ctx.strokeStyle = color;
  ctx.lineJoin = 'round';
  for (const x of [-53, 7]) {
    ctx.beginPath();
    ctx.roundRect(x, -lensHeight * 0.49, lensWidth, lensHeight, [radius + 2, radius + 2, radius, radius]);
    if (isSun) {
      const tint = ctx.createLinearGradient(0, -lensHeight / 2, 0, lensHeight / 2);
      tint.addColorStop(0, 'rgba(54,31,33,.86)');
      tint.addColorStop(1, 'rgba(89,55,48,.38)');
      ctx.fillStyle = tint;
      ctx.fill();
    }
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(-7, -4);
  ctx.quadraticCurveTo(0, -9, 7, -4);
  ctx.moveTo(-53, -9);
  ctx.lineTo(-58, -8);
  ctx.moveTo(53, -9);
  ctx.lineTo(58, -8);
  ctx.stroke();
}

export function paintTryOn(canvas, source, product, face, tuning, overlay, model = null) {
  const [width, height] = coverSize(source);
  if (width <= 0 || height <= 0) return null;
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  const ctx = canvas.getContext('2d');
  ctx.drawImage(source, 0, 0, width, height);
  try {
    if (model?.paint(ctx, width, height, face, tuning)) return [width, height];
  } catch { /* Keep the matching 2D asset available on devices that release WebGL resources. */ }
  const showWidth = (face ? face.eyeWidth * 1.42 : width * 0.5) * tuning.scale;
  const centerX = face?.center.x ?? width * 0.5;
  const centerY = face?.center.y ?? height * 0.42;
  const x = centerX + tuning.x * width / 100;
  const y = centerY + tuning.y * height / 100 + showWidth * 0.038;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate((face?.roll || 0) + tuning.roll * Math.PI / 180);
  const turn = Math.max(0.72, 1 - Math.abs(face?.yaw || 0) * 1.1);
  ctx.scale(showWidth / 116 * turn, showWidth / 116);
  const overlayWidth = overlay?.naturalWidth || overlay?.width;
  if (overlayWidth) {
    const h = 116 * (overlay.naturalHeight || overlay.height) / overlayWidth;
    ctx.drawImage(overlay, -58, -h * 0.5, 116, h);
  } else {
    paintGlasses(ctx, product);
  }
  ctx.restore();
  return [width, height];
}

export function loadPicture(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('图片无法打开，请重新选择。'));
    img.src = url;
  });
}

export function saveImage(url, filename) {
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
}

export async function buildCard(items) {
  if (items.length !== 5) throw new Error('请先选齐五张试戴照。');
  const photos = await Promise.all(items.map(item => loadPicture(item.url)));
  const width = 1800;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = 2470;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#f7f8f0';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#20352a';
  ctx.font = '600 36px Arial, Microsoft YaHei, sans-serif';
  ctx.fillText('戴么眼镜', 90, 94);
  ctx.font = '600 78px Arial, Microsoft YaHei, sans-serif';
  ctx.fillText('我的试戴模卡', 85, 183);
  ctx.strokeStyle = '#c8d4c6';
  ctx.beginPath();
  ctx.moveTo(90, 225);
  ctx.lineTo(width - 90, 225);
  ctx.stroke();
  const blocks = [[90, 264, 1620, 1040], [90, 1360, 790, 450], [920, 1360, 790, 450], [90, 1866, 790, 450], [920, 1866, 790, 450]];
  blocks.forEach(([x, y, w, h], i) => {
    ctx.fillStyle = '#e7eadf';
    ctx.fillRect(x, y, w, h - 54);
    const image = photos[i];
    const ratio = Math.min(w / image.naturalWidth, (h - 54) / image.naturalHeight);
    const iw = ratio * image.naturalWidth;
    const ih = ratio * image.naturalHeight;
    ctx.drawImage(image, x + (w - iw) / 2, y + (h - 54 - ih) / 2, iw, ih);
    ctx.fillStyle = '#20352a';
    ctx.font = '600 29px Arial, Microsoft YaHei, sans-serif';
    ctx.fillText((items[i].label || '').slice(0, 34), x, y + h - 14, w);
  });
  ctx.fillStyle = '#576258';
  ctx.font = '26px Arial, Microsoft YaHei, sans-serif';
  ctx.fillText('戴么眼镜 · 试戴选款记录', 90, 2392);
  const shareCanvas = document.createElement('canvas');
  shareCanvas.width = 1100;
  shareCanvas.height = Math.round(canvas.height * shareCanvas.width / width);
  shareCanvas.getContext('2d').drawImage(canvas, 0, 0, shareCanvas.width, shareCanvas.height);
  return { url: canvas.toDataURL('image/jpeg', 0.94), share: shareCanvas.toDataURL('image/jpeg', 0.83) };
}
