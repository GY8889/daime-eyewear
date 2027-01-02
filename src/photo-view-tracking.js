const median = values => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];

function imageGray(data, index) {
  const at = index * 4;
  const alpha = data[at + 3] / 255;
  return (data[at] * .2126 + data[at + 1] * .7152 + data[at + 2] * .0722) * alpha + 235 * (1 - alpha);
}

function darkSceneBackground({width, height, data}) {
  const samples = [];
  const xMargin = Math.max(2, width * .035), yMargin = Math.max(2, height * .035);
  for (let x = 0; x < width; x += 5) for (let y = 0; y < height; y += 5) {
    if (x >= xMargin && x < width - xMargin && y >= yMargin && y < height - yMargin) continue;
    const index = y * width + x;
    if (data[index * 4 + 3] < 250) return null;
    samples.push(imageGray(data,index));
  }
  const middle = median(samples);
  const percentile = share => samples[Math.floor(samples.length * share)];
  return middle < 117 && percentile(.90) - percentile(.10) < 25 ? middle : null;
}

function raster(image, axis, direction, background = null) {
  const {width, height, data} = image;
  const length = axis === 0 ? width : height;
  const cross = axis === 0 ? height : width;
  const index = (u, v) => {
    const at = direction === 1 ? u : length - u - 1;
    return axis === 0 ? v * width + at : at * width + v;
  };
  const normalized = background !== null;
  const sample = (u, v) => {
    const value = imageGray(data,index(u,v));
    return normalized ? 235 - Math.min(220,Math.max(0,Math.abs(value - background) - 23) * 3) : value;
  };
  const gray = new Float32Array(length * cross);
  const dark = new Float32Array(gray.length);
  const radius = Math.max(3, Math.round(cross * .014));
  const wideRadius = Math.round(radius * 1.65);
  for (let u = 0; u < length; u++) for (let v = 0; v < cross; v++) gray[u * cross + v] = sample(u,v);
  const pixel = (u,v)=>gray[u * cross + v];
  if (normalized) {
    const alongside = new Uint16Array(length), across = new Uint16Array(cross);
    for (let u = 0; u < length; u++) for (let v = 0; v < cross; v++) {
      if (pixel(u,v) > 216) continue;
      alongside[u]++;
      across[v]++;
    }
    const isolatedLine = (counts, at, otherLength) => counts[at] > otherLength * .91 &&
      (counts[at - 2] || 0) < otherLength * .40 && (counts[at + 2] || 0) < otherLength * .40;
    for (let u = 0; u < length; u++) {
      if (isolatedLine(alongside,u,cross)) gray.fill(235,u * cross,(u + 1) * cross);
    }
    for (let v = 0; v < cross; v++) {
      if (!isolatedLine(across,v,length)) continue;
      for (let u = 0; u < length; u++) gray[u * cross + v] = 235;
    }
  }
  const ridge = (u, v) => dark[u * cross + v] || 0;
  const sectionWidths = normalized ? new Uint16Array(dark.length) : null;
  if (normalized) {
    // On a uniform dark background either brightness polarity can be the product.
    // Track the middle of each run so broad acetate arms do not bias toward an edge.
    for (let u = 2; u < length - 2; u++) {
      const row = u * cross;
      for (let v = 2; v < cross - 2; v++) {
        if (gray[row + v] > 216) continue;
        const start = v;
        do { v++; } while (v < cross - 2 && (gray[row + v] <= 216 ||
          (gray[row + v + 1] <= 216 && gray[row + v + 2] <= 216)));
        const end = v - 1, width = end - start + 1;
        if (width > cross * .36) continue;
        const center = (start + end) / 2;
        for (let y = start; y <= end; y++) {
          if (gray[row + y] > 216) continue;
          dark[row + y] = 44 - 17 * Math.abs(y - center) / Math.max(1,width / 2);
          sectionWidths[row + y] = width;
        }
      }
    }
  } else {
    for (let u = 3; u < length - 3; u++) for (let v = wideRadius + 1; v < cross - wideRadius - 1; v++) {
      const offset = u * cross + v;
      const local = (gray[offset-1] + gray[offset] * 2 + gray[offset+1]) / 4;
      const a = (gray[offset-radius] + gray[offset-radius-1]) / 2;
      const b = (gray[offset+radius] + gray[offset+radius+1]) / 2;
      const wider = Math.min(gray[offset-wideRadius],gray[offset+wideRadius])-local;
      dark[offset] = Math.max(0, Math.min(a, b) - local, wider * .76);
    }
  }
  const point = (u, v) => {
    const at = direction === 1 ? u : length-u-1;
    return axis === 0 ? [at / (width - 1), 1 - v / (height - 1)] : [v / (width - 1), 1 - at / (height - 1)];
  };
  const sectionWidth = sectionWidths ? (u,v)=>sectionWidths[u * cross + v] : null;
  return {length, cross, gray, ridge, point, index, pixel, axis, direction, normalized, sectionWidth};
}

function peaks(rows, count, gap) {
  const result = [];
  for (const row of rows.sort((a,b)=>b.score-a.score)) {
    if (result.every(other => Math.abs(other.u-row.u) > gap)) result.push(row);
    if (result.length >= count) break;
  }
  return result;
}

function lane(r, seed, opts) {
  const {length, cross, ridge} = r;
  const stride = 3;
  const radius = Math.round(cross * opts.range);
  const bottom = Math.min(cross-4, seed.v+Math.round(cross*(opts.rangeBelow ?? opts.range)));
  const top = Math.max(3, seed.v-radius);
  const size = bottom-top+1;
  const max = Math.min(length-5, seed.u + Math.ceil(length * (r.normalized ? .96 : .83)));
  const steps = Math.floor((max-seed.u)/stride);
  if (steps < 12 || size < 7) return null;
  const sources = new Int16Array(steps*size);
  const trackThreshold = opts.floor;
  let previous = new Float32Array(size).fill(-1e7);
  for (let i=0;i<size;i++) previous[i] = -3*Math.abs(top+i-seed.v);
  let end = null;
  for (let step=1;step<=steps;step++) {
    const u = seed.u + step*stride;
    const next = new Float32Array(size);
    const nearTip=opts.tipBend && u-seed.u>length*.38;
    for (let i=0;i<size;i++) {
      const v = i+top;
      let parent = i;
      let high = previous[i];
      const reach = step < 15 ? 3 : nearTip ? 9 : opts.reach;
      for (let offset=-reach;offset<=reach;offset++) {
        const candidate = i+offset;
        if (candidate < 0 || candidate >= size || !offset) continue;
        const price = nearTip ? Math.abs(offset)*1.8+Math.max(0,Math.abs(offset)-4) :
          Math.abs(offset)*2.4+Math.max(0,Math.abs(offset)-2)*1.4;
        if (previous[candidate]-price > high) { high=previous[candidate]-price; parent=candidate; }
      }
      const contrast = ridge(u,v)*.55 + (ridge(u-1,v)+ridge(u+1,v))*.225;
      const value = Math.min(r.normalized ? 44 : 28, contrast)-trackThreshold;
      next[i] = high+value;
      sources[(step-1)*size+i] = parent;
      const longEnough = step >= Math.max(14, (length * opts.span)/stride);
      if (longEnough && contrast >= trackThreshold+4 && (!end || next[i] > end.score)) end = {step,v,index:i,score:next[i]};
    }
    previous = next;
  }
  if (!end) return null;
  const full=[];
  let index=end.index;
  for(let step=end.step;step>=0;step--) {
    const u=seed.u+step*stride,v=index+top;
    full.push([u,v]);
    if(step) index=sources[(step-1)*size+index];
  }
  full.reverse();
  const observed=full.map(([u,v])=>ridge(u,v));
  const observedRatio=observed.filter(value=>value>=trackThreshold+2).length/observed.length;
  const straight=full.slice(0,Math.max(3,Math.floor(full.length*.50))).map(([,v])=>v);
  const shaftDrift=Math.abs(straight[0]-straight.at(-1));
  if(observedRatio<.58 || end.score/full.length<3 || shaftDrift>full.length*stride*.25) return null;
  const points=[];
  for(let i=0;i<=14;i++) {
    const at=Math.round(i*(full.length-1)/14);
    const u=full[at][0];
    const values=full.slice(Math.max(0,at-2),at+3).map(([,v])=>v);
    points.push([u,median(values)]);
  }
  return {points,full,score:end.score,observedRatio,span:full.at(-1)[0]-seed.u};
}

function crossRidge(r, u, v, offset) {
  const value = (r.pixel(u,v)+r.pixel(u-1,v)+r.pixel(u+1,v))/3;
  return Math.max(0, Math.min(r.pixel(u-offset,v),r.pixel(u+offset,v))-value);
}

function sideAnchors(r) {
  const {length,cross} = r;
  const offset = Math.max(4, Math.round(length*.016));
  const height = Math.round(cross*.13);
  const rows=[];
  for(let u=Math.round(length*.10);u<length*.66;u+=3) {
    let best=null;
    for(let v=Math.round(cross*.14);v<cross*.68;v+=3) {
      let score=0,valid=0;
      for(let y=v;y<v+height;y+=2) {
        const contrast = crossRidge(r,u,y,offset);
        if(contrast>18) valid++;
        score += Math.min(72,contrast);
      }
      const hinge=Math.max(r.ridge(u+3,v+1),r.ridge(u+7,v+2),r.ridge(u+11,v+4),r.ridge(u+15,v+5));
      if(valid<height*.24 || hinge<6) continue;
      score/=height*.5;
      score += Math.min(32,hinge)*.75;
      const current={u,v:v+2,score};
      if(!best||current.score>best.score) best=current;
    }
    if(best) rows.push(best);
  }
  return peaks(rows,10,length*.023);
}

function darkSideAnchors(r) {
  const starts = [];
  for (let u = Math.round(r.length * .035); u < r.length * .42; u += 3) {
    const rows = [];
    for (let x = u - 2; x <= u + 2; x++) {
      for (let v = 1; v < r.cross - 1; v++) if (r.pixel(x,v) < 212) rows.push(v);
    }
    if (!rows.length) continue;
    rows.sort((a,b)=>a-b);
    const edge = rows[Math.floor(rows.length * .06)], bottom = rows[Math.floor(rows.length * .94)];
    const height = bottom - edge;
    if (height < r.cross * .23) continue;
    for (let v = edge + 1; v < edge + height * .53; v += 3) {
      const observations = [3,7,11,15,20,28,36].filter(step=>
        r.ridge(u + step,v) > 10 || r.ridge(u + step,v - 4) > 10 || r.ridge(u + step,v + 4) > 10);
      if (observations.length >= 4) starts.push({u,v,score:observations.length * 6 + height * .16});
    }
  }
  return peaks(starts,12,r.length * .012);
}

function runSide(image, background = null) {
  const candidates=[];
  for(const direction of [1,-1]) {
    const r=raster(image,0,direction,background);
    const anchors = r.normalized ? darkSideAnchors(r) : sideAnchors(r);
    for(const anchor of anchors) {
      const track=lane(r,anchor,{range:.14,rangeBelow:r.normalized ? .46 : .25,floor:8,span:.29,reach:6,tipBend:true});
      if(!track) continue;
      const end=track.points.at(-1), start=track.points[0];
      const fall=(end[1]-start[1])/track.span;
      if(fall < (r.normalized ? .045 : .055) || fall > .46 || track.span / r.length > (r.normalized ? .98 : .89)) continue;
      const score=track.span*(track.observedRatio+.45)*(.7+Math.min(anchor.score,65)/130);
      candidates.push({r,anchor,track,score,side:direction===1?'Right':'Left'});
    }
  }
  candidates.sort((a,b)=>b.score-a.score);
  return candidates[0] || null;
}

function topAnchors(r) {
  const {length,cross}=r;
  const offset=Math.max(5,Math.round(length*.024));
  const rows=[];
  for(let u=Math.round(length*(r.normalized ? .015 : .13));u<length*.59;u+=2) {
    const across=[];
    for(let v=Math.round(cross*(r.normalized ? .02 : .12));v<cross*(r.normalized ? .98 : .88);v+=2) {
      let best = 0;
      for(const du of [-offset,-Math.round(offset*.5),0,Math.round(offset*.5),offset]) {
        best=Math.max(best,crossRidge(r,u+du,v,offset));
      }
      if(best>22) across.push([v,best]);
    }
    if(across.length<cross*.138) continue;
    const lo=across[Math.floor(across.length*.035)][0], hi=across[Math.floor(across.length*.965)][0];
    const span=hi-lo;
    if(span<cross*.31||span>cross*(r.normalized ? .93 : .79) || across.length*2/span<.64) continue;
    const balance=(lo+hi)/2;
    if(Math.abs(balance-cross*.5)>.17*cross) continue;
    const score = across.reduce((sum,[,value])=>sum+Math.min(70,value),0)*2/span;
    rows.push({u,lo,hi,score});
  }
  return peaks(rows,7,length*.039);
}

function topTemple(r, anchor, side) {
  const near=side===0?anchor.lo:anchor.hi;
  const best=[];
  const drift=Math.round(r.cross*.042);
  const shift=Math.round(r.length*.032);
  for(let du=-shift;du<=shift;du+=4) {
    for(let dv=-drift;dv<=drift;dv+=3) {
      const u = anchor.u+du, v=near+dv;
      const strength=Math.max(r.ridge(u+3,v),r.ridge(u+8,v),r.ridge(u+13,v));
      if(strength>=4) best.push({u,v,score:strength-Math.abs(du)*.38-Math.abs(dv)*.65});
    }
  }
  let result=null;
  for(const start of best.sort((a,b)=>b.score-a.score).slice(0,4)) {
    const track=lane(r,start,{range:.17,floor:8,span:.27,reach:5});
    if(!track) continue;
    const shift=track.points.at(-1)[1]-track.points[r.normalized ? 2 : 0][1];
    const inward=side===0?shift:-shift;
    if(inward < r.cross*(r.normalized ? .027 : -.06) || inward > r.cross*.33) continue;
    const score=track.span*(track.observedRatio+.25)+Math.min(20,start.score)*.75;
    if(!result || score>result.score) result={...track,score};
  }
  return result;
}

function runTop(image, background = null) {
  const candidates=[];
  for(const axis of [0,1]) for(const direction of [1,-1]) {
    const r=raster(image,axis,direction,background);
    for(const anchor of topAnchors(r)) {
      const first=topTemple(r,anchor,0), second=topTemple(r,anchor,1);
      if(!first || !second) continue;
      if(Math.min(first.span,second.span)/Math.max(first.span,second.span)<.74) continue;
      if(Math.abs(first.points[0][0]-second.points[0][0])>r.length*.065) continue;
      if(first.points.some((point,i)=>second.points[i][1]-point[1]<r.cross*.20)) continue;
      const ratio=(first.span+second.span)/2/(second.points[0][1]-first.points[0][1]);
      if(ratio<.63 || ratio>(r.normalized ? 1.95 : 1.72)) continue;
      const score=(first.score+second.score)*(.63+Math.min(anchor.score,65)/155);
      candidates.push({r,anchor,first,second,score});
    }
  }
  candidates.sort((a,b)=>b.score-a.score);
  return candidates[0] || null;
}

function traceRecord(raster, track, asset, image, extra={}) {
  return {assetId:asset.id,sourceUrl:asset.url,imageWidth:image.width,imageHeight:image.height,
    points:track.points.map(([u,v])=>raster.point(u,v)),...extra};
}

function armFinish(image, r, track) {
  const colors = track.full.map(([u,v])=>colorSample(image,[
    r.index(u, v-1),r.index(u, v),r.index(u, v+1),
  ]));
  const valid = (from,to)=>colors.slice(Math.floor(colors.length*from),Math.ceil(colors.length*to)).filter(Boolean);
  const sample = (from,to)=>{
    const pixels=valid(from,to);
    return pixels.length<3 ? null : [0,1,2].map(index=>median(pixels.map(rgb=>rgb[index])));
  };
  const shaft = sample(.25,.65), tip = sample(.82,1);
  if(!shaft || !tip) return {shaft,tip};
  const delta = (a,b)=>Math.hypot(...a.map((value,index)=>value-b[index]));
  if(delta(shaft,tip)<28) return {shaft,tip};
  for(let i=.55;i<=.87;i+=.035) {
    const segment=sample(i,i+.08);
    if(segment && delta(segment,tip)+15<delta(segment,shaft)) return {shaft,tip,tipStart:i};
  }
  return {shaft,tip};
}

function armSections(r, track) {
  const size=Math.max(6,Math.round(r.cross*.028));
  const sections=[];
  const samples=track.full.map(([u,v])=>{
    if (r.sectionWidth) return r.sectionWidth(u,v);
    if(v-size<0 || v+size>=r.cross) return 0;
    const center=r.pixel(u,v);
    const background=Math.min(r.pixel(u,v-size),r.pixel(u,v+size));
    if(background-center<13) return 0;
    const level=(center+background)/2;
    let low=v, high=v;
    while(low>v-size && r.pixel(u,low-1)<level) low--;
    while(high<v+size && r.pixel(u,high+1)<level) high++;
    return low===v-size || high===v+size ? 0 : high-low+1;
  });
  for(const t of [.1,.25,.4,.55,.7,.85,.96]) {
    const radius=Math.ceil(samples.length*.065);
    const middleAt=Math.round((samples.length-1)*t);
    const valid=samples.slice(Math.max(0,middleAt-radius),middleAt+radius+1).filter(Boolean);
    if(valid.length>=3) sections.push([t,median(valid)/track.span]);
  }
  return sections;
}

function topFrontBend(r,anchor,first,second) {
  const min=first.points[0][1], max=second.points[0][1];
  const span=max-min;
  const from=Math.max(7,anchor.u-Math.round(r.length*.09)),to=anchor.u+Math.round(r.length*.042);
  const location=t=>{
    const estimates=[];
    const v=Math.round(min+span*t);
    const radius=Math.max(2,Math.round(span*.028));
    for(let i=v-radius;i<=v+radius;i++) {
      const candidates=[];
      for(let u=from;u<=to;u++) {
        const value=crossRidge(r,u,i,Math.round(r.length*.017));
        if (value>19 && r.pixel(u,i)<160) candidates.push({u,value});
      }
      if(candidates.length) estimates.push(candidates.sort((a,b)=>b.value-a.value)[0].u);
    }
    return estimates.length>=radius ? median(estimates) : null;
  };
  const [left,middle,right]=[.115,.50,.885].map(location);
  if([left,middle,right].some(value=>value==null)) return null;
  const recess=((left+right)/2-middle)/.77**2;
  const typicalLength=(first.span+second.span)/2;
  if(Math.abs(left-right)>r.length*.075 || recess<1.5 || recess>typicalLength*.105) return null;
  return recess/typicalLength;
}

function colorSample(image, indices) {
  const colors = indices.map(at=>{
    const offset=at*4;
    return image.data.slice(offset,offset+3);
  }).filter(([r,g,b])=>Math.max(r,g,b)<200 && Math.max(r,g,b)>10);
  if (!colors.length) return null;
  return [0,1,2].map(index=>median(colors.map(rgb=>rgb[index])));
}

// An oblique photo may show a shaft and its downward hook outside the near lens.
// Only the vertical drop is used. The top photo supplies the plan-view path.
export function analyzeObliqueTemple(image, lenses) {
  const bounds=lenses.map(points=>points.reduce(([left,bottom,right,top],[x,y])=>[
    Math.min(left,x),Math.min(bottom,y),Math.max(right,x),Math.max(top,y),
  ],[1,1,0,0]));
  const widths=bounds.map(([left,,right])=>right-left);
  const near=widths[0]>widths[1] ? 0 : 1;
  if (widths[near]<widths[1-near]*1.16) return null;
  const [left,bottom,right,top]=bounds[near];
  const direction=near===0 ? -1 : 1;
  const r=raster(image,0,direction,darkSceneBackground(image));
  const lensHeight=(top-bottom)*r.cross;
  const edge=(direction===1 ? right : 1-left)*r.length;
  const edgeY=(1-top)*r.cross;
  const anchors=[];
  for(let u=Math.round(edge-2);u<Math.min(edge+r.length*.115,r.length*.74);u+=3) {
    for(let v=Math.round(edgeY+lensHeight*.20);v<=edgeY+lensHeight*.52;v+=2) {
      const support=[3,6,9,12,18].map(delta=>r.ridge(u+delta,v));
      if (support.filter(value=>value>6).length<4) continue;
      anchors.push({u,v,score:median(support)});
    }
  }
  let best=null;
  for (const anchor of peaks(anchors,7,r.length*.020)) {
    const track=lane(r,anchor,{range:.062,floor:6,span:.155,reach:3});
    if (!track || track.observedRatio<.72) continue;
    const [endX,endY]=track.points.at(-1);
    if (endX<edge+r.length*.18 || endX>r.length*.98) continue;
    const ends=[];
    for(let u=Math.max(endX-4,7);u<Math.min(endX+r.length*.037,r.length-7);u++) {
      let cursor=u, last=endY, supported=0, misses=0;
      const until=Math.min(r.cross-5,Math.ceil(endY+lensHeight*.76));
      for(let v=endY+3;v<=until;v+=2) {
        let strength=0, next=cursor;
        for(let u2=Math.max(6,cursor-2);u2<=Math.min(r.length-7,cursor+2);u2++) {
          if(Math.abs(u2-u)>r.length*.014) continue;
          const contrast=crossRidge(r,u2,v,5)-Math.abs(cursor-u2)*2;
          if(contrast>strength) {strength=contrast;next=u2;}
        }
        if(strength<12) { if(++misses>=4) break; continue; }
        misses=0;
        cursor=next;
        last=v;
        supported++;
      }
      const drop=(last-endY)/lensHeight;
      const coverage=supported*2/Math.max(1,last-endY);
      if(drop>=.19 && drop<=.76 && coverage>=.72) ends.push({drop,coverage,offset:Math.abs(u-endX)});
    }
    const hook=ends.sort((a,b)=>b.drop*b.coverage-a.drop*a.coverage)[0];
    if (!hook) continue;
    const score=track.score*hook.coverage-hook.offset;
    if(!best || score>best.score) best={side:near===0?'Left':'Right',drop:hook.drop,score,shaft:armFinish(image,r,track).shaft};
  }
  return best;
}

export function analyzeTempleView(image, asset, view) {
  if (view==='top') {
    const background = darkSceneBackground(image);
    const result=runTop(image) || (background !== null && runTop(image,background));
    if(!result) return null;
    const {r, first, second} = result;
    const lowIsRight = (r.axis===0 && r.direction===-1) || (r.axis===1 && r.direction===1);
    const lowSign = r.axis===0 ? -1 : 1;
    const traces=[first,second];
    const finishes=traces.map(track=>armFinish(image,r,track));
    const profiles={};
    for(const index of [0,1]) {
      const side = (index===0)===lowIsRight ? 'Right' : 'Left';
      const {tipStart}=finishes[index];
      profiles[side]=traceRecord(r,traces[index],asset,image,{
        inward:index===0 ? lowSign : -lowSign,
        sections:armSections(r,traces[index]),
        ...(tipStart && {tipStart}),
      });
    }
    const shaft=finishes.find(finish=>finish.shaft)?.shaft;
    const tips=finishes.filter(finish=>finish.tip && finish.tipStart).map(finish=>finish.tip);
    const tip=tips.length ? [0,1,2].map(channel=>median(tips.map(color=>color[channel]))) : null;
    return {score:result.score,profiles,shaft,tip,wrapRatio:topFrontBend(r,result.anchor,first,second)};
  }
  const background = darkSceneBackground(image);
  const result=runSide(image) || (background !== null && runSide(image,background));
  if(!result) return null;
  const {r, track} = result;
  const side=view==='left'?'Left':view==='right'?'Right':result.side;
  const {shaft,tip,tipStart}=armFinish(image,r,track);
  return {score:result.score,profiles:{[side]:traceRecord(r,track,asset,image,{
    sections:armSections(r,track),...(tipStart && {tipStart}),
  })},shaft,tip};
}
