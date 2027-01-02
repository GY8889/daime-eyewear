import assert from 'node:assert/strict';
import {analyzeObliqueTemple,analyzeTempleView} from '../src/photo-view-tracking.js';
import {multiviewPhotoSources} from '../src/photo-model.js';
import {inferredPhotoView,photoViewForAnalysis} from '../src/photo-views.js';

const chatFilename='01845b4b73a918ce.jpg';
assert.equal(inferredPhotoView(chatFilename),'unassigned');
assert.equal(inferredPhotoView('DSC_01453.jpg'),'unassigned');
assert.equal(inferredPhotoView('眼镜45度.jpg'),'angle');
assert.equal(inferredPhotoView('img-45.jpg'),'angle');
assert.equal(photoViewForAnalysis({name:chatFilename,view:'angle'}),'unassigned');
assert.equal(photoViewForAnalysis({name:chatFilename,view:'angle',viewConfirmed:true}),'angle');

function drawing(width = 360, height = 300, shade = [226,224,221]) {
  const data=new Uint8ClampedArray(width*height*4);
  for(let index=0;index<data.length;index+=4) data.set([...shade,255],index);
  function stroke(points, color, thickness) {
    for(let index=1;index<points.length;index++) {
      const [x,y]=points[index-1];
      const dx=points[index][0]-x, dy=points[index][1]-y;
      const steps=Math.ceil(Math.hypot(dx,dy)*2);
      for(let i=0;i<=steps;i++) {
        const centerX=Math.round(x+dx*i/steps),centerY=Math.round(y+dy*i/steps);
        for(let ox=-thickness;ox<=thickness;ox++) for(let oy=-thickness;oy<=thickness;oy++) {
          const px=centerX+ox,py=centerY+oy;
          if(px>0 && px<width && py>0 && py<height) data.set([...color,255],(py*width+px)*4);
        }
      }
    }
  }
  return {width,height,data,stroke};
}
const asset={id:'photo',url:'/uploaded/photo.jpg'};
const overhead=drawing();
overhead.stroke([[75,64],[120,54],[180,52],[240,54],[283,63]],[45,42,39],3);
overhead.stroke([[76,60],[73,111],[80,176],[85,209],[115,248]],[38,35,33],1);
overhead.stroke([[283,60],[288,111],[282,176],[275,209],[240,247]],[45,41,32],2);
const top=analyzeTempleView(overhead,asset,'top');
assert(top, 'overhead projection should be usable');
for(const side of Object.values(top.profiles)) {
  assert.equal(side.points.length,15);
  assert(side.points[0][1]>side.points.at(-1)[1]);
  assert(side.sections.length>=3);
  assert.equal(side.sourceUrl,asset.url);
}
assert.equal(top.profiles.Left.inward,-1);
assert.equal(top.profiles.Right.inward,1);
assert(top.wrapRatio>0 && top.wrapRatio<.11);

const lateral=drawing();
lateral.stroke([[70,100],[66,140],[80,160]],[43,41,37],3);
lateral.stroke([[70,105],[128,112],[185,113],[240,119],[269,143],[291,174]],[39,34,31],2);
const side=analyzeTempleView(lateral,asset,'side');
assert(side?.profiles.Right, 'unlabeled side perspective should be identified with hinge at photo left');
const trajectory=side.profiles.Right.points;
assert(trajectory.every(([x],i)=>!i||x>trajectory[i-1][0]));
assert(trajectory[0][1]-trajectory.at(-1)[1]>.15);
assert(side.profiles.Right.sections.length>=3);

assert.equal(analyzeTempleView(drawing(),asset,'side'),null);
assert.equal(analyzeTempleView(drawing(),asset,'top'),null);
const darkPlate=[53,53,53];
const lightSide=drawing(360,300,darkPlate);
lightSide.stroke([[68,93],[65,142],[77,183]],[218,215,210],5);
lightSide.stroke([[68,108],[128,112],[198,115],[244,120],[270,144],[295,169]],[222,220,216],6);
const thick=analyzeTempleView(lightSide,asset,'right')?.profiles?.Right;
assert(thick?.sections.some(([,fraction])=>fraction>.035), 'a broad bright arm retains its visible side thickness');
assert(thick.points[0][1]-thick.points.at(-1)[1]>.15);
assert.equal(analyzeTempleView(drawing(360,300,darkPlate),asset,'side'),null);
assert.equal(analyzeTempleView(drawing(360,300,darkPlate),asset,'top'),null);

const angled=drawing(420,300);
const openings=[[[.18,.38],[.28,.38],[.28,.68],[.18,.68]],[[.35,.38],[.57,.38],[.57,.70],[.35,.70]]];
angled.stroke([[250,126],[310,126],[372,126],[375,134],[373,170]],[58,43,32],2);
const hook=analyzeObliqueTemple(angled,openings);
assert.equal(hook?.side,'Right');
assert.ok(hook.drop>.30 && hook.drop<.58);
assert.equal(analyzeObliqueTemple(drawing(420,300),openings),null);

const original={...asset,kind:'image',view:'unassigned',prior:'/old.jpg'};
const expected=multiviewPhotoSources({assets:[
  original,
  {...original,id:'variant',originalUrl:null,prior:'/uploaded/photo.jpg'},
  {...original,id:'retouch-dark',view:'front'},
  {...original,id:'crop',derivedFrom:original.id},
  {...original,id:'hinge',part:'hinge'},
  {...original,id:'calibration',view:'grid'},
]});
assert.deepEqual(expected,[original]);
console.log('Projected paths follow the original side/top photo, acquire arm sections and reject empty imagery.');
