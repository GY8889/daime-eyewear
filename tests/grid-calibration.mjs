import assert from 'node:assert/strict';
import {createGridCalibration,gridPointToMm,measureGridPoints,sameGridCalibration} from '../src/grid-calibration.js';

const base={imageWidth:1000,imageHeight:700,columns:20,rows:10,cellMm:1,corners:[[.1,.2],[.9,.2],[.9,.8],[.1,.8]],sourceId:'test',sourceUrl:'/test.png',gridInPhoto:true,cellSizeConfirmed:true,planeConfirmed:false};
const calibration=createGridCalibration(base);
assert(Math.abs(measureGridPoints(calibration,[[.18,.5],[.82,.5]],'a').valueMm-16)<1e-9);
assert.equal(measureGridPoints(calibration,[[.18,.5],[.82,.5]],'a').status,'plane_unconfirmed');
const scaled=createGridCalibration({...base,imageWidth:500,imageHeight:350});
assert(Math.abs(measureGridPoints(scaled,[[.18,.5],[.82,.5]],'a').valueMm-16)<1e-9);
assert(Math.abs(measureGridPoints({...calibration,planeConfirmed:true},[[.18,.5],[.82,.5]],'a').valueMm-16)<1e-9);
assert.equal(measureGridPoints({...calibration,planeConfirmed:true},[[.18,.5],[.82,.5]],'a').status,'photo_reference');
const doubled=createGridCalibration({...base,cellMm:2});
assert(Math.abs(measureGridPoints(doubled,[[.18,.5],[.82,.5]],'a').valueMm-32)<1e-9);
const perspective=createGridCalibration({...base,corners:[[.18,.14],[.83,.24],[.94,.88],[.06,.75]]});
for(const [index,target] of [[0,[0,0]],[1,[20,0]],[2,[20,10]],[3,[0,10]]]) {
  const result=gridPointToMm(perspective,perspective.corners[index]);
  assert(Math.hypot(result[0]-target[0],result[1]-target[1])<1e-8);
}
for(const patch of [
  {cellMm:0},{cellMm:-1},{cellMm:'wrong'},{columns:0},{columns:2.5},{rows:-1},
  {corners:[[.1,.2],[.1,.2],[.9,.8],[.1,.8]]},
  {corners:[[.1,.2],[.9,.8],[.9,.2],[.1,.8]]},
  {corners:[[.1,.2],[.4,.2],[.7,.2],[.9,.2]]},
  {corners:[[-.1,.2],[.9,.2],[.9,.8],[.1,.8]]},
  {imageWidth:0},{imageHeight:NaN},
]) assert.throws(()=>createGridCalibration({...base,...patch}));
assert.throws(()=>measureGridPoints(calibration,[[.1,.2],[.1,.2]]));
assert.throws(()=>measureGridPoints(calibration,[[.1,.2],[1.1,.2]]));
assert.throws(()=>gridPointToMm({H:Array(9).fill(0)},[.5,.5]));
assert.equal(measureGridPoints(calibration,[[0,.5],[.82,.5]]).extrapolated,true);
const reference=measureGridPoints(calibration,[[.18,.5],[.82,.5]],'a');
assert.equal(sameGridCalibration(reference,calibration),true);
assert.equal(sameGridCalibration(reference,doubled),false);
assert.equal(sameGridCalibration(reference,{...calibration,sourceUrl:'/replacement.png'}),false);
assert.equal(sameGridCalibration(reference,{...calibration,imageWidth:500}),false);
assert.equal(sameGridCalibration(reference,{...calibration,invalidated:'source-dimensions-changed'}),false);
assert.equal(sameGridCalibration(reference,{...calibration,corners:[[.1,.2],[.89,.2],[.9,.8],[.1,.8]]}),false);
console.log('Grid homography, physical scale, source-size invariance, projections and invalid geometry checks passed.');
