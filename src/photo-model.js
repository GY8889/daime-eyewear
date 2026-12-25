import {defaultContour, initialParameters} from './project.js';

export const photoModelMethod = 'photo-contour-mm-v2';
export const photoModelFields = ['lensWidth', 'lensHeight', 'bridge', 'temple', 'outer', 'rim', 'depth', 'bend'];

export function photoModelSources(project) {
  return project.assets.filter(asset => asset.kind === 'image' && !asset.referenceOnly && !['cad', 'grid'].includes(asset.view));
}

export function matchesPhotoModelSource(record, source) {
  return Boolean(record && source && record.sourceId === source.id && record.sourceUrl === source.url);
}

export function photoModelDefaults(project, source) {
  const values = {...initialParameters};
  const fields = {a: 'lensWidth', b: 'lensHeight', dbl: 'bridge', temple: 'temple', width: 'outer'};
  for (const [key, field] of Object.entries(fields)) {
    const value = project.nominal?.[key];
    if (value !== '' && value != null && Number.isFinite(+value) && +value > 0) values[field] = +value;
  }
  if (!project.nominal?.width) values.outer = Math.max(values.outer, values.lensWidth * 2 + values.bridge + values.rim * 2);
  const draft = project.photoModelDraft;
  if (matchesPhotoModelSource(draft, source)) return {...values, ...draft.parameters};
  if (!draft && project.modelKind === 'photo' && project.parameters) return {...values, ...project.parameters};
  return values;
}

function turn(a, b, c) {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

export function normalizePhotoContour(input) {
  if (!Array.isArray(input) || input.length < 6 || input.length > 1000) throw new Error('请沿同一侧镜片开口依次标记至少 6 个点');
  const points = input.map(point => {
    if (!Array.isArray(point) || point.length !== 2 || point.some(value => !Number.isFinite(value) || value < 0 || value > 1)) {
      throw new Error('轮廓测点须位于当前照片范围内');
    }
    return [...point];
  });
  if (Math.hypot(points[0][0] - points.at(-1)[0], points[0][1] - points.at(-1)[1]) < 1e-8) points.pop();
  if (points.length < 6) throw new Error('请至少标记 6 个不同的轮廓点');
  const xs = points.map(point => point[0]);
  const ys = points.map(point => point[1]);
  const minX = Math.min(...xs), minY = Math.min(...ys);
  const width = Math.max(...xs) - minX, height = Math.max(...ys) - minY;
  if (width < .015 || height < .015) throw new Error('轮廓范围过小，请放大后标记完整的单侧镜片开口');
  let area = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-7) throw new Error('相邻轮廓点重复，请撤销后重新描点');
    area += a[0] * b[1] - b[0] * a[1];
    for (let j = i + 2; j < points.length; j++) {
      if (i === 0 && j === points.length - 1) continue;
      const c = points[j], d = points[(j + 1) % points.length];
      if (turn(a, b, c) * turn(a, b, d) < 0 && turn(c, d, a) * turn(c, d, b) < 0) {
        throw new Error('轮廓线有交叉，请按顺时针或逆时针依次描点');
      }
    }
  }
  if (Math.abs(area) < width * height * .08) throw new Error('轮廓点接近共线，请围绕完整镜片开口描点');
  return points.map(([x, y]) => [(x - minX) / width, (y - minY) / height]);
}

export function createPhotoModel(project, source, parameters, contourMode, contour) {
  if (!source || !photoModelSources(project).some(asset => asset.id === source.id && asset.url === source.url)) {
    throw new Error('请选择一张当前款式的正面照片');
  }
  const numeric = Object.fromEntries(photoModelFields.map(key => [key, +parameters[key]]));
  if (photoModelFields.some(key => !Number.isFinite(numeric[key]) || numeric[key] <= 0 || numeric[key] > 500)) {
    throw new Error('尺寸请填写 0–500 mm 范围内的大于零数值');
  }
  const minimum = numeric.lensWidth * 2 + numeric.bridge;
  if (numeric.outer < minimum) throw new Error('总外宽至少为两倍盒宽加镜片间距（' + minimum.toFixed(1) + ' mm），请核对这三个尺寸');
  if (numeric.rim >= Math.min(numeric.lensWidth, numeric.lensHeight) / 3) throw new Error('圈口宽度过大，请核对镜片尺寸和圈口宽度');
  const custom = contourMode === 'traced' || contourMode === 'subject';
  const chosen = custom ? normalizePhotoContour(contour) : defaultContour.map(point => [...point]);
  return {
    parameters: {...numeric, contour: chosen},
    modelProvenance: {
      methodVersion: photoModelMethod, sourceId: source.id, sourceUrl: source.url, sourceName: source.name,
      contourMethod: custom ? contourMode : 'standard-approximation', approximate: true,
      dimensionSource: 'operator-confirmed-input', dimensionStatus: 'confirmed-input', createdAt: new Date().toISOString(),
    },
  };
}

export function previewPhotoModel(project, source, detected) {
  const params = photoModelDefaults(project, source);
  const bounds = detected.lensBounds;
  if (!Array.isArray(bounds) || !(bounds[2] > 0) || !(bounds[3] > 0) || !(detected.imageWidth > 0) || !(detected.imageHeight > 0)) {
    throw new Error('照片轮廓比例缺失，请手动描绘或补充正面照片');
  }
  if (!(+project.nominal?.b > 0)) {
    params.lensHeight = Number((params.lensWidth * bounds[3] * detected.imageHeight / (bounds[2] * detected.imageWidth)).toFixed(2));
  }
  const created = createPhotoModel(project, source, params, 'subject', detected.points);
  return {
    ...created,
    modelProvenance: { ...created.modelProvenance, dimensionSource: 'photo-relative-preview', dimensionStatus: 'pending', contourDetection: detected.method },
    photoModelDraft: { sourceId: source.id, sourceUrl: source.url, parameters: created.parameters, contourMode: 'subject', contourPoints: detected.points },
  };
}
