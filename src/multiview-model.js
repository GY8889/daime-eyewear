import {loadImage} from './photo.js';
import {detectLensContourFromPixels,refineDarkEndpieces} from './lens-contour.js';
import {createPhotoModel,multiviewPhotoSources,newMultiviewPhotoInputs,photoModelDefaults,suggestPhotoModelDimensions,validPhotoEvidence} from './photo-model.js';
import {analyzeObliqueTemple,analyzeTempleView} from './photo-view-tracking.js';
import {frontDetailHint,photoModelDetails} from './photo-model-details.js';
import {photoViewForAnalysis} from './photo-views.js';

const frontViews=new Set(['front','unassigned','detail','']);
const sideViews=new Set(['left','right','side']);
const reviewOrder={front:0,back:1,top:2,left:3,right:3,side:3,angle:4,unassigned:5,detail:5,'':5};
const maxPhotos=24;
const faceFields=['frontOutline','leftLens','rightLens'];
const clamp=(x,min,max)=>Math.max(min,Math.min(max,x));
const average=(a,b,t)=>a+(b-a)*t;
const middle=values=>values.sort((a,b)=>a-b)[Math.floor(values.length/2)];
const box=points=>points.reduce(([left,bottom,right,top],[x,y])=>[
  Math.min(x,left),Math.min(y,bottom),Math.max(x,right),Math.max(y,top),
],[1,1,0,0]);

export {multiviewPhotoSources} from './photo-model.js';

function pixelsFor(image,max,rotation=0) {
  const canvas=document.createElement('canvas');
  const scale=Math.min(1,max/Math.max(image.naturalWidth,image.naturalHeight));
  canvas.width=Math.round(image.naturalWidth*scale);
  canvas.height=Math.round(image.naturalHeight*scale);
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  if (rotation) {
    ctx.translate(canvas.width/2,canvas.height/2);
    ctx.rotate(rotation*Math.PI/180);
  }
  ctx.drawImage(image,rotation ? -canvas.width/2 : 0,rotation ? -canvas.height/2 : 0,canvas.width,canvas.height);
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

const brightness=([r,g,b])=>r*.213+g*.715+b*.072;

function lensAppearance(raster, detection, rim) {
  const evidence=detection.lensContours.map(lens=>{
    const [left,bottom,right,top]=box(lens);
    const width=right-left,height=top-bottom;
    const inside=[], outside=[];
    for (const x of [.32,.42,.5,.58,.68]) {
      for (const y of [.37,.45,.54,.63]) inside.push([left+width*x,bottom+height*y]);
      for (const y of [1.18,1.27,-.20]) {
        const pointY=bottom+height*y;
        if (pointY>.01 && pointY<.99) outside.push([left+width*x,pointY]);
      }
    }
    return {inside:sampleColors(raster,inside),outside:sampleColors(raster,outside)};
  });
  if (evidence.some(item=>!item.inside)) return null;
  const surface=evidence.map(item=>brightness(item.inside));
  const balance=Math.abs(surface[0]-surface[1]);
  const darkerThanOutside=evidence.every(item=>item.outside && brightness(item.outside)-brightness(item.inside)>37);
  const darkRimEvidence=detection.lensPolarity==='darker-than-rim' && rim &&
    surface.every(value=>value<145 && brightness(rim)-value>36);
  const coloredLens=detection.lensPolarity==='tinted-surface' && surface.every(value=>value<175);
  if (balance>35 || !(darkRimEvidence || darkerThanOutside || coloredLens)) return null;
  return { lens:colorHex(evidence[0].inside.map((channel,i)=>(channel+evidence[1].inside[i])/2),.74),
    opacity:surface.every(value=>value<105) ? .76 : .62 };
}

function buildLook(base, colors, side, top, tint, oblique) {
  const matching=colors.filter(item=>agreement(base,item.color));
  const blend=Math.min(.42,matching.length*.14);
  const rgb=[0,1,2].map(channel=>matching.length ? average(base[channel],middle(matching.map(item=>item.color[channel])),blend) : base[channel]);
  const adjustment=brightness(rgb)>178 ? .74 : .56;
  const appearance={frame:colorHex(rgb,adjustment),lens:'#e0dfdc',opacity:.10,...tint};
  const shaft=oblique?.shaft || top?.shaft || side?.shaft;
  const tip=top?.tip || side?.tip;
  if(shaft) appearance.temple=colorHex(shaft,oblique?.shaft ? .78 : .50);
  if(oblique?.shaft && shaft[0]>shaft[2]+27 && brightness(shaft)>86) appearance.templeMetal=true;
  if(tip) appearance.tip=colorHex(tip,.63);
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

function residualRoll(detected) {
  const [left,right]=detected.lensContours.map(box);
  const dx=(right[0]+right[2]-left[0]-left[2])*detected.imageWidth;
  const dy=(right[1]+right[3]-left[1]-left[3])*detected.imageHeight;
  return -Math.atan2(dy,dx)*180/Math.PI;
}

function sameProjectedContour(first, second, width, height, limit) {
  const pixels = points=>points.map(([x,y])=>[x*width,y*height]);
  const a=pixels(first),b=pixels(second);
  for (const [source,target] of [[a,b],[b,a]]) {
    const distances=source.map(point=>nearestSegment(point,target).error).sort((x,y)=>x-y);
    if (distances[Math.floor(distances.length*.90)]>limit) return false;
  }
  return true;
}

async function refineFront(entry, signal) {
  const coarse=entry.detected;
  const image=await loadImage(entry.asset.originalUrl || entry.asset.url);
  stillHere(signal);
  if (Math.max(image.naturalWidth,image.naturalHeight)<=Math.max(coarse.imageWidth,coarse.imageHeight)*1.2) return null;
  const raster=pixelsFor(image,1024,coarse.rotation);
  try {
    const fine=detectLensContourFromPixels(raster);
    const width=coarse.imageWidth,height=coarse.imageHeight;
    const [, , span]=coarse.pairedBounds;
    const limit=Math.max(2.1,span*width*.018);
    if (!fine.lensContours.every((lens,index)=>sameProjectedContour(lens,coarse.lensContours[index],width,height,limit))) return null;
    if (coarse.outerContour && (!fine.outerContour || !sameProjectedContour(coarse.outerContour,fine.outerContour,width,height,limit*1.4))) return null;
    const extended=refineDarkEndpieces(raster,fine,entry.rim);
    return {...fine,rotation:coarse.rotation,...(extended && {outerContour:extended,endpiecesRefined:true})};
  } catch {
    return null;
  }
}

function stillHere(signal) {
  if(signal?.aborted) throw new DOMException('已取消建模','AbortError');
}

function savedCorrections(project, assets) {
  const previous=project.photoGeometryEvidence;
  const matches=record=>validPhotoEvidence(project,record) && assets.some(asset=>asset.id===record.assetId);
  const evidence={profiles:{}};
  for(const field of faceFields) {
    if(matches(previous?.[field])) evidence[field]=previous[field];
  }
  for(const side of ['Left','Right']) {
    for(const view of ['side','top']) {
      const record=previous?.profiles?.[side]?.[view];
      // Older automatic tracks always include sampled width or height sections, even when empty.
      if(matches(record) && (record.origin==='manual' || (!record.origin && !Object.hasOwn(record,'sections')))) {
        (evidence.profiles[side] ||= {})[view]=record;
      }
    }
  }
  return evidence;
}

function frontCorrections(evidence, asset, detected) {
  const matching=Object.fromEntries(faceFields.filter(field=>evidence[field]?.assetId===asset.id).map(field=>[field,evidence[field]]));
  if(!detected?.rotation) return matching;
  const {imageWidth:width,imageHeight:height}=detected;
  const angle=detected.rotation*Math.PI/180;
  const cos=Math.cos(angle), sin=Math.sin(angle);
  // The editor saves fractions of the unrotated photo. Retry detection can rotate its raster.
  return Object.fromEntries(Object.entries(matching).map(([field,record])=>[field,{...record,points:record.points.map(([x,y])=>[
    .5 + (x-.5)*cos + (y-.5)*height/width*sin,
    .5 - (x-.5)*width/height*sin + (y-.5)*cos,
  ])}]));
}

function mergeEvidence(current, view, entry, dimensions) {
  const applied=[];
  for(const [side, trace] of Object.entries(entry.profiles)) {
    const sideEvidence = (current.profiles[side] ||= {});
    if(sideEvidence[view]) continue;
    sideEvidence[view] = {...trace,...dimensions,origin:'automatic'};
    applied.push(side);
  }
  return applied;
}

async function recoverObliqueBend(angles,evidence,signal) {
  const needed=['Left','Right'].filter(side=>evidence.profiles[side]?.top && !evidence.profiles[side]?.side);
  if (!needed.length) return [];
  const estimated=[];
  for (const entry of angles.slice(0,6)) {
    stillHere(signal);
    try {
      const image=await loadImage(entry.asset.originalUrl || entry.asset.url);
      stillHere(signal);
      const main=analyzeObliqueTemple(pixelsFor(image,640),entry.detected.lensContours);
      if (!main || !needed.includes(main.side)) continue;
      const check=analyzeObliqueTemple(pixelsFor(image,420),entry.detected.lensContours);
      if (!check || check.side!==main.side || Math.abs(main.drop-check.drop)>.13) continue;
      estimated.push({entry,...main,drop:(main.drop+check.drop)/2});
    } catch(error) {
      if (error.name==='AbortError') throw error;
    }
  }
  const used=[];
  for (const side of needed) {
    const candidates=estimated.filter(item=>item.side===side).sort((a,b)=>b.score-a.score);
    if (!candidates.length || candidates.some(item=>Math.abs(item.drop-candidates[0].drop)>.18)) continue;
    const best=candidates[0];
    const {asset,report}=best.entry;
    evidence.profiles[side].side={origin:'oblique',assetId:asset.id,sourceUrl:asset.url,
      originalUrl:asset.originalUrl || asset.url,dropToLensHeight:middle(candidates.map(item=>item.drop))};
    report.uses.push((side==='Right'?'右':'左')+'镜腿尾端下弯 · 斜视估算');
    report.note='与俯视镜腿路径合用，侧面高度仍需侧照或实测复核';
    used.push(best);
  }
  return used;
}

export async function buildMultiviewPreview(project, { frontId, onProgress, parameters, signal } = {}) {
  const unprocessed=new Set(newMultiviewPhotoInputs(project).map(asset=>asset.id));
  const inputTime=asset=>asset.modelInputAt || Number(unprocessed.has(asset.id));
  const newerInput=(a,b)=>inputTime(b.asset)-inputTime(a.asset);
  const assets=multiviewPhotoSources(project)
    .sort((a,b)=>Number(b.id===frontId)-Number(a.id===frontId) || inputTime(b)-inputTime(a) ||
      reviewOrder[photoViewForAnalysis(a)]-reviewOrder[photoViewForAnalysis(b)]);
  if(!assets.length) throw new Error('请上传同一副眼镜的原图，至少包含清晰正面照');
  const latestFrontInput=Math.max(0,...assets.filter(asset=>photoViewForAnalysis(asset)==='front').map(inputTime));
  const eligibleFront=asset=>frontId ? asset.id===frontId : inputTime(asset)>=latestFrontInput;
  const views=assets.map(asset=>({assetId:asset.id,sourceUrl:asset.url,originalUrl:asset.originalUrl || asset.url,
    view:asset.view || 'unassigned',name:asset.name,uses:[],note:''}));
  const evidence=savedCorrections(project,assets);
  const hasFaceCorrection=asset=>faceFields.some(field=>evidence[field]?.assetId===asset.id);
  const savedAutoAppearance=project.modelProvenance?.autoAppearance || {};
  const overrides=Object.fromEntries(Object.entries(project.appearance || {}).filter(([key,value])=>savedAutoAppearance[key]!==value));
  const frontal=[], rears=[], angles=[], sideCandidates={Left:[],Right:[]}, overheads=[], retryFronts=[];
  const seen=new Set();
  for(let index=0;index<Math.min(assets.length,maxPhotos);index++) {
    const asset=assets[index], report=views[index], type=asset.id===frontId ? 'front' : photoViewForAnalysis(asset);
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
          const entry={asset,detected,report,rim,score:frontScore(detected,asset),tint:lensAppearance(raster,detected,rim),
            nose:type==='back' || type==='angle' ? null : frontDetailHint(raster,detected)};
          if(type==='angle') angles.push(entry);
          else if(type==='back' && asset.id!==frontId) rears.push(entry);
          else frontal.push(entry);
        } catch(error) {
          const {leftLens,rightLens}=frontCorrections(evidence,asset);
          if((asset.id===frontId || frontViews.has(type)) && leftLens && rightLens) {
            detected={method:'reviewed-lens-contours',lensContours:[leftLens.points,rightLens.points],points:rightLens.points,
              imageWidth:raster.width,imageHeight:raster.height};
            frontal.push({asset,detected,report,score:0});
          } else {
            report.note=error.message;
            if ((asset.id===frontId || unknown || type==='front') && !error.message.includes('多组')) retryFronts.push({asset,report,url});
            if (asset.id!==frontId && (type==='' || type==='unassigned') && !error.message.includes('多组')) {
              try {
                const angled=detectLensContourFromPixels(raster,{oblique:true});
                const skew=maxRelativeSkew(angled);
                if (skew>=.14 && skew<=.43) {
                  detected=angled;
                  angles.push({asset,detected,report,rim:sampleColors(raster,detected.rimSamples)});
                  report.inferredView='angle';
                  report.note='';
                }
              } catch {}
            }
          }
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
  if (!frontal.some(({asset})=>eligibleFront(asset))) {
    for (const {asset,report,url} of retryFronts.filter(({asset})=>eligibleFront(asset)).slice(0,5)) {
      stillHere(signal);
      let image;
      try { image=await loadImage(url); } catch { continue; }
      for (const rotation of [-8,8,-14,14]) {
        await new Promise(resolve=>setTimeout(resolve,0));
        stillHere(signal);
        try {
          const raster=pixelsFor(image,640,rotation);
          const detected={...detectLensContourFromPixels(raster),rotation};
          const rim=sampleColors(raster,detected.rimSamples);
          frontal.push({asset,detected,report,rim,score:frontScore(detected,asset)-Math.abs(residualRoll(detected))*.09,
            tint:lensAppearance(raster,detected,rim),nose:frontDetailHint(raster,detected)});
        } catch {}
      }
      if (frontal.some(item=>item.asset===asset)) break;
    }
  }
  views.slice(maxPhotos).forEach(report=>{report.note='超过单批可处理的照片数量，请选择较清晰的 24 张';});
  stillHere(signal);
  onProgress?.({done:Math.min(assets.length,maxPhotos),total:Math.min(assets.length,maxPhotos),name:''});
  const best=frontal.filter(({asset})=>eligibleFront(asset)).sort((a,b)=>
    newerInput(a,b) || Number(hasFaceCorrection(b.asset))-Number(hasFaceCorrection(a.asset)) || b.score-a.score)[0];
  if (!best && latestFrontInput && !frontId) throw new Error('最新的正面照片未识别出两侧镜片开口。请核对照片角度，或替换为清晰正面照后重试。');
  if(!best) throw new Error('没能识别到两侧镜片开口。请在「核对照片角度」确认正面照；轮廓被遮挡或不清楚时再补拍。');
  best.report.inferredView=best.asset.view==='front' ? undefined : 'front';
  best.report.uses.push('左右镜片开口','镜框比例');
  best.report.note=best.detected.rotation ? '已校正拍摄时的画面倾斜' : best.asset.view==='angle' ? '根据双侧镜片轮廓重新识别为正面' : '';
  const reviewed=frontCorrections(evidence,best.asset,best.detected);
  const manualLens=Boolean(reviewed.leftLens || reviewed.rightLens);
  let finer=null;
  if (!Object.keys(reviewed).length && best.detected.pairedBounds) {
    try { finer=await refineFront(best,signal); }
    catch(error) { if(error.name==='AbortError') throw error; }
  }
  let detected=finer || best.detected;
  const back=rears.sort((a,b)=>newerInput(a,b) || b.score-a.score).find(entry=>{
    const merged=blendBack(detected,entry.detected);
    if(!merged) {entry.report.note='与正面轮廓差异较大，需核对是否同一款或重拍';return false;}
    if(!manualLens) detected=merged;
    return true;
  });
  if(back) {
    back.report.uses.push(manualLens ? '对照已描点开口' : '校正镜片开口');
    back.report.note=manualLens ? '正面开口已保存描点，背面仅供对照' : '背面反向配准后，按较低权重修正左右开口';
  }
  const colorViews=[], matchingAngles=[];
  if(back?.rim) colorViews.push({color:back.rim});
  for(const item of angles) {
    if(Math.abs(gapFraction(item.detected)-gapFraction(best.detected))>.09 || maxRelativeSkew(item.detected)>.43) {
      item.report.note='斜视开口差异较大，未采样'; continue;
    }
    matchingAngles.push(item);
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
  const top=overheads.sort((a,b)=>newerInput(a,b) || b.score-a.score)[0];
  if(top) {
    const applied=mergeEvidence(evidence,'top',top.result,top.dimensions);
    if(applied.length) {
      top.report.inferredView=top.asset.view==='top' ? undefined : 'top';
      top.report.uses.push(applied.length===2 ? '双侧镜腿内收' : (applied[0]==='Left'?'左':'右')+'镜腿内收');
      if(applied.some(side=>evidence.profiles[side].top.sections?.length>=3)) top.report.uses.push('镜腿投影宽度');
    }
    top.report.note='';
  }
  const selectedSides=[];
  for(const [key,label] of [['Left','左'],['Right','右']]) {
    const saved=evidence.profiles[key]?.side;
    const other=evidence.profiles[key==='Left'?'Right':'Left']?.side;
    const side=sideCandidates[key].sort((a,b)=>newerInput(a,b) || b.score-a.score).find(item=>
      (!saved || saved.assetId===item.asset.id) && other?.assetId!==item.asset.id && !selectedSides.some(used=>used.asset.id===item.asset.id));
    if(!side) continue;
    if(mergeEvidence(evidence,'side',side.result,side.dimensions).length) {
      side.report.inferredView=sideViews.has(side.asset.view) ? undefined : key.toLowerCase();
      side.report.uses.push(label+'镜腿弯折');
      if(evidence.profiles[key].side?.sections?.length>=3) side.report.uses.push(label+'镜腿投影高度');
      side.report.note='';
    }
    selectedSides.push(side);
  }
  const oblique=await recoverObliqueBend(matchingAngles,evidence,signal);
  for(const [key,label] of [['Left','左'],['Right','右']]) {
    for(const [view,description] of [['side','弯折'],['top','内收']]) {
      const record=evidence.profiles[key]?.[view];
      if(!record || ['automatic','oblique'].includes(record.origin)) continue;
      const report=views.find(item=>item.assetId===record.assetId);
      if(!report.uses.length) report.note='';
      report.uses.push(label+'镜腿'+description+' · 已保存描点');
    }
  }
  const applyReview=source=>{
    const lenses=[reviewed.leftLens?.points || source.lensContours[0],reviewed.rightLens?.points || source.lensContours[1]];
    return {...source,lensContours:lenses,points:lenses[1],outerContour:reviewed.frontOutline?.points || source.outerContour};
  };
  detected=applyReview(detected);
  const dimensions=suggestPhotoModelDimensions(project,photoModelDefaults(project,best.asset,{reuseDraft:false}),detected);
  let model;
  const selectedParameters={...dimensions,...parameters};
  if(top?.result.wrapRatio && parameters?.wrap==null && !(selectedParameters.wrap>0)) {
    selectedParameters.wrap=Number((top.result.wrapRatio*selectedParameters.temple).toFixed(2));
    top.report.inferredView=top.asset.view==='top' ? undefined : 'top';
    top.report.uses.push('前框弧深估计');
  }
  const modelEvidence={...evidence,...reviewed};
  try {
    model=createPhotoModel(project,best.asset,selectedParameters,'subject',detected.points,{detected,evidence:modelEvidence});
  } catch(error) {
    if(!back || manualLens) throw error;
    detected=applyReview(finer || best.detected);
    back.report.uses=[];
    back.report.note='背面对照导致轮廓冲突，保留正面形状';
    model=createPhotoModel(project,best.asset,selectedParameters,'subject',detected.points,{detected,evidence:modelEvidence});
  }
  if(reviewed.leftLens) best.report.uses.push('左开口 · 已保存描点');
  if(reviewed.rightLens) best.report.uses.push('右开口 · 已保存描点');
  if(finer) best.report.uses.push('原图高分辨率轮廓复核');
  if(finer?.endpiecesRefined && model.parameters.frontGeometry?.outline) best.report.uses.push('镜框两端外形');
  if(model.parameters.frontGeometry?.outline) best.report.uses.push(reviewed.frontOutline?'镜框外沿 · 已保存描点':'镜框外沿与中梁');
  else if(model.parameters.frontGeometry?.bridges?.length) best.report.uses.push('中梁位置与色泽');
  const coverage=Object.fromEntries(['Left','Right'].map(key=>[key,{
    side:!!evidence.profiles[key]?.side && evidence.profiles[key].side.origin!=='oblique',top:!!evidence.profiles[key]?.top,
  }]));
  const sides=Object.values(coverage);
  const fullProfile=sides.every(side=>side.side && side.top);
  const estimatedSide=sides.every(side=>side.top) && sides.filter(side=>side.side).length===1
    ? ['Left','Right'].find(side=>!coverage[side].side) : undefined;
  if (best.tint) best.report.uses.push('镜片色调与透光预览');
  const detail=photoModelDetails(project,best.asset,evidence.profiles,best.nose);
  if (detail.source) {
    let item=views.find(report=>report.assetId===detail.source.id);
    if (!item) {
      item={assetId:detail.source.id,name:detail.source.name,view:detail.source.view,sourceUrl:detail.source.url,uses:[]};
      views.push(item);
    }
    item.uses.push('鼻托外观参考');
    if (item.uses.length===1) item.note='';
  }
  for(const report of views) {
    if(!report.uses.length && !report.note) report.note='已读入原图，当前使用同视角更清晰的照片';
  }
  model.parameters={...model.parameters,photoDetails:{nose:detail.nose,hinges:detail.hinges,roundedTips:true}};
  const autoAppearance=buildLook(best.rim || [56,56,56],colorViews,
    selectedSides.sort((a,b)=>b.score-a.score)[0]?.result,top?.result,best.tint,oblique[0]);
  const provenance={...model.modelProvenance,methodVersion:'photo-multiview-v2',dimensionSource:'photo-relative-preview',
    dimensionStatus:'pending',contourDetection:detected.method,views,
    autoAppearance,frontRotation:best.detected.rotation || 0,
    quality:{coverage,backAligned:!!back?.report.uses.includes('校正镜片开口'),frontOutline:!!model.parameters.frontGeometry?.outline,
      ...(finer && {frontRefined:true}),
      ...(finer?.endpiecesRefined && model.parameters.frontGeometry?.outline && {endpiecesRefined:true}),
      ...(oblique.length && {obliqueSides:oblique.map(item=>item.side)}),
      fullProfile,estimatedSide,detailApproximation:{nose:detail.nose,hinges:detail.hinges.length}},
  };
  return {
    ...model, modelProvenance:provenance,photoGeometryEvidence:evidence,
    appearance:{...autoAppearance,...overrides},
    photoModelDraft:{sourceId:best.asset.id,sourceUrl:best.asset.url,parameters:model.parameters,contourMode:model.modelProvenance.contourMethod,
      contourPoints:detected.points,detection:detected},
  };
}
