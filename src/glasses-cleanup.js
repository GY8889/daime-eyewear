import {imageCanvas} from './photo.js';
import {maskBounds,glassesCleanupMethod} from './subject-photo.js';
import {detectLensContour} from './lens-contour.js';

const cleanupFailure = '未能可靠区分眼镜和背景。请换一张眼镜完整清晰、与背景有反差的原图。';

function contrastPixels({data,width,height}, {pairedBounds} = {}) {
  const span = Math.min(width,height);
  const gray = new Float32Array(width*height);
  const integral = new Float32Array((width+1)*(height+1));
  const stride = width+1;
  let alphaPixels = 0;
  for (let y = 0; y < height; y++) {
    let sum = 0;
    for (let x = 0; x < width; x++) {
      const index = y*width+x, offset = index*4;
      if (data[offset+3]<30) alphaPixels++;
      const value = data[offset]*.2126+data[offset+1]*.7152+data[offset+2]*.0722;
      gray[index] = value;
      sum += value;
      integral[(y+1)*stride+x+1] = integral[y*stride+x+1]+sum;
    }
  }
  if (alphaPixels > width*height*.05) return { existingAlpha:Uint8ClampedArray.from(gray,(_,i)=>data[4*i+3]) };

  const radius = Math.max(4,Math.round(span*.021)), sample = Math.max(2,Math.round(span*.012));
  const offsets = [sample,sample*width,sample*(width+1),sample*(width-1)];
  const leftMargin = Math.max(sample,Math.round(width*(pairedBounds?.[0]<.095 ? .018 : .055)));
  const rightMargin = Math.max(sample,Math.round(width*(pairedBounds?.[0]+pairedBounds?.[2]>.905 ? .018 : .055)));
  const topMargin = Math.max(sample,Math.round(height*(pairedBounds?.[1]<.12 ? .023 : .08)));
  const bottomMargin = Math.max(sample,Math.round(height*(pairedBounds?.[1]+pairedBounds?.[3]>.84 ? .023 : .08)));
  const candidate = new Uint8Array(gray.length);
  for (let y=topMargin;y<height-bottomMargin;y++) for (let x=leftMargin;x<width-rightMargin;x++) {
    const index = y*width+x;
    const value = gray[index];
    const [l,t,r,b] = [Math.max(0,x-radius),Math.max(0,y-radius),Math.min(width,x+radius+1),Math.min(height,y+radius+1)];
    const average = (integral[b*stride+r]-integral[t*stride+r]-integral[b*stride+l]+integral[t*stride+l]) / ((r-l)*(b-t));
    const signedContrast = average-value;
    const darkThreshold = Math.min(18,Math.max(8,(value-100)/5));
    if (data[index*4+3]<110) continue;
    // Thin eyewear edges have contrast on both sides. A turntable edge is typically a one-sided light step.
    if (signedContrast>darkThreshold && (value<90 || offsets.some(offset=>Math.min(gray[index+offset],gray[index-offset])-value>8))) {
      candidate[index] = 1;
    } else if (signedContrast<-17 && offsets.some(offset=>value-Math.max(gray[index+offset],gray[index-offset])>16)) {
      candidate[index] = 2;
    }
  }
  return {candidate,gray};
}

function closeFineGaps(candidate,width,height,polarity) {
  const spread = new Uint8Array(candidate.length);
  const result = new Uint8Array(candidate.length);
  for (let y=1;y<height-1;y++) for (let x=1;x<width-1;x++) {
    const index = y*width+x;
    if (candidate[index]===polarity) spread[index] = spread[index-1] = spread[index+1] =
      spread[index-width] = spread[index+width] = spread[index-width-1] = spread[index-width+1] =
      spread[index+width-1] = spread[index+width+1] = 1;
  }
  for (let y=2;y<height-2;y++) for (let x=2;x<width-2;x++) {
    const index = y*width+x;
    result[index] = spread[index] && spread[index-1] && spread[index+1] &&
      spread[index-width] && spread[index+width] && spread[index-width-1] && spread[index-width+1] &&
      spread[index+width-1] && spread[index+width+1];
  }
  return result;
}

function contrastRegions(binary,width,height) {
  const labels = new Int32Array(binary.length), queue = new Int32Array(binary.length);
  const regions = [];
  for (let start=0;start<binary.length;start++) {
    if (!binary[start] || labels[start]) continue;
    const label = regions.length+1;
    let count = 1, visited = 0, xTotal = 0, yTotal = 0;
    let left = width, top = height, right = 0, bottom = 0;
    queue[0] = start;
    labels[start] = label;
    while (visited<count) {
      const index = queue[visited++], x = index%width, y = Math.floor(index/width);
      xTotal += x;
      yTotal += y;
      left = Math.min(left,x); top = Math.min(top,y); right = Math.max(right,x); bottom = Math.max(bottom,y);
      for (let dy=-1;dy<=1;dy++) for (let dx=-1;dx<=1;dx++) {
        const neighbor = index+dy*width+dx;
        if (binary[neighbor] && !labels[neighbor]) {
          labels[neighbor] = label;
          queue[count++] = neighbor;
        }
      }
    }
    regions.push({label,count,left,top,right,bottom,width:right-left+1,height:bottom-top+1,x:xTotal/count,y:yTotal/count});
  }
  return {labels,regions};
}

function eyewearRegion(regions,width,height,view,pairedBounds) {
  const dimension = Math.min(width,height);
  const center = pairedBounds ? [pairedBounds[0]+pairedBounds[2]/2,pairedBounds[1]+pairedBounds[3]/2] : [.5,.53];
  const overhead = view==='top' || view==='back';
  const score = region => {
    const distance = Math.abs(region.x/width-center[0])*1.45 + Math.abs(region.y/height-center[1])*1.1;
    return region.count**.7*Math.max(.08,1-distance);
  };
  return regions.filter(region=>region.count > Math.max(14,dimension*.24) && region.count < dimension*dimension*.18 &&
    region.width>width*.17 && region.height>height*.045 &&
    !(region.width>width*.57 && region.height<height*.055) &&
    !(region.height>height*.44 && (region.x<width*.13 || region.x>width*.87)) &&
    !(region.top<height*.1 && region.height>height*.35) &&
    (overhead || region.y<height*.77))
    .sort((first,second)=>score(second)-score(first))[0];
}

function polygonMask(polygon,width,height) {
  const mask = new Uint8Array(width*height);
  const points = polygon.map(([x,y])=>[x*width,(1-y)*height]);
  const top = Math.max(0,Math.ceil(Math.min(...points.map(([,y])=>y))));
  const bottom = Math.min(height,Math.ceil(Math.max(...points.map(([,y])=>y))));
  for (let y=top;y<bottom;y++) {
    const xValues = [];
    for (let i=0;i<points.length;i++) {
      const [x1,y1] = points[i], [x2,y2] = points[(i+1)%points.length];
      if ((y1>y)!==(y2>y)) xValues.push(x1+(x2-x1)*(y-y1)/(y2-y1));
    }
    xValues.sort((a,b)=>a-b);
    for (let i=0;i+1<xValues.length;i+=2) mask.fill(1,y*width+Math.max(0,Math.ceil(xValues[i])),y*width+Math.min(width,Math.ceil(xValues[i+1])));
  }
  return mask;
}

function refineFront(alpha,gray,width,height,detection) {
  if (!detection?.outerContour?.length || detection.lensContours?.length!==2) return;
  const frame = polygonMask(detection.outerContour,width,height);
  const lenses = detection.lensContours.map(polygon=>polygonMask(polygon,width,height));
  const pad = Math.max(1,Math.round(width*.004));
  const neighbours = [0,-pad,pad,-pad*width,pad*width];
  const [lensX,lensY,lensWidth,lensHeight] = detection.pairedBounds;
  const hingeTop = (lensY-.15*lensHeight)*height, hingeBottom = (lensY+.41*lensHeight)*height;
  const endLeft = lensX*width, endRight = (lensX+lensWidth)*width;
  const allowedEndExtension = width*lensWidth*.12;
  for (let i=0;i<alpha.length;i++) {
    const x=i%width, y=Math.floor(i/width);
    const nearHinge = y>=hingeTop && y<=hingeBottom &&
      ((x>=endLeft-allowedEndExtension && x<endLeft+pad) || (x<=endRight+allowedEndExtension && x>endRight-pad));
    const silhouette = frame[i] || neighbours.some(offset=>frame[i+offset]);
    if (alpha[i] && !(silhouette || (nearHinge && gray[i]<115))) alpha[i] = 0;
    if (alpha[i]<230 && gray[i]<96 && (nearHinge || frame[i]) && !lenses.some(opening=>opening[i])) alpha[i] = 240;
  }
  for (const opening of lenses) {
    let intensity = 0, count = 0;
    for (let i=0;i<opening.length;i++) if (opening[i]) {intensity+=gray[i];count++;}
    const average = intensity/(count || 1);
    const clearThreshold = average-Math.max(17,.20*average);
    for (let i=0;i<alpha.length;i++) {
      if (!opening[i] || alpha[i]===0 || average<112) continue;
      if (gray[i]>clearThreshold && neighbours.every(offset=>opening[i+offset])) alpha[i] = 0;
    }
  }
}

export function eyewearMask({data,width,height}, {view,detection} = {}) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width<32 || height<32 || data?.length!==width*height*4) {
    throw new Error(cleanupFailure);
  }
  const pairedBounds = detection?.pairedBounds;
  const {candidate,gray,existingAlpha} = contrastPixels({data,width,height},{pairedBounds});
  if (existingAlpha) return {alpha:existingAlpha,...maskBounds(existingAlpha,width,height)};
  let segments = contrastRegions(closeFineGaps(candidate,width,height,1),width,height);
  let primary = eyewearRegion(segments.regions,width,height,view,pairedBounds);
  if (!primary) {
    segments = contrastRegions(closeFineGaps(candidate,width,height,2),width,height);
    primary = eyewearRegion(segments.regions,width,height,view,pairedBounds);
  }
  if (!primary) throw new Error(cleanupFailure);
  const {labels,regions} = segments;

  // Retain detached temple glints inside the recognized outline. Exclude separate
  // floor/grid and platform regions, even when they are nearer to the camera.
  const dimension = Math.min(width,height), margin = Math.max(2,Math.round(dimension*.008));
  const related = regions.filter(region=>region.label!==primary.label &&
    region.count > primary.count*.014 && region.width < primary.width*.48 &&
    (region.width>primary.width*.095 || region.height>primary.height*.31) &&
    region.left>=primary.left-margin && region.top>=primary.top-margin &&
    region.right<=primary.right+margin && region.bottom<=primary.bottom+margin &&
    (region.width<region.height*4 || region.height>dimension*.017));
  const keep = new Set([primary.label,...related.map(region=>region.label)]);
  const alpha = new Uint8ClampedArray(width*height);
  for (let index=0;index<labels.length;index++) if (keep.has(labels[index])) alpha[index]=candidate[index]===2 ? 225 : 255;
  if (view==='front' || view==='unassigned') refineFront(alpha,gray,width,height,detection);

  // A dark lens interior can occlude detail. Keep such sheltered pixels, while
  // leaving clear lens openings and the background seen through them transparent.
  const limit = pairedBounds && view!=='top' && (primary.bottom-primary.top)>height*.095;
  if (limit) {
    const [left,top,wide,tall] = pairedBounds;
    const [start,end] = [Math.max(primary.left,Math.floor(left*width)),Math.min(primary.right,Math.ceil((left+wide)*width))];
    const maxGap = Math.min(primary.width*.56,wide*width*.55);
    for (let y=Math.max(1,Math.round((top+.08*tall)*height));y<Math.min(height-1,Math.round((top+.92*tall)*height));y++) {
      let since = -1;
      for (let x=start;x<=end;x++) {
        const i = y*width+x;
        if (!alpha[i]) continue;
        if (since>=0 && x-since>1 && x-since<maxGap) {
          let dark = 0;
          for (let j=since+1;j<x;j++) if (gray[y*width+j] < 98) dark++;
          if (dark>=(x-since-1)*.92) alpha.fill(220,y*width+since+1,i);
        }
        since=x;
      }
    }
  }
  return {alpha,...maskBounds(alpha,width,height)};
}

export async function extractGlassesPhoto(url, {view,maxSize = 1800} = {}) {
  const source = await imageCanvas(url,maxSize);
  const screen = document.createElement('canvas');
  const ratio = Math.min(1,760/Math.max(source.width,source.height));
  screen.width = Math.max(1,Math.round(source.width*ratio));
  screen.height = Math.max(1,Math.round(source.height*ratio));
  const low = screen.getContext('2d',{willReadFrequently:true});
  low.drawImage(source,0,0,screen.width,screen.height);
  const pixels = low.getImageData(0,0,screen.width,screen.height);
  let detection;
  if (['front','back','angle','unassigned'].includes(view)) {
    detection = await detectLensContour(url).catch(()=>null);
  }
  const result = eyewearMask(pixels,{view,detection});
  const layer = low.createImageData(screen.width,screen.height);
  for (let i=0;i<result.alpha.length;i++) layer.data[i*4+3] = result.alpha[i];
  low.putImageData(layer,0,0);
  const output = document.createElement('canvas');
  output.width = source.width;
  output.height = source.height;
  const context = output.getContext('2d');
  context.drawImage(source,0,0);
  context.globalCompositeOperation = 'destination-in';
  context.drawImage(screen,0,0,source.width,source.height);
  return {canvas:output,bounds:result.bounds,visibleFraction:result.visibleFraction,
    imageWidth:source.width,imageHeight:source.height,methodVersion:glassesCleanupMethod};
}
