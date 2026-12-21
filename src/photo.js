import { initialAdjust } from './project.js';

export function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('图像打不开，请检查文件或重新上传。'));
    img.src = url;
  });
}

const clamp = (n, low = 0, high = 255) => Math.max(low, Math.min(high, n));

export async function imageCanvas(url, max = 2200) {
  const img = await loadImage(url);
  const ratio = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(img.naturalWidth * ratio));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * ratio));
  canvas.getContext('2d', { willReadFrequently:true }).drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas;
}

export async function photoStats(url) {
  const canvas = await imageCanvas(url, 440);
  const { data } = canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height);
  let neutral = 0, rsum = 0, bsum = 0, lsum = 0, shadow = 0, highlights = 0, pixels = 0;
  for (let i=0; i<data.length; i+=4) {
    if (data[i+3] < 128) continue;
    const [r,g,b] = [data[i],data[i+1],data[i+2]];
    const l = 0.2126*r + 0.7152*g + 0.0722*b;
    pixels++;
    lsum += l;
    if (l < 52) shadow++;
    if (l > 249) highlights++;
    if (l > 120 && Math.max(r,g,b)-Math.min(r,g,b)<40) { rsum+=r; bsum+=b; neutral++; }
  }
  const light = lsum / (pixels || 1);
  return { light, cast: (rsum - bsum)/(neutral || 1), shadows: shadow/(pixels || 1), highlights: highlights/(pixels || 1) };
}

export function autoAdjust(stats) {
  return { ...initialAdjust,
    warmth: Math.round(clamp(-stats.cast * 0.9, -24, 24)),
    exposure: Math.round(clamp((155 - stats.light) * 0.25, -13, stats.highlights > .18 ? 7 : 20)),
    brightness: stats.shadows > .25 ? 10 : 3, contrast: stats.shadows > .25 ? -5 : 6, sharp: 9,
  };
}

export async function enhance(url, params, max = 2200) {
  const source = await imageCanvas(url, max);
  const canvas = document.createElement('canvas');
  canvas.width = source.width;
  canvas.height = source.height;
  const ctx = canvas.getContext('2d', { willReadFrequently:true });
  ctx.translate(canvas.width/2, canvas.height/2);
  ctx.rotate((+params.rotation || 0) * Math.PI / 180);
  const zoom = 1 + Math.max(0, +params.crop || 0)/120;
  ctx.scale(zoom,zoom);
  ctx.filter = params.denoise ? 'blur(' + (+params.denoise / 35) + 'px)' : 'none';
  ctx.drawImage(source,-source.width/2,-source.height/2);
  ctx.resetTransform();
  const img = ctx.getImageData(0,0,canvas.width,canvas.height);
  const d = img.data;
  const sharp = (+params.sharp || 0) * 0.003;
  const base = sharp ? d.slice() : d;
  const row = canvas.width*4;
  const contrast = 1 + (+params.contrast || 0) / 100;
  const exposure = Math.pow(2,(+params.exposure || 0)/50);
  const offset = (+params.brightness || 0)*0.65;
  const warm = (+params.warmth || 0)*0.75;
  const tint = (+params.tint || 0)*0.65;
  for (let i=0;i<d.length;i+=4) {
    const gray = base[i]*.2126 + base[i+1]*.7152 + base[i+2]*.0722;
    const spec = (Math.max(base[i],base[i+1],base[i+2])-Math.min(base[i],base[i+1],base[i+2])) / 255;
    const vivid = 1 + (1-spec) * (+params.vibrance || 0) / 100;
    for (let channel=0;channel<3;channel++) {
      const j = i+channel;
      let value = base[j];
      if (sharp && i >= row && i < d.length-row && i % row >= 4 && i % row < row-4) {
        const edge = (value-base[j-row])*base[i-row+3] + (value-base[j+row])*base[i+row+3]
          + (value-base[j-4])*base[i-4+3] + (value-base[j+4])*base[i+4+3];
        value += clamp(sharp * edge / 255, -20, 20);
      }
      const chroma = [warm + tint*.4,-tint,warm*-1+tint*.4][channel] * (1-spec*.6) * (.15 + .85*gray/255);
      d[j] = clamp(((gray + (value-gray)*vivid)*exposure - 127)*contrast + 127 + offset + chroma);
    }
  }
  ctx.putImageData(img,0,0);
  return canvas;
}

export function clippingDelta(before, after) {
  return Math.max(0, after.highlights - before.highlights);
}

export async function recommendBackground(url, frameColor) {
  let channels;
  if (/^#[a-f\d]{6}$/i.test(frameColor || '')) {
    channels = frameColor.slice(1).match(/../g).map(value=>parseInt(value,16));
  } else {
    const canvas = await imageCanvas(url,100);
    const pixels = canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
    const samples=[];
    for (let i=0;i<pixels.length;i+=4) {
      const values=[pixels[i],pixels[i+1],pixels[i+2]];
      if (pixels[i+3]>190 && Math.min(...values)<227) samples.push(values);
    }
    if (!samples.length) return '#e8ecdf';
    samples.sort((a,b)=>a[0]+a[1]+a[2]-b[0]-b[1]-b[2]);
    channels=samples[Math.floor(samples.length*.64)];
  }
  const [red,green,blue]=channels;
  const luminance=red*.2126+green*.7152+blue*.0722;
  if (luminance>144) return blue>red+12?'#423936':'#34453f';
  if (red>blue+12) return '#e2eae6';
  if (blue>red+12) return '#eee5d7';
  if (green>red+12) return '#f0e6df';
  return '#e8ecdf';
}

export const asBlob = (canvas, type = 'image/png') => new Promise((resolve,reject) =>
  canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('无法导出图像')), type, .95));
