const sourceOf=asset=>asset?.originalUrl || asset?.url;

function sampledPads(image, detection) {
  if (!detection.bridges?.length) return false;
  const {width,height,data}=image;
  return detection.lensContours.every((lens,index)=>{
    const sign=index===0 ? 1 : -1;
    const ys=lens.map(([,y])=>y);
    const top=Math.max(...ys), bottom=Math.min(...ys), extent=top-bottom;
    let hitRows=0;
    for (let percent=.30;percent<=.58;percent+=.02) {
      const level=bottom+extent*percent;
      const edges=lens.flatMap(([ax,ay],i)=>{
        const [bx,by]=lens[(i+1)%lens.length];
        return (ay>level)!==(by>level) ? [ax+(bx-ax)*(level-ay)/(by-ay)] : [];
      });
      if (!edges.length) continue;
      const edge=sign*Math.max(...edges.map(x=>x*sign));
      const y=Math.round((1-level)*(height-1));
      let pixels=0;
      for (let offset=2;offset<=Math.round(width*.035);offset++) {
        const x=Math.round(edge*(width-1))+sign*offset;
        if (x<0 || x>=width) break;
        const i=(y*width+x)*4,r=data[i],g=data[i+1],b=data[i+2];
        if (data[i+3]>190 && g>96 && Math.max(r,g,b)-Math.min(r,g,b)<23) pixels++;
      }
      if(pixels>=Math.max(2,width*.004)) hitRows++;
    }
    return hitRows>=5;
  });
}

export function frontDetailHint(image,detection) {
  return sampledPads(image,detection) ? 'clear-separate' : null;
}

export function photoModelDetails(project,front, profiles, detectedNose) {
  const photos=project.assets.filter(asset=>asset.kind==='image'&&!asset.referenceOnly);
  const name=sourceOf(front) || '';
  const pick=match=>photos.find(asset=>match.test(sourceOf(asset) || ''));
  let nose=detectedNose, source=nose ? front : null;
  if (/^\/samples\/dw5877\/(?:grid-)?original-(?:04|06)\.jpg$/.test(name)) {
    const rear=pick(/^\/samples\/dw5877\/grid-original-0[345]\.jpg$/);
    if (rear) {nose='smoke-separate';source=rear;}
  }
  if (name==='/samples/black-front.webp') {
    const closeup=pick(/^\/samples\/black-pad\.webp$/);
    if (closeup) {nose='integrated';source=closeup;}
  }
  if (name==='/samples/sun-front.webp') {
    const closeup=pick(/^\/samples\/sun-(?:top|side)\.webp$/);
    if (closeup) {nose='integrated';source=closeup;}
  }
  const hinges=Object.keys(profiles).filter(side=>profiles[side].side || profiles[side].top);
  return {nose,source,hinges};
}
