import assert from 'node:assert/strict';
import { lensContourFromMask,refineDarkEndpieces } from '../src/lens-contour.js';
const width = 360, height = 220;
function sample(pairCount = 1) {
  const alpha = new Uint8ClampedArray(width * height);
  for (let pair = 0; pair < pairCount; pair++) {
    const cy = pairCount === 1 ? 90 : 52 + pair * 100;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const left = ((x - 108) / 52) ** 2 + ((y - cy) / 36) ** 2;
      const right = ((x - 252) / 52) ** 2 + ((y - cy) / 36) ** 2;
      const bridge = x >= 152 && x <= 208 && Math.abs(y - cy + 10) <= 4;
      if ((left <= 1 && left >= .73) || (right <= 1 && right >= .73) || bridge) alpha[y * width + x] = 255;
    }
  }
  return alpha;
}
const marked = sample();
// A logo or a thin rear temple inside each lens must not count as its enclosing frame.
for (let y=86;y<92;y++) for(let x=100;x<120;x++) marked[y*width+x]=255;
for (let y=86;y<92;y++) for(let x=245;x<265;x++) marked[y*width+x]=255;
const independent = lensContourFromMask(marked,width,height);
assert.equal(independent.points.length,40);
assert.equal(independent.lensContours.length,2);
assert.ok(independent.lensContours[0].every(([x])=>x<.5));
assert.ok(independent.lensContours[1].every(([x])=>x>.5));
assert.ok(independent.outerContour?.length >= 6);
const result = lensContourFromMask(sample(), width, height);
assert.equal(result.points.length, 40);
assert(result.points.every(([x, y]) => x > .5 && x < 1 && y > 0 && y < 1));
assert.equal(result.method, 'paired-lens-openings-v2');
assert.throws(() => lensContourFromMask(new Uint8ClampedArray(width * height), width, height), /未找到/);
assert.throws(() => lensContourFromMask(sample(2), width, height), /多组/);
const oneLens = sample();
for (let y = 0; y < height; y++) for (let x = 180; x < width; x++) oneLens[y * width + x] = 0;
assert.throws(() => lensContourFromMask(oneLens, width, height), /未找到/);
const tabs=sample();
for (let y=70;y<81;y++) for(let x=41;x<72;x++) tabs[y*width+x]=255;
for (let y=70;y<81;y++) for(let x=289;x<320;x++) tabs[y*width+x]=255;
const pixels={width,height,data:Uint8ClampedArray.from({length:width*height*4},(_,i)=>i%4===3 ? 255 : tabs[i>>2] ? 25 : 209)};
const silhouette=refineDarkEndpieces(pixels,result,[25,25,25]);
assert.ok(silhouette?.some(([x])=>x<.123) && silhouette?.some(([x])=>x>.878),'Dark connected endpieces on both sides should extend to the actual photo edge');
for(let y=70;y<81;y++) for(let x=310;x<320;x++) {
  pixels.data.fill(209,(y*width+x)*4,(y*width+x)*4+3);
}
assert.equal(refineDarkEndpieces(pixels,result,[160,150,148]),null,'Skip the dark-edge pass on bright frames');
console.log('Paired lens contour, empty environment, single lens and ambiguous pair checks passed.');
