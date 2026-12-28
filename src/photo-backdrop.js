import {asBlob} from './photo.js';

export async function validateBackdrop(file) {
  if (!['image/jpeg','image/png','image/webp'].includes(file.type)) throw new Error('请选择 JPG、PNG 或 WebP 背景照片');
  if (file.size > 20*1024*1024) throw new Error('背景照片最大支持 20 MB');
  const url=URL.createObjectURL(file);
  try {
    const image=new Image();
    image.src=url;
    await image.decode();
  } catch {
    throw new Error('背景照片无法读取，请换一张照片');
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function readPicture(src) {
  const image=new Image();
  image.src=src;
  await image.decode();
  return image;
}

export async function composePhotoBackdrop(subject, frame, {color, image}) {
  const canvas=document.createElement('canvas');
  canvas.width=1920;
  canvas.height=1255;
  const {width,height}=canvas;
  const pen=canvas.getContext('2d');
  const [foreground,backdrop]=await Promise.all([readPicture(subject),image ? readPicture(image) : null]);
  if (backdrop) {
    const ratio=Math.max(width/backdrop.width,height/backdrop.height);
    const w=backdrop.width*ratio,h=backdrop.height*ratio;
    pen.drawImage(backdrop,(width-w)/2,(height-h)/2,w,h);
  } else if (color && color!=='transparent') {
    pen.fillStyle=color;
    pen.fillRect(0,0,width,height);
  }
  const [x,y,w,h]=frame || [0,0,foreground.naturalWidth,foreground.naturalHeight];
  const scale=Math.min(width*.88/w,height*.79/h);
  pen.drawImage(foreground,x,y,w,h,(width-w*scale)/2,(height-h*scale)/2,w*scale,h*scale);
  return asBlob(canvas);
}
