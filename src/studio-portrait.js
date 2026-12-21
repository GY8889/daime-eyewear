import {asBlob,loadImage} from './photo.js';
import {faceGeometry,getLandmarker,paintTryOn} from './customer-fit.js';

export async function portraitRender(choice, product, overlayBlob, background) {
  const source = await loadImage(choice.url);
  const frameUrl = URL.createObjectURL(overlayBlob);
  try {
    const [detector,overlay] = await Promise.all([getLandmarker('IMAGE'),loadImage(frameUrl)]);
    const landmarks = faceGeometry(detector.detect(source),source.naturalWidth,source.naturalHeight);
    if (!landmarks) throw new Error('当前模特未识别到单人脸，请重试或切换模特。');
    const canvas = document.createElement('canvas');
    const crop = document.createElement('canvas');
    crop.width=overlay.naturalWidth;
    crop.height=overlay.naturalHeight;
    const frameContext=crop.getContext('2d');
    frameContext.drawImage(overlay,0,0);
    const pixels=frameContext.getImageData(0,0,crop.width,crop.height);
    let left=crop.width,top=crop.height,right=-1,bottom=-1;
    for(let y=0;y<crop.height;y++) for(let x=0;x<crop.width;x++) {
      if (pixels.data[(y*crop.width+x)*4+3]<22) continue;
      left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);
    }
    if(right<left || bottom<top) throw new Error('正面模型没有生成可用的镜框轮廓。');
    crop.width=right-left+1;
    crop.height=bottom-top+1;
    crop.getContext('2d').drawImage(overlay,left,top,crop.width,crop.height,0,0,crop.width,crop.height);
    paintTryOn(canvas,source,product,landmarks,{x:0,y:0,roll:0,scale:1},crop);
    const composite = document.createElement('canvas');
    composite.width=1920;
    composite.height=1280;
    const ctx=composite.getContext('2d');
    if (background!=='transparent') {
      ctx.fillStyle=background||'#e8ecdf';
      ctx.fillRect(0,0,composite.width,composite.height);
    }
    const ratio=Math.min(1660/canvas.width,1280/canvas.height);
    const width=canvas.width*ratio,height=canvas.height*ratio;
    ctx.drawImage(canvas,(1920-width)/2,(1280-height)/2,width,height);
    return asBlob(composite);
  } finally { URL.revokeObjectURL(frameUrl); }
}
