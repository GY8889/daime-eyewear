import {defaultContour, initialParameters} from './project.js';

export const photoModelMethod = 'photo-contour-mm-v3';
export const photoModelFields = ['lensWidth', 'lensHeight', 'bridge', 'temple', 'outer', 'rim', 'depth', 'bend'];
const nominalFields = {a:'lensWidth',b:'lensHeight',dbl:'bridge',temple:'temple',width:'outer'};

export function photoModelSources(project) {
  return project.assets.filter(asset => asset.kind === 'image' && !asset.referenceOnly && !['cad', 'grid'].includes(asset.view));
}

const originalViews = new Set(['front','left','right','side','back','top','angle','unassigned','detail','']);
export function multiviewPhotoSources(project) {
  return photoModelSources(project).filter(asset=>!asset.part && !asset.derivedFrom &&
    !asset.id.startsWith('retouch-') && !(asset.originalUrl===null && asset.prior) &&
    originalViews.has(asset.view || ''));
}

export function matchesPhotoModelSource(record, source) {
  return Boolean(record && source && record.sourceId === source.id && record.sourceUrl === source.url);
}

function applyNominalDimensions(values, project) {
  for (const [key, field] of Object.entries(nominalFields)) {
    const value = project.nominal?.[key];
    if (value !== '' && value != null && Number.isFinite(+value) && +value > 0) values[field] = +value;
  }
  return values;
}

export function photoModelDefaults(project, source, { reuseDraft = true } = {}) {
  const values = applyNominalDimensions({...initialParameters},project);
  if (!project.nominal?.width) values.outer = Math.max(values.outer, values.lensWidth * 2 + values.bridge + values.rim * 2);
  if (!reuseDraft) return values;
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

function bounds(points) {
  const xs = points.map(([x]) => x), ys = points.map(([, y]) => y);
  return { left: Math.min(...xs), right: Math.max(...xs), bottom: Math.min(...ys), top: Math.max(...ys) };
}

function inside([x, y], polygon) {
  let enclosed = false;
  for (let i = 0; i < polygon.length; i++) {
    const [ax, ay] = polygon[i], [bx, by] = polygon[(i + 1) % polygon.length];
    if ((ay > y) !== (by > y) && x < ax + (bx - ax) * (y - ay) / (by - ay)) enclosed = !enclosed;
  }
  return enclosed;
}

function frontGeometry(parameters, detected, reviewedOutline, rightContour) {
  if (detected?.lensContours?.length !== 2) {
    if (reviewedOutline) throw new Error('请先识别或手动描绘左右镜片开口，再使用已描绘的镜框外沿');
    return null;
  }
  const lenses = [detected.lensContours[0], rightContour];
  lenses.forEach(normalizePhotoContour);
  const [left, right] = lenses.map(bounds);
  const xScale = parameters.lensWidth / ((left.right - left.left + right.right - right.left) / 2);
  const yScale = parameters.lensHeight / ((left.top - left.bottom + right.top - right.bottom) / 2);
  const centerY = (left.top + left.bottom + right.top + right.bottom) / 4;
  if (right.left <= left.right) throw new Error('左右镜片开口重叠，请复核正面描点');
  const leftX = (left.left - left.right) * xScale - parameters.bridge / 2;
  const rightX = (right.right - right.left) * xScale + parameters.bridge / 2;

  let outline;
  const candidate = reviewedOutline?.points || detected.outerContour;
  if (candidate) {
    try {
      normalizePhotoContour(candidate);
      if (!lenses.every(lens => lens.every(point => inside(point, candidate)))) throw new Error('镜框外沿需完整包住两侧镜片开口，请复核描点');
      outline = candidate;
    } catch (error) {
      if (reviewedOutline) throw error;
    }
  }
  const gaps = outline ? bounds(outline) : null;
  const margin = parameters.outer - (rightX - leftX);
  if (outline && margin < .4) {
    if (reviewedOutline) throw new Error('镜框总外宽与两侧开口同宽，请核对总外宽并留出圈口宽度');
    outline = null;
  }
  const observedMargin = outline ? gaps.right - right.right + left.left - gaps.left : 1;
  const mapper = ([x, y]) => {
    let modelX;
    if (outline && x < left.left) {
      modelX = leftX + (x - left.left) * margin / observedMargin;
    } else if (outline && x > right.right) {
      modelX = rightX + (x - right.right) * margin / observedMargin;
    } else if (x <= left.right) {
      modelX = (x - left.right) * xScale - parameters.bridge / 2;
    } else if (x >= right.left) {
      modelX = (x - right.left) * xScale + parameters.bridge / 2;
    } else {
      modelX = ((x - left.right) / (right.left - left.right) - .5) * parameters.bridge;
    }
    return [modelX, (y - centerY) * yScale];
  };
  const evidenceHinges = outline && [gaps.left, gaps.right].map(edge => {
    const limit = (gaps.right - gaps.left) * .024;
    const outerPoints = outline.filter(([x]) => Math.abs(x - edge) < limit);
    const { bottom, top } = bounds(outerPoints);
    return mapper([edge, (bottom + top) / 2])[1];
  });
  return {
    lenses:lenses.map(lens=>lens.map(mapper)),
    ...(outline ? {outline:outline.map(mapper),hingeHeight:evidenceHinges} : {}),
    ...(!outline && detected.bridges?.length && {bridges:detected.bridges.map(item=>({
      y:mapper([0,item.y])[1],thickness:item.height*yScale,color:item.color,path:item.path?.map(mapper),
    }))}),
  };
}

function profilePoints(record, view, templateLength) {
  if (!Number.isFinite(record.imageWidth) || !Number.isFinite(record.imageHeight) || !record.imageWidth || !record.imageHeight ||
    !Array.isArray(record.points) || record.points.length < 3 || record.points.length > 40) throw new Error('请从铰链到脚套至少标出 3 个镜腿测点');
  const points = record.points.map(point => {
    if (!Array.isArray(point) || point.length !== 2 || point.some(value => !Number.isFinite(value) || value < 0 || value > 1)) throw new Error('镜腿测点超出照片范围');
    return [point[0] * record.imageWidth, point[1] * record.imageHeight];
  });
  const start = points[0], end = points.at(-1);
  const axis = view === 'top' && Math.abs(end[1] - start[1]) > Math.abs(end[0] - start[0]) ? 1 : 0;
  const across = 1 - axis, length = end[axis] - start[axis];
  if (Math.abs(length) < 20 || (view === 'side' && Math.abs(length) < Math.abs(end[1] - start[1]))) {
    throw new Error('镜腿投影过短或侧照方向不正，请使用镜腿横向展开的清晰侧照');
  }
  const factor = view === 'top' && record.inward === -1 ? -1 : 1;
  const scaled = points.map(point => [(point[axis] - start[axis]) / length,
    (point[across] - start[across]) / Math.abs(length) * templateLength * factor]);
  if (scaled.some(([t, offset], index) => !Number.isFinite(offset) || Math.abs(offset) > templateLength * .6 || (index > 0 && t <= scaled[index - 1][0]))) {
    throw new Error('请按铰链到脚套的顺序修改镜腿测点，并复核拍摄角度');
  }
  if (!record.sections?.length) return scaled;
  // Preserve both attachment points while suppressing pixel-scale ridge jitter.
  return scaled.map(([t, offset], i) => {
    if(!i || i===scaled.length-1) return [t,offset];
    const [before, a]=scaled[i-1], [after, b]=scaled[i+1];
    const line=a+(b-a)*(t-before)/(after-before);
    return [t,offset*.64+line*.36];
  });
}

export function validPhotoEvidence(project, record) {
  return Boolean(record && photoModelSources(project).some(asset => asset.id === record.assetId && asset.url === record.sourceUrl &&
    (!record.originalUrl || record.originalUrl === (asset.originalUrl || asset.url))));
}

export function suggestPhotoModelDimensions(project, parameters, detected) {
  const result = applyNominalDimensions({...parameters},project);
  const sizes = detected.lensContours?.map(bounds);
  if (sizes?.length === 2) {
    const [left, right] = sizes;
    const scale = +result.lensWidth * 2 / (left.right - left.left + right.right - right.left);
    if (!(+project.nominal?.dbl > 0)) result.bridge = Number(((right.left - left.right) * scale).toFixed(2));
    if (detected.outerContour?.length && !(+project.nominal?.width > 0)) {
      const outline = bounds(detected.outerContour);
      result.outer = Number(((outline.right - outline.left) * scale).toFixed(2));
    }
    if (!(+project.nominal?.b > 0)) result.lensHeight = Number(((left.top - left.bottom + right.top - right.bottom) / 2 *
      scale * detected.imageHeight / detected.imageWidth).toFixed(2));
    if (!detected.outerContour && detected.rimWidthRatio) {
      result.rim = Number((+result.lensWidth * detected.rimWidthRatio).toFixed(2));
      if (parameters.depth===initialParameters.depth) result.depth = Number((result.rim*1.35).toFixed(2));
      if (!(+project.nominal?.width > 0)) result.outer = +result.lensWidth * 2 + +result.bridge + 2 * result.rim;
    }
  } else if (!(+project.nominal?.b > 0)) {
    const [, , width, height] = detected.lensBounds;
    result.lensHeight = Number((result.lensWidth * height * detected.imageHeight / (width * detected.imageWidth)).toFixed(2));
  }
  if (!(+project.nominal?.width > 0)) result.outer = Math.max(+result.outer, +result.lensWidth * 2 + +result.bridge + .5);
  return result;
}

export function createPhotoModel(project, source, parameters, contourMode, contour, { detected, evidence } = {}) {
  if (!source || !photoModelSources(project).some(asset => asset.id === source.id && asset.url === source.url)) {
    throw new Error('请选择一张当前款式的正面照片');
  }
  const numeric = Object.fromEntries(photoModelFields.map(key => [key, +parameters[key]]));
  if (photoModelFields.some(key => !Number.isFinite(numeric[key]) || numeric[key] <= 0 || numeric[key] > 500)) {
    throw new Error('尺寸请填写 0–500 mm 范围内的大于零数值');
  }
  const wrap = Number(parameters.wrap || 0);
  if (!Number.isFinite(wrap) || wrap < 0 || wrap > 25) throw new Error('前框弧深请填 0–25 mm');
  const minimum = numeric.lensWidth * 2 + numeric.bridge;
  if (numeric.outer < minimum) throw new Error('总外宽至少为两倍盒宽加镜片间距（' + minimum.toFixed(1) + ' mm），请核对这三个尺寸');
  if (numeric.rim >= Math.min(numeric.lensWidth, numeric.lensHeight) / 3) throw new Error('圈口宽度过大，请核对镜片尺寸和圈口宽度');
  const samePhoto = record => record?.assetId===source.id && validPhotoEvidence(project,record) ? record : null;
  const reviewed = samePhoto(evidence?.frontOutline);
  const leftManual = samePhoto(evidence?.leftLens);
  const rightManual = samePhoto(evidence?.rightLens);
  const manualPair = leftManual && rightManual;
  const custom = manualPair || contourMode === 'traced' || contourMode === 'subject';
  const rightContour = rightManual?.points || contour;
  const chosen = custom ? normalizePhotoContour(rightContour) : defaultContour.map(point => [...point]);
  const frontInputs = (detected?.lensContours?.length === 2 || manualPair) ? {
    ...detected,lensContours:[leftManual?.points || detected.lensContours[0],rightContour],
  } : null;
  const front = custom || reviewed ? frontGeometry(numeric, frontInputs, reviewed, rightContour) : null;
  const profiles = {}, profileSources = {};
  for (const side of ['Left', 'Right']) {
    for (const view of ['side', 'top']) {
      const record = evidence?.profiles?.[side]?.[view];
      if (!validPhotoEvidence(project, record)) continue;
      const profile = (profiles[side] ||= {});
      if (view==='side' && record.origin==='oblique') {
        if (record.dropToLensHeight>=.19 && record.dropToLensHeight<=.76) {
          const drop=record.dropToLensHeight*numeric.lensHeight;
          profile.side=[[0,0],[.67,0],[.85,-drop*.12],[.94,-drop*.50],[1,-drop]];
          profileSources[side]={side:{assetId:record.assetId,sourceUrl:record.sourceUrl,projection:'oblique'}};
        }
        continue;
      }
      profile[view] = profilePoints(record, view, numeric.temple);
      if (view === 'side' && record.heightMm >= .5 && record.heightMm <= 20) profile.height = +record.heightMm;
      if (Array.isArray(record.sections)) {
        const sections = record.sections.filter(([position,ratio])=>position>=0 && position<=1 && ratio>0 && ratio<=.10)
          .map(([position,ratio])=>[position,Math.max(.55,Math.min(12,ratio*numeric.temple))]);
        if (sections.length>=3) profile[view==='side'?'heights':'widths']=sections;
      }
      if (record.tipStart >= .5 && record.tipStart <= .95 && (view === 'side' || profile.tipStart == null)) profile.tipStart = +record.tipStart;
      (profileSources[side] ||= {})[view] = { assetId: record.assetId, sourceUrl: record.sourceUrl };
    }
  }
  return {
    parameters: {...numeric, wrap, contour: chosen, ...(front ? {frontGeometry: front} : {}),
      ...(Object.keys(profiles).length ? {templeProfiles: profiles} : {})},
    modelProvenance: {
      methodVersion: photoModelMethod, sourceId: source.id, sourceUrl: source.url, sourceName: source.name,
      contourMethod: manualPair ? 'traced' : custom ? contourMode : 'standard-approximation', approximate: true,
      frontEvidence: front?.outline ? (reviewed ? 'reviewed-outline' : 'detected-outline') : front ? 'paired-openings' : 'single-opening-or-template',
    profileSources,
      dimensionSource: 'operator-confirmed-input', dimensionStatus: 'confirmed-input', createdAt: new Date().toISOString(),
    },
  };
}

export function newMultiviewPhotoInputs(project) {
  const views = project.modelProvenance?.views;
  if (!views?.length) return [];
  const inputUrls = new Map(views.map(view=>[view.assetId,view.originalUrl || view.sourceUrl]));
  return multiviewPhotoSources(project).filter(asset=>inputUrls.get(asset.id)!==(asset.originalUrl || asset.url));
}

export function photoModelIsOutdated(project) {
  return Boolean(project.modelKind==='photo' &&
    (project.modelProvenance?.sourceChanged || newMultiviewPhotoInputs(project).length));
}

export function photoModelInputChanged(project) {
  if (project.modelKind !== 'photo' || !project.modelProvenance) return {};
  return {
    modelProvenance: {...project.modelProvenance,dimensionStatus:'pending',sourceChanged:true},
    measured:{},pointNotes:{},renders:{},renderSnapshots:{},
  };
}

export function photoModelUsesAsset(provenance, assetId) {
  return Boolean(assetId && (provenance?.sourceId === assetId ||
    provenance?.views?.some(view=>view.assetId===assetId && view.uses?.length) ||
    Object.values(provenance?.profileSources || {}).some(side => Object.values(side).some(view => view.assetId === assetId))));
}

export function previewPhotoModel(project, source, detected, evidence) {
  const params = photoModelDefaults(project, source);
  const bounds = detected.lensBounds;
  if (!Array.isArray(bounds) || !(bounds[2] > 0) || !(bounds[3] > 0) || !(detected.imageWidth > 0) || !(detected.imageHeight > 0)) {
    throw new Error('照片轮廓比例缺失，请手动描绘或补充正面照片');
  }
  const suggested = suggestPhotoModelDimensions(project, params, detected);
  const created = createPhotoModel(project, source, suggested, 'subject', detected.points, { detected, evidence });
  return {
    ...created,
    modelProvenance: { ...created.modelProvenance, dimensionSource: 'photo-relative-preview', dimensionStatus: 'pending', contourDetection: detected.method },
    photoModelDraft: { sourceId: source.id, sourceUrl: source.url, parameters: created.parameters, contourMode: 'subject', contourPoints: detected.points, detection: detected },
  };
}
