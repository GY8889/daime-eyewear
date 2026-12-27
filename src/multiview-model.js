import {loadImage} from './photo.js';
import {detectLensContourFromPixels} from './lens-contour.js';
import {createPhotoModel,multiviewPhotoSources,photoModelDefaults,suggestPhotoModelDimensions} from './photo-model.js';
import {analyzeTempleView} from './photo-view-tracking.js';

const frontViews=new Set(['front','unassigned','detail','']);
const sideViews=new Set(['left','right','side']);
const reviewOrder={front:0,back:1,top:2,left:3,right:3,side:3,angle:4,unassigned:5,detail:5,'':5};
const maxPhotos=24;
const clamp=(x,min,max)=>Math.max(min,Math.min(max,x));
const average=(a,b,t)=>a+(b-a)*t;
const middle=values=>values.sort((a,b)=>a-b)[Math.floor(values.length/2)];
const box=points=>points.reduce(([left,bottom,right,top],[x,y])=>[
  Math.min(x,left),Math.min(y,bottom),Math.max(x,right),Math.max(y,top),
],[1,1,0,0]);

export {multiviewPhotoSources} from './photo-model.js';

function pixelsFor(image,max) {
  const canvas=document.createElement('canvas');
  const scale=Math.min(1,max/Math.max(image.naturalWidth,image.naturalHeight));
  canvas.width=Math.round(image.naturalWidth*scale);
  canvas.height=Math.round(image.naturalHeight*scale);
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  ctx.drawImage(image,0,0,canvas.width,canvas.height);
  return ctx.getImageData(0,0,canvas.width,canvas.height);
}

function frontScore(detected, asset) {
  const [, , width, height]=detected.pairedBounds;
  const [left,right]=detected.lensContours.map(box);
  const leftWidth=left[2]-left[0],rightWidth=right[2]-right[0];
  const similarity=Math.min(leftWidth,rightWidth)/Math.max(leftWidth,rightWidth);
  return similarity+width*1.1+height*.4 + (detected.outerContour ? .33 : 0) +
    (asset.view==='front' ? 2 : 0) + (asset.main ? .01 : 0);
}

function sampleColors(image, marks) {
  const colors=marks.flatMap(([x,y])=>{
    const px=Math.max(0,Math.min(image.width-1,Math.round(x*(image.width-1))));
    const py=Math.max(0,Math.min(image.height-1,Math.round((1-y)*(image.height-1))));
    const i=(py*image.width+px)*4;
    if(image.data[i+3]<180) return [];
    return [Array.from(image.data.slice(i,i+3))];
  });
  if(colors.length<12) return null;
  return [0,1,2].map(channel=>middle(colors.map(color=>color[channel])));
}

function shapePoint([x,y], [left,bottom,right,top]) {
  return [(x-left)/(right-left),(y-bottom)/(top-bottom)];
}

function nearestSegment([x,y], polygon) {
  let nearest, squared=Infinity;
  for(let index=0;index<polygon.length;index++) {
    const a=polygon[index], b=polygon[(index+1)%polygon.length];
    const dx=b[0]-a[0],dy=b[1]-a[1];
    const length=dx*dx+dy*dy;
    const t=length ? clamp(((x-a[0])*dx+(y-a[1])*dy)/length,0,1) : 0;
    const point=[a[0]+dx*t,a[1]+dy*t];
    const distance=(point[0]-x)**2+(point[1]-y)**2;
    if(distance<squared) { squared=distance; nearest=point; }
  }
  return {point:nearest,error:Math.sqrt(squared)};
}

function blendLens(front,rear,weight) {
  const frontBox=box(front), rearBox=box(rear);
  const target=rear.map(point=>shapePoint(point,rearBox));
  const fits=front.map(point=>nearestSegment(shapePoint(point,frontBox),target));
  if(middle(fits.map(fit=>fit.error))>.064 || fits.filter(fit=>fit.error>.14).length>front.length*.13) return null;
  return front.map(([x,y],index)=>{
    const fit=fits[index];
    const candidate=[average(frontBox[0],frontBox[2],fit.point[0]),average(frontBox[1],frontBox[3],fit.point[1])];
    return [average(x,candidate[0],weight),average(y,candidate[1],weight)];
  });
}

function blendBack(front,rear) {
  const transformed=rear.lensContours.toReversed().map(points=>points.map(([x,y])=>[1-x,y]));
  const [a,b]=front.lensContours.map(box);
  const [c,d]=transformed.map(box);
  const frontGap=(b[0]-a[2])/(b[2]-a[0]);
  const rearGap=(d[0]-c[2])/(d[2]-c[0]);
  if(Math.abs(frontGap-rearGap)>.065) return null;
  const lenses=front.lensContours.map((lens,index)=>blendLens(lens,transformed[index],.17));
  if(lenses.some(result=>!result)) return null;
  return {...front,lensContours:lenses,points:lenses[1]};
}

function colorHex(rgb,factor=1) {
  return '#'+rgb.map(value=>clamp(Math.round(value*factor),0,255).toString(16).padStart(2,'0')).join('');
}

function agreement(base,color) {
  return Math.hypot(...base.map((value,index)=>value-color[index]))<125;
}

function buildLook(base, colors, side, top) {
  const matching=colors.filter(item=>agreement(base,item.color));
  const blend=Math.min(.42,matching.length*.14);
  const rgb=[0,1,2].map(channel=>matching.length ? average(base[channel],middle(matching.map(item=>item.color[channel])),blend) : base[channel]);
  const appearance={frame:colorHex(rgb,.56),lens:'#e0dfdc',opacity:.10};
  if(top?.shaft || side?.shaft) appearance.temple=colorHex(top?.shaft || side.shaft,.50);
  if(side?.tip) appearance.tip=colorHex(side.tip,.60);
  return appearance;
}

function gapFraction(detected) {
  const [left,right]=detected.lensContours.map(box);
  return (right[0]-left[2])/(right[2]-left[0]);
}

function maxRelativeSkew(detected) {
  const [a,b]=detected.lensContours.map(box);
  const aWidth=a[2]-a[0], bWidth=b[2]-b[0];
  return 1-Math.min(aWidth,bWidth)/Math.max(aWidth,bWidth);
}

function stillHere(signal) {
  if(signal?.aborted) throw new DOMException('已取消建模','AbortError');
}

function mergeEvidence(current, view, entry, dimensions) {
  for(const [side, trace] of Object.entries(entry.profiles)) {
    const sideEvidence = (current.profiles[side] ||= {});
    sideEvidence[view] = {...trace,...dimensions};
  }
}

export async function buildMultiviewPreview(project, { frontId, onProgress, parameters, signal } = {}) {
  const assets=multiviewPhotoSources(project)
    .sort((a,b)=>Number(b.id===frontId)-Number(a.id===frontId) || reviewOrder[a.view || '']-reviewOrder[b.view || '']);
  if(!assets.length) throw new Error('请上传同一副眼镜的原图，至少包含清晰正面照');
  const views=assets.map(asset=>({assetId:asset.id,sourceUrl:asset.url,originalUrl:asset.originalUrl || asset.url,
    view:asset.view || 'unassigned',name:asset.name,uses:[],note:''}));
  const evidence={profiles:{}};
  const savedAutoAppearance=project.modelProvenance?.autoAppearance || {};
  const overrides=Object.fromEntries(Object.entries(project.appearance || {}).filter(([key,value])=>savedAutoAppearance[key]!==value));
  const frontal=[], rears=[], angles=[], sideCandidates={Left:[],Right:[]}, overheads=[];
  const seen=new Set();
  for(let index=0;index<Math.min(assets.length,maxPhotos);index++) {
    const asset=assets[index], report=views[index], type=asset.view || '';
    stillHere(signal);
    onProgress?.({done:index,total:Math.min(assets.length,maxPhotos),name:asset.name});
    await new Promise(resolve=>setTimeout(resolve,0));
    stillHere(signal);
    const url=asset.originalUrl || asset.url;
    if(seen.has(url)) { report.note='与本批另一张原图重复'; continue; }
    seen.add(url);
    try {
      const image=await loadImage(url);
      stillHere(signal);
      const dimensions={imageWidth:image.naturalWidth,imageHeight:image.naturalHeight};
      let detected=null;
      const unknown=['','detail','unassigned'].includes(type);
      if(asset.id===frontId || frontViews.has(type) || type==='back' || type==='angle') {
        const raster=pixelsFor(image,640);
        try {
          detected=detectLensContourFromPixels(raster,{oblique:type==='angle'});
          const rim=sampleColors(raster,detected.rimSamples);
          const entry={asset,detected,report,rim,score:frontScore(detected,asset)};
          if(type==='angle') angles.push(entry);
          else if(type==='back' && asset.id!==frontId) rears.push(entry);
          else frontal.push(entry);
        } catch(error) {
          report.note=error.message;
        }
      }
      if(asset.id===frontId || detected || (type!=='top' && !sideViews.has(type) && !unknown)) continue;
      const raster=pixelsFor(image,420);
      const top=type==='top' || unknown ? analyzeTempleView(raster,asset,'top') : null;
      if(top) {
        overheads.push({asset,report,result:top,dimensions,score:top.score+(type==='top' ? 800 : 0)});
        continue;
      }
      const side=sideViews.has(type) || unknown ? analyzeTempleView(raster,asset,type) : null;
      if(side) {
        for(const detectedSide of Object.keys(side.profiles)) sideCandidates[detectedSide].push({
          asset,report,result:side,dimensions,score:side.score+(sideViews.has(type) ? 800 : 0),
        });
        continue;
      }
      report.note='未识别出稳定镜腿轮廓，请补拍展开的清晰全图';
    } catch(error) {
      if(error.name==='AbortError') throw error;
      report.note=error.message;
    }
  }
  views.slice(maxPhotos).forEach(report=>{report.note='超过单批可处理的照片数量，请选择较清晰的 24 张';});
  stillHere(signal);
  onProgress?.({done:Math.min(assets.length,maxPhotos),total:Math.min(assets.length,maxPhotos),name:''});
  const best=frontId ? frontal.find(item=>item.asset.id===frontId) : frontal.sort((a,b)=>b.score-a.score)[0];
  if(!best) throw new Error('本批没有识别到完整正面镜框。请补拍双镜片完整可见的正面照，再生成 3D');
  best.report.inferredView=best.asset.view==='front' ? undefined : 'front';
  best.report.uses.push('左右镜片开口','镜框比例');
  best.report.note='';
  let detected=best.detected;
  const back=rears.sort((a,b)=>b.score-a.score).find(entry=>{
    const merged=blendBack(detected,entry.detected);
    if(!merged) {entry.report.note='与正面轮廓差异较大，需核对是否同一款或重拍';return false;}
    detected=merged;
    return true;
  });
  if(back) {
    back.report.uses.push('校正镜片开口');
    back.report.note='背面反向配准后，按较低权重修正左右开口';
  }
  const colorViews=[];
  if(back?.rim) colorViews.push({color:back.rim});
  for(const item of angles) {
    if(Math.abs(gapFraction(item.detected)-gapFraction(best.detected))>.09 || maxRelativeSkew(item.detected)>.43) {
      item.report.note='斜视开口差异较大，未采样'; continue;
    }
    if(item.rim && best.rim && agreement(best.rim,item.rim) && !overrides.frame) {
      colorViews.push({color:item.rim});
      item.report.uses.push('镜框色泽');
      item.report.note='从斜照的镜圈像素取色，深度仍以侧俯照和尺寸为准';
    }
  }
  const frontExtras=frontal.filter(item=>item!==best);
  for(const item of frontExtras) {
    const checked=blendBack(best.detected,{...item.detected,
      lensContours:item.detected.lensContours.toReversed().map(lens=>lens.map(([x,y])=>[1-x,y])),
    });
    if(checked) item.report.uses.push('对照正面开口');
  }
  const top=overheads.sort((a,b)=>b.score-a.score)[0];
  if(top) {
    mergeEvidence(evidence,'top',top.result,top.dimensions);
    top.report.inferredView=top.asset.view==='top' ? undefined : 'top';
    top.report.uses.push('双侧镜腿内收');
    if(Object.values(evidence.profiles).some(profile=>profile.top?.sections?.length>=3)) top.report.uses.push('镜腿投影宽度');
    top.report.note='';
  }
  const selectedSides=[];
  for(const [key,label] of [['Left','左'],['Right','右']]) {
    const side=sideCandidates[key].sort((a,b)=>b.score-a.score).find(item=>!selectedSides.some(used=>used.asset.id===item.asset.id));
    if(!side) continue;
    mergeEvidence(evidence,'side',side.result,side.dimensions);
    side.report.inferredView=sideViews.has(side.asset.view) ? undefined : key.toLowerCase();
    side.report.uses.push(label+'镜腿弯折');
    if(evidence.profiles[key].side?.sections?.length>=3) side.report.uses.push(label+'镜腿投影高度');
    side.report.note='';
    selectedSides.push(side);
  }
  for(const report of views) {
    if(!report.uses.length && !report.note) report.note='已读入原图，当前使用同视角更清晰的照片';
  }
  const dimensions=suggestPhotoModelDimensions(project,photoModelDefaults(project,best.asset),detected);
  let model;
  const selectedParameters={...dimensions,...parameters};
  if(top?.result.wrapRatio && parameters?.wrap==null && !(selectedParameters.wrap>0)) {
    selectedParameters.wrap=Number((top.result.wrapRatio*selectedParameters.temple).toFixed(2));
    top.report.uses.push('前框弧深估计');
  }
  try {
    model=createPhotoModel(project,best.asset,selectedParameters,'subject',detected.points,{detected,evidence});
  } catch(error) {
    if(!back) throw error;
    detected=best.detected;
    back.report.uses=[];
    back.report.note='背面对照导致轮廓冲突，保留正面形状';
    model=createPhotoModel(project,best.asset,selectedParameters,'subject',detected.points,{detected,evidence});
  }
  if(model.parameters.frontGeometry?.outline) best.report.uses.push('镜框外沿与中梁');
  const coverage=Object.fromEntries(['Left','Right'].map(key=>[key,{
    side:!!evidence.profiles[key]?.side,top:!!evidence.profiles[key]?.top,
  }]));
  const fullProfile=!!top && selectedSides.length===2;
  const autoAppearance=buildLook(best.rim || [56,56,56],colorViews,
    selectedSides.sort((a,b)=>b.score-a.score)[0]?.result,top?.result);
  const provenance={...model.modelProvenance,methodVersion:'photo-multiview-v1',dimensionSource:'photo-relative-preview',
    dimensionStatus:'pending',contourDetection:detected.method,views,
    autoAppearance,
    quality:{coverage,backAligned:!!back?.report.uses.includes('校正镜片开口'),frontOutline:!!model.parameters.frontGeometry?.outline,fullProfile},
  };
  return {
    ...model, modelProvenance:provenance,photoGeometryEvidence:evidence,
    appearance:{...autoAppearance,...overrides},
    photoModelDraft:{sourceId:best.asset.id,sourceUrl:best.asset.url,parameters:model.parameters,contourMode:'subject',
      contourPoints:detected.points,detection:detected},
  };
}
