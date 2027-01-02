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

function radialContour(hole, labels, width, height, frameLabels, support = null) {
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
      if (x < 0 || x >= width || y < 0 || y >= height ||
        !(support ? support[y * width + x] : frameLabels[y * width + x] === hole.frame)) break;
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

export function refineDarkEndpieces(pixels, detection, rim) {
  if (!detection.outerContour || !rim || Math.max(...rim)>100) return null;
  const {width,height,data}=pixels;
  const mask=new Uint8Array(width*height);
  fillPolygon(mask,width,height,detection.outerContour.map(([x,y])=>[x*(width-1),(1-y)*(height-1)]));
  const gray=(x,y)=>{
    const index=(y*width+x)*4;
    return data[index+3]<180 ? 255 : data[index]*.213+data[index+1]*.715+data[index+2]*.072;
  };
  const found=detection.lensContours.map((polygon,index)=>{
    const xs=polygon.map(([x])=>x*(width-1)),ys=polygon.map(([,y])=>(1-y)*(height-1));
    const lowX=Math.min(...xs),highX=Math.max(...xs),top=Math.min(...ys),b=Math.max(...ys)-top;
    const span=highX-lowX,direction=index===0?-1:1;
    const edge=direction<0 ? lowX : highX;
    const origin=Math.round(edge-direction*span*.14);
    const limit=Math.max(4,Math.min(width-5,Math.round(edge+direction*span*.34)));
    const rows=[];
    for(let y=Math.round(top+b*.14);y<=top+b*.56;y++) {
      let start=origin;
      while (start!==limit && mask[y*width+start+direction]) start+=direction;
      if (start===limit || !mask[y*width+start] || gray(start,y)>121) continue;
      const background=gray(limit,y);
      if(background<119) continue;
      const threshold=Math.min(114,(background+Math.max(...rim))*.49);
      let end=start, misses=0;
      for (let x=start+direction;x!==limit;x+=direction) {
        if (gray(x,y)>threshold) { if(++misses>=3) break; continue; }
        end=x;
        misses=0;
      }
      if((end-start)*direction>Math.max(1,span*.015)) rows.push({y,start,end});
    }
    // Require a coherent tab on both sides so shadows or a single visible temple do not extend the rim.
    const groups=[];
    for (const row of rows) {
      let current=groups.at(-1);
      if (!current || row.y-current.at(-1).y>2) groups.push(current=[]);
      current.push(row);
    }
    const band=groups.sort((a,b)=>b.length-a.length)[0];
    if (!band || band.length<b*.065) return null;
    return {band,direction,extension:Math.max(...band.map(row=>(row.end-row.start)*direction))/span};
  });
  if (found.some(side=>!side || side.extension<.035) || Math.abs(found[0].extension-found[1].extension)>.16) return null;
  for(const {band,direction} of found) for(const {y,start,end} of band) {
    for(let x=start;x!==end+direction;x+=direction) mask[y*width+x]=1;
  }
  return outsideBoundary(index=>mask[index]===1,width,height);
}

function frameOutline(left, right, contours, frames, width, height, oblique) {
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
  // Endpieces can extend outward beyond the radial rim band near the upper corners.
  // Keep the search close to each hinge so an oblique temple or the turntable is not traced.
  if (!oblique) for (const [hole, direction] of [[left,-1],[right,1]]) {
    const edge = direction<0 ? hole.left : hole.right;
    const inner = Math.max(1, Math.min(width-2, edge-direction*Math.round(hole.width*.18)));
    const outer = Math.max(1, Math.min(width-2, edge+direction*Math.round(hole.width*.19)));
    const bandTop = Math.max(1,hole.top-Math.round(hole.height*.065));
    const bandBottom = hole.top+Math.round(hole.height*.38);
    const cuts = [];
    for (let y = bandTop; y <= bandBottom; y++) {
      let contact = false;
      for (let x = inner; ; x += direction) {
        const index = y * width + x;
        if (mask[index] && frames[index]===hole.frame) contact = true;
        if (contact && frames[index]!==hole.frame) break;
        if (contact && !mask[index]) cuts.push(index);
        if (x === outer) break;
      }
    }
    // Foreground reaching the limit can be a mirror reflection or the far arm.
    const atLimit = cuts.filter(index=>index%width===outer).length;
    if (atLimit<=Math.max(2,(bandBottom-bandTop)*.12)) for (const index of cuts) mask[index]=1;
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
  return { points: lensContours[1], lensContours, outerContour: frameOutline(left, right, contours, frames.labels, width, height, oblique),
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

function contrastMask(pixels, threshold, brighter) {
  const alpha = new Uint8ClampedArray(pixels.width * pixels.height);
  for (let index = 0; index < alpha.length; index++) {
    const offset = index * 4;
    const light = pixels.data[offset] * .2126 + pixels.data[offset + 1] * .7152 + pixels.data[offset + 2] * .0722;
    alpha[index] = pixels.data[offset + 3] >= 100 && (brighter ? light >= threshold : light < threshold) ? 255 : 0;
  }
  return alpha;
}

function boundsNear(first, second) {
  return [first.pairedBounds,first.lensBounds].every((box,index)=>{
    const other = [second.pairedBounds,second.lensBounds][index];
    return Math.abs(box[0]-other[0])<.04 && Math.abs(box[1]-other[1])<.045 &&
      Math.abs(box[2]-other[2])<.06 && Math.abs(box[3]-other[3])<.07;
  });
}

function highKeyRim(pixels, options, previous) {
  const candidates = [];
  for (const threshold of [115,135,155,175]) {
    try {
      const result = lensContourFromMask(contrastMask(pixels,threshold,true),pixels.width,pixels.height,options);
      if (!previous || boundsNear(result,previous)) candidates.push({ ...result, threshold });
    } catch {}
  }
  const accepted = candidates.find(candidate=>candidate.outerContour &&
    candidates.some(other=>other!==candidate && boundsNear(candidate,other)));
  return accepted && {...accepted,method:'paired-light-rim-v1',lensPolarity:'darker-than-rim'};
}

function thinTransparentRim(pixels, options) {
  const {width,height,data} = pixels;
  const pad = Math.max(4,Math.round(Math.max(width,height)*.03));
  const w=width+pad*2,h=height+pad*2;
  const alpha = new Uint8ClampedArray(w*h);
  for (let y=0;y<height;y++) for (let x=0;x<width;x++) {
    if (data[(y*width+x)*4+3]<26) continue;
    const index=(y+pad)*w+x+pad;
    for (let dy=-1;dy<=1;dy++) alpha.fill(255,index+dy*w-1,index+dy*w+2);
  }
  const found=lensContourFromMask(alpha,w,h,options);
  const point=([x,y])=>[(x*(w-1)-pad)/(width-1),(y*(h-1)-pad)/(height-1)];
  const box=([x,y,right,bottom])=>[(x*w-pad)/width,(y*h-pad)/height,right*w/width,bottom*h/height];
  const lenses=found.lensContours.map(lens=>lens.map(point));
  if (lenses.some(lens=>lens.some(([x,y])=>x<=0 || x>=1 || y<=0 || y>=1))) throw new Error(retryMessage);
  const outline=found.outerContour?.map(point);
  return {...found, points:lenses[1],lensContours:lenses,
    outerContour:outline?.every(([x,y])=>x>=0 && x<=1 && y>=0 && y<=1) ? outline : null,
    rimSamples:found.rimSamples.map(point).filter(([x,y])=>x>=0 && x<=1 && y>=0 && y<=1),
    lensBounds:box(found.lensBounds),pairedBounds:box(found.pairedBounds),imageWidth:width,imageHeight:height,
    method:'paired-transparent-rim-v1'};
}

function solidLensPair({data,width,height}, options) {
  // A neutral dark margin is required before interpreting solid reflective lens
  // surfaces independently of a metal rim. This keeps sheets and room photos
  // from being accepted solely for containing two bright objects.
  const border = [];
  for (let x=0;x<width;x+=5) for (const y of [2,height-3]) {
    const offset=(y*width+x)*4, rgb=data.subarray(offset,offset+3);
    if (data[offset+3]>230 && Math.max(...rgb)-Math.min(...rgb)<10) border.push(rgb[1]);
  }
  if (border.length<width*.27) return null;
  border.sort((a,b)=>a-b);
  const background=border[Math.floor(border.length/2)];
  if (background<21 || background>91 || border[Math.floor(border.length*.85)]-border[Math.floor(border.length*.15)]>16) return null;
  const count=width*height, support=new Uint8Array(count);
  const tones=new Uint8Array(count), chroma=new Uint8Array(count), warm=new Uint8Array(count);
  for (let i=0;i<count;i++) {
    const j=i*4,r=data[j],g=data[j+1],b=data[j+2],a=data[j+3];
    const y=.213*r+.715*g+.072*b;
    tones[i]=y;
    chroma[i]=Math.max(r,g,b)-Math.min(r,g,b);
    warm[i]=r>b+14 && r>g+6 ? 1 : 0;
    support[i]=a>120 && (Math.abs(y-background)>15 || chroma[i]>21) ? 1 : 0;
  }
  const matches=[];
  for (const [kind, levels] of [['neutral',[45,66,88]],['warm',[12,18,25]]]) for (const floor of levels) {
    const mask=Uint8Array.from(tones,(value,i)=>kind==='neutral'
      ? Number(value>background+floor && chroma[i]<19)
      : Number(value>background+floor && value<176 && chroma[i]>21 && warm[i]));
    const foreground=components(closeSmallGaps(mask,width,height),width,height,1);
    const shapes=foreground.groups.filter(item=>!item.edge && item.width>width*.11 && item.height>height*.15 &&
      item.area>count*.012 && item.area<count*.29 && item.width/item.height>.6 && item.width/item.height<3 &&
      item.area/(item.width*item.height)>.60);
    for (let i=0;i<shapes.length;i++) for (let j=i+1;j<shapes.length;j++) {
      const [left,right]=[shapes[i],shapes[j]].sort((a,b)=>a.center[0]-b.center[0]);
      const gap=right.left-left.right, span=right.right-left.left;
      const skew=Math.abs(left.center[1]-right.center[1])/Math.max(left.height,right.height);
      if(gap<left.width*.045 || gap>left.width*.88 || span<width*.35 || span>width*.96 ||
        skew>(options.oblique ? .34 : .18) || Math.min(left.area,right.area)/Math.max(left.area,right.area)<.72) continue;
      matches.push({left,right,labels:foreground.labels,kind,score:left.area+right.area});
    }
  }
  if (!matches.length) return null;
  matches.sort((a,b)=>b.score-a.score);
  const best=matches[0];
  if (!matches.slice(1).some(other=>other.kind===best.kind && Math.abs(other.left.center[0]-best.left.center[0])<width*.018 &&
    Math.abs(other.right.center[0]-best.right.center[0])<width*.018 && other.score>best.score*.80)) return null;
  const {left,right,labels,kind}=best;
  const contours=[left,right].map(hole=>radialContour(hole,labels,width,height,null,support));
  const lensContours=contours.map(item=>item.points);
  const start=Math.round(left.right+(right.left-left.right)*.22);
  const end=Math.round(right.left-(right.left-left.right)*.22);
  const low=Math.max(1,Math.min(left.top,right.top)-Math.round(left.height*.16));
  const high=Math.min(height-2,Math.min(left.bottom,right.bottom)-Math.round(left.height*.21));
  const isBridge=i=>tones[i]>Math.max(105,background+52) && chroma[i]>19 && data[i*4]-data[i*4+1]<23;
  const bands=[];
  for (let y=low;y<=high;y++) for (let x=start;x<=end;x++) {
    const i=y*width+x;
    if (!isBridge(i)) continue;
    (bands[y] ||= []).push(i);
  }
  const bridgeRuns=[];
  for (let y=low;y<=high;y++) {
    if ((bands[y]?.length || 0)<(end-start)*.59) continue;
    let run=bridgeRuns.at(-1);
    if (!run || y-run.bottom>3) {
      run={top:y,bottom:y,marks:[],sum:0};
      bridgeRuns.push(run);
    }
    run.bottom=y;
    run.marks.push(...bands[y]);
    run.sum+=bands[y].length*y;
  }
  const bridges=bridgeRuns.filter(row=>row.marks.length>(end-start)*1.5 && row.bottom-row.top<left.height*.16)
    .sort((a,b)=>b.marks.length-a.marks.length).slice(0,2).map(row=>{
    const colors=[[],[],[]];
    for (const i of row.marks) colors.forEach((values,channel)=>values.push(data[i*4+channel]));
    const centerY=row.sum/row.marks.length;
    let path;
    if (centerY<Math.max(left.top,right.top)+left.height*.08) {
      const middleX=Math.round((start+end)/2);
      const search=(direction,endX)=>{
        const points=[];
        let y0=Math.round(centerY), missing=0;
        for(let x=middleX+direction*2; (x-endX)*direction<0; x+=direction*2) {
          const nearby=[];
          for(let y=Math.max(1,y0-4);y<=Math.min(height-2,y0+4);y++) {
            if(isBridge(y*width+x)) nearby.push(y);
          }
          if(!nearby.length) { if(++missing>4) break; continue; }
          missing=0;
          y0=nearby.reduce((sum,y)=>sum+y,0)/nearby.length;
          y0=Math.round(y0);
          if ((x-middleX)%8===0) points.push([x/(width-1),1-y0/(height-1)]);
        }
        return points;
      };
      const lower=search(-1,Math.max(2,left.left-Math.round(left.width*.12)));
      const upper=search(1,Math.min(width-2,right.right+Math.round(right.width*.12)));
      if (lower.length && upper.length && lower.at(-1)[0]<(left.left+left.right)/2/width &&
        upper.at(-1)[0]>(right.left+right.right)/2/width) {
        path=[...lower.reverse(),[middleX/(width-1),1-centerY/(height-1)],...upper];
      }
    }
    return {y:1-centerY/(height-1),height:(row.bottom-row.top+1)/(height-1),path,
      color:'#'+colors.map(values=>{
        values.sort((a,b)=>a-b);
        return Math.round(values[Math.floor(values.length/2)]*.70).toString(16).padStart(2,'0');
      }).join('')};
  });
  return {
    points:lensContours[1],lensContours,outerContour:null,rimSamples:contours.flatMap(item=>item.samplePoints),
    lensBounds:[right.left/width,right.top/height,right.width/width,right.height/height],
    pairedBounds:[left.left/width,Math.min(left.top,right.top)/height,(right.right-left.left+1)/width,
      (Math.max(left.bottom,right.bottom)-Math.min(left.top,right.top)+1)/height],
    imageWidth:width,imageHeight:height,approximate:true,method:'paired-solid-lens-v1',
    rimWidthRatio:.023,bridges,...(kind==='warm' && {lensPolarity:'tinted-surface'}),
  };
}

export function detectLensContourFromPixels(pixels, options = {}) {
  const {width,height}=pixels;
  let transparent = 0;
  for (let index = 3; index < pixels.data.length; index += 4) if (pixels.data[index] < 30) transparent++;
  const cutout = transparent > width * height * .03;
  let reason = retryMessage;
  let detected;
  try {
    const alpha = cutout
      ? Uint8ClampedArray.from({ length: width * height }, (_, index) => pixels.data[index * 4 + 3])
      : backgroundMask(pixels, { tolerance: 24 }).alpha;
    detected = lensContourFromMask(alpha, width, height, options);
    if (detected.outerContour) return detected;
  } catch (error) { reason = error.message; }
  if (reason.includes('多组')) throw new Error(reason);
  if (cutout && !detected) {
    try { return thinTransparentRim(pixels,options); } catch {}
  }
  // An opaque lens in a pale frame may only be enclosed by a bright-material mask.
  // Require agreeing thresholds rather than adopting whichever bright patch appears first.
  const light = highKeyRim(pixels,options,detected);
  if (light) return light;
  const solid = !cutout && solidLensPair(pixels,options);
  if (solid && (!detected || boundsNear(solid,detected))) return solid;
  if (detected) return detected;
  // Reflections may tint the entire transparent lens. Dark rim masks retain its opening.
  for (const threshold of [55, 75, 95, 115, 135, 155]) {
    try {
      return { ...lensContourFromMask(contrastMask(pixels,threshold,false), width, height, options), method: 'paired-lens-rim-v3', threshold };
    } catch (error) {
      if (error.message.includes('多组')) throw error;
    }
  }
  throw new Error(reason===retryMessage || reason.includes('多组') ? reason : retryMessage);
}
