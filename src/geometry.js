import * as T from 'three';
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js';

function material(color, settings = {}) {
  return new T.MeshPhysicalMaterial({color, roughness:.35, metalness:.1, ...settings});
}
function trace(shape, contour, width, height, reverse = false) {
  const vertices = reverse ? contour.toReversed() : contour;
  const coords = vertices.map(([x,y]) => [(x-.5)*width,(y-.5)*height]);
  coords.forEach(([x,y],i) => i===0 ? shape.moveTo(x,y) : shape.lineTo(x,y));
  shape.closePath();
  return shape;
}
function extrusion(shape, depth, front, color, name) {
  const geometry = new T.ExtrudeGeometry(shape,{ depth, bevelEnabled:true, bevelSize:.36, bevelThickness:.30, bevelSegments:3, steps:1, curveSegments:20 });
  const mesh = new T.Mesh(geometry,color);
  mesh.position.z = front;
  mesh.name = name;
  return mesh;
}
function segment(p1,p2,r,depth,mat,name) {
  const line = new T.CatmullRomCurve3([p1,p2]);
  const mesh = new T.Mesh(new T.TubeGeometry(line,6,r,12,false),mat);
  mesh.scale.z = depth;
  mesh.name = name;
  return mesh;
}
const vec = (x,y,z) => new T.Vector3(x,y,z);

function roundedOutline(input, limit) {
  const vertices = input.map(([x,y])=>new T.Vector2(x,y));
  const bounds = new T.Box2().setFromPoints(vertices);
  const rounded = vertices.flatMap((point,index)=>{
    const previous = vertices.at(index-1);
    const next = vertices[(index+1)%vertices.length];
    const incoming = previous.clone().sub(point), outgoing = next.clone().sub(point);
    const a = incoming.length(), b = outgoing.length();
    const dot = incoming.dot(outgoing)/(a*b);
    if(a<.05 || b<.05 || dot>-.48) return [point];
    const distance = Math.min(a*.27,b*.27,limit);
    const start = point.clone().add(incoming.setLength(distance));
    const end = point.clone().add(outgoing.setLength(distance));
    return [0,.25,.5,.75,1].map(t=>start.clone().multiplyScalar((1-t)**2)
      .addScaledVector(point,2*(1-t)*t).addScaledVector(end,t*t));
  });
  const box = new T.Box2().setFromPoints(rounded);
  const scale = bounds.getSize(new T.Vector2()).divide(box.getSize(new T.Vector2()));
  return rounded.map(point=>point.sub(box.min).multiply(scale).add(bounds.min));
}

function drawingPath(path, points, clockwise) {
  const vertices = roundedOutline(points,1.7);
  if (T.ShapeUtils.isClockWise(vertices) !== clockwise) vertices.reverse();
  vertices.forEach(({x,y}, index) => index ? path.lineTo(x,y) : path.moveTo(x,y));
  path.closePath();
  return path;
}

function smoothOuterNormals(geometry, shape) {
  const points=shape.extractPoints();
  const cornerNormals=new Map();
  const hash=(x,y)=>Math.round(x*1000)+':'+Math.round(y*1000);
  for(const loop of [points.shape,...points.holes]) {
    if(loop[0].equals(loop.at(-1))) loop.pop();
    for(let i=0;i<loop.length;i++) {
      const point = loop[i], previous = loop.at(i-1), next = loop[(i+1)%loop.length];
      const a = point.clone().sub(previous).normalize(),b = next.clone().sub(point).normalize();
      if(a.dot(b)<.58) continue;
      const tangent = a.add(b).normalize();
      cornerNormals.set(hash(point.x,point.y),new T.Vector2(-tangent.y,tangent.x));
    }
  }
  const pos=geometry.attributes.position, norm=geometry.attributes.normal;
  for(let i=0;i<pos.count;i++) {
    if(Math.abs(norm.getZ(i))>.01) continue;
    const normal=cornerNormals.get(hash(pos.getX(i),pos.getY(i)));
    if(!normal) continue;
    const sameDirection=Math.sign(normal.x*norm.getX(i)+normal.y*norm.getY(i));
    if (sameDirection) norm.setXYZ(i,normal.x*sameDirection,normal.y*sameDirection,0);
  }
}

function flatExtrusion(shape, depth, finish, name) {
  const geometry = new T.ExtrudeGeometry(shape,{depth,bevelEnabled:false});
  smoothOuterNormals(geometry,shape);
  const mesh = new T.Mesh(geometry,finish);
  mesh.position.z = -depth/2;
  mesh.name = name;
  return mesh;
}

function outlineBounds(points) {
  return new T.Box2().setFromPoints(points.map(([x,y]) => new T.Vector2(x,y)));
}

function estimatedRim(points, width) {
  const center = outlineBounds(points).getCenter(new T.Vector2());
  return points.map(([x,y]) => {
    const delta = new T.Vector2(x-center.x,y-center.y).setLength(width);
    return [x+delta.x,y+delta.y];
  });
}

function edgeAtHeight(points, height, direction) {
  const crossings = [];
  for (let i=0;i<points.length;i++) {
    const [x1,y1] = points[i];
    const [x2,y2] = points[(i+1)%points.length];
    if ((y1>height) !== (y2>height)) crossings.push(x1+(height-y1)*(x2-x1)/(y2-y1));
  }
  if (crossings.length) return [direction*Math.max(...crossings.map(x=>direction*x)),height];
  return points.reduce((outer,point)=>direction*point[0]>direction*outer[0]?point:outer);
}

function frameHinge(outline, lens, height, direction, depth) {
  const box = outlineBounds(lens);
  const y = Number.isFinite(height) ? height : T.MathUtils.lerp(box.min.y,box.max.y,.71);
  const [x,mountY] = edgeAtHeight(outline,y,direction);
  return vec(x-direction*.75,mountY,-depth/2);
}

function profileValue(points, t) {
  const after = points.findIndex(([position])=>position>=t);
  if (after<0) return points.at(-1)[1];
  if (after===0) return points[0][1];
  const [start,first] = points[after-1];
  const [end,second] = points[after];
  const length=end-start;
  const slope=(second-first)/length;
  const tangent=neighbor=>neighbor*slope>0 ? 2*neighbor*slope/(neighbor+slope) : 0;
  const previous=points[after-2],next=points[after+1];
  const startSlope=previous ? tangent((first-previous[1])/(start-previous[0])) : slope;
  const endSlope=next ? tangent((next[1]-second)/(next[0]-end)) : slope;
  const u=(t-start)/length, u2=u*u, u3=u2*u;
  return (2*u3-3*u2+1)*first+(u3-2*u2+u)*startSlope*length +
    (-2*u3+3*u2)*second+(u3-u2)*endSlope*length;
}

function sweptTemple(path, from, to, steps, radii, finish, name) {
  const positions = [];
  const indices = [];
  const sides = 12;
  const up = vec(0,1,0);
  for (let i=0;i<=steps;i++) {
    const fraction = i/steps;
    const t = T.MathUtils.lerp(from,to,fraction);
    const center = path(t);
    const tangent = path(Math.min(1,t+.001)).sub(path(Math.max(0,t-.001))).normalize();
    const across = new T.Vector3().crossVectors(tangent,up).normalize();
    const vertical = new T.Vector3().crossVectors(across,tangent).normalize();
    const [width,height] = radii(fraction);
    for (let j=0;j<sides;j++) {
      const angle = j*Math.PI*2/sides;
      positions.push(...center.clone()
        .addScaledVector(across,Math.cos(angle)*width)
        .addScaledVector(vertical,Math.sin(angle)*height).toArray());
      if (i===steps) continue;
      const a = i*sides+j;
      const b = a+sides;
      const d = i*sides+(j+1)%sides;
      indices.push(a,b,d,d,b,d+sides);
    }
  }
  const last = steps*sides;
  for (let j=1;j<sides-1;j++) indices.push(0,j,j+1,last,last+j+1,last+j);
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const mesh = new T.Mesh(geometry,finish);
  mesh.name = name;
  return mesh;
}

function addProfiledTemple(group, label, sign, anchor, parameters, profile, finish, tipFinish, replacement, jointFinish) {
  const join = Number.isFinite(profile?.tipStart) ? T.MathUtils.clamp(profile.tipStart,.5,.95) : .82;
  const side = profile?.side?.length>1 ? profile.side
    : [[0,0],[.56,-.5],[.82,-parameters.bend*.26],[1,-parameters.bend]];
  const top = profile?.top?.length>1 ? profile.top
    : [[0,0],[.27,-1],[.65,Math.abs(anchor.x)*.04],[1,Math.abs(anchor.x)*.21]];
  const hingeX = top[0][1], hingeY = side[0][1];
  const extra = replacement?.offset || 0;
  const path = t => vec(
    anchor.x - sign*(profileValue(top,t)-hingeX),
    anchor.y + profileValue(side,t)-hingeY,
    anchor.z-parameters.temple*t-extra*Math.max(0,(t-join)/(1-join)),
  );
  const height = Number.isFinite(profile?.height) && profile.height>0 ? profile.height/2 : 1.65;
  const tipWidth = (replacement?.width || 3.1)/2;
  const projectedHeight=t=>profile?.height || !profile?.heights ? height : profileValue(profile.heights,t)/2;
  const projectedWidth=t=>profile?.widths ? profileValue(profile.widths,t)/2 : null;
  if (jointFinish) {
    const length=T.MathUtils.clamp(parameters.depth*1.05,2.1,5.2);
    const width=T.MathUtils.clamp((projectedWidth(.025) || 1.18)*2+.4,1.7,4);
    const height=T.MathUtils.clamp(projectedHeight(.025)*2+.25,2,5);
    const center=path(Math.min(.04,length/(2*parameters.temple)));
    const joint=new T.Mesh(new RoundedBoxGeometry(width,height,length,2,.46),jointFinish);
    joint.position.copy(center);
    joint.quaternion.setFromUnitVectors(vec(0,0,1),path(.033).sub(anchor).normalize());
    joint.name='JointExterior_'+label;
    group.add(joint);
  }
  const arm = sweptTemple(path,0,join,44,t=>[
    projectedWidth(t*join) ?? T.MathUtils.lerp(1.2,1.08,t),projectedHeight(t*join),
  ],finish,'Temple_'+label);
  arm.userData.hingeZ = anchor.z;
  const rounded=parameters.photoDetails?.roundedTips && !replacement;
  const tip = sweptTemple(path,join,1,rounded ? 28 : 22,t=>{
    const u=T.MathUtils.lerp(join,1,t);
    const blend=rounded ? Math.sqrt(Math.max(.032,1-(Math.max(0,t-.83)/.17)**2)) : 1;
    return [
      blend*((!replacement && projectedWidth(u)) || T.MathUtils.lerp(1.08,tipWidth,Math.min(t*4,1))*T.MathUtils.lerp(1,.67,t)),
      blend*projectedHeight(u)*(profile?.heights ? 1 : T.MathUtils.lerp(1,.74,t)),
    ];
  },tipFinish,'Tip_'+label);
  group.add(arm,tip);
}

function addPhotoNoseSupport(group,lens,sign,label,parameters,recess,frameFinish,armsFinish) {
  const style=parameters.photoDetails?.nose;
  if (!style) return;
  const {min,max}=outlineBounds(lens);
  const height=max.y-min.y;
  const [x,y]=edgeAtHeight(lens,min.y+height*.52,-sign);
  const integrated=style==='integrated';
  const clear=style==='clear-separate';
  const contact=vec(x-sign*(integrated ? .85 : clear ? 2.05 : 1.35),
    y-(integrated ? .7 : 1.15),-parameters.depth/2-recess(x)-(integrated ? 1.05 : clear ? 3.5 : 2.5));
  const finish=integrated ? frameFinish : material(clear ? '#c4c8c4' : '#646365',
    {transparent:true,opacity:clear ? .64 : .83,roughness:.38,metalness:0,depthWrite:false});
  const pad=new T.Mesh(new T.SphereGeometry(1,18,12),finish);
  pad.position.copy(contact);
  pad.scale.set(integrated ? 1.65 : clear ? 1.8 : 1.6,
    T.MathUtils.clamp(height*(integrated ? .098 : .112),2.7,4.35),integrated ? 1.9 : 1.35);
  pad.rotation.z=sign*(integrated ? -.29 : -.36);
  pad.rotation.x=-.11;
  pad.name=(integrated ? 'MoldedNoseRest_' : 'NosePad_')+label;
  group.add(pad);
  if (clear) {
    const [{color}={}] = parameters.frontGeometry.bridges || [];
    const mount=vec(x-sign*.12,y+1.65,-parameters.depth/2-recess(x)+.12);
    const elbow=mount.clone().lerp(contact,.59);
    elbow.z-=.6;
    const stem=new T.Mesh(new T.TubeGeometry(new T.CatmullRomCurve3([mount,elbow,contact]),10,.45,8,false),
      color ? material(color,{metalness:.63}) : armsFinish);
    stem.name='NosePadArm_'+label;
    group.add(stem);
  }
}

function buildPhotoFront(group, parameters, frontPaint, armsPaint, tipPaint, lensFinish, replacement) {
  const { frontGeometry, depth, rim, wrap = 0 } = parameters;
  const { outline, lenses, hingeHeight } = frontGeometry;
  const hasOutline = outline?.length>=3;
  const rims = hasOutline ? [outline,outline] : lenses.map(lens=>estimatedRim(lens,rim));
  const halfWidth = outlineBounds(rims.flat()).getSize(new T.Vector2()).x / 2;
  const recess = x => wrap * Math.min(1, (x / halfWidth) ** 2);
  const frame = drawingPath(new T.Shape(),rims[0],true);
  frame.holes.push(drawingPath(new T.Path(),lenses[0],false));
  if (hasOutline) {
    frame.holes.push(drawingPath(new T.Path(),lenses[1],false));
    group.add(flatExtrusion(frame,depth,frontPaint,'Frame_Silhouette'));
  } else {
    const right = drawingPath(new T.Shape(),rims[1],true);
    right.holes.push(drawingPath(new T.Path(),lenses[1],false));
    group.add(flatExtrusion(frame,depth,frontPaint,'Frame_Left'));
    group.add(flatExtrusion(right,depth,frontPaint,'Frame_Right'));
    for (const [index,mark] of (frontGeometry.bridges || [null]).entries()) {
      const ends = lenses.map((lens,index)=>{
        const {min,max} = outlineBounds(lens);
        const sign = index===0 ? -1 : 1;
        const yAt=mark ? T.MathUtils.clamp(mark.y,min.y+1,max.y-1) : T.MathUtils.lerp(min.y,max.y,.68);
        const [x,y] = edgeAtHeight(lens,yAt,-sign);
        return vec(x-sign*rim*.38,y,0);
      });
      const mid = ends[0].clone().lerp(ends[1],.5);
      mid.y+=mark ? 0 : 1;
      const radius=mark ? T.MathUtils.clamp(mark.thickness/2,.32,2.1) : Math.min(1.5,rim*.45);
      const path=mark?.path?.length ? mark.path.map(([x,y])=>vec(x,y,depth/2+radius*.5)) : [ends[0],mid,ends[1]];
      const bridge = new T.Mesh(new T.TubeGeometry(new T.CatmullRomCurve3(path),
        Math.max(14,path.length*2),radius,10,false),mark ? material(mark.color,{metalness:.65}) : frontPaint);
      bridge.name=mark ? 'Bridge_Photo_'+(index+1) : 'Bridge_Estimated';
      group.add(bridge);
    }
  }
  for (let i=0;i<lenses.length;i++) {
    const label = i===0?'Left':'Right';
    const lens = flatExtrusion(drawingPath(new T.Shape(),lenses[i],true),.5,lensFinish,'Lens_'+label);
    group.add(lens);
  }
  if (wrap > 0) {
    // Bend the front projection and lens meshes together so openings remain matched.
    for (const {geometry} of group.children) {
      const {position,normal}=geometry.attributes;
      for (let i=0;i<position.count;i++) {
        const x=position.getX(i);
        position.setZ(i,position.getZ(i)-recess(x));
        const slope=Math.abs(x)<halfWidth ? 2*wrap*x/halfWidth**2 : 0;
        const n=vec(normal.getX(i)+slope*normal.getZ(i),normal.getY(i),normal.getZ(i)).normalize();
        normal.setXYZ(i,n.x,n.y,n.z);
      }
    }
  }
  for (let i=0;i<lenses.length;i++) {
    const label = i===0?'Left':'Right', sign = i===0?-1:1;
    const anchor = frameHinge(rims[i],lenses[i],hingeHeight?.[i],sign,depth);
    anchor.z -= recess(anchor.x);
    let profile=parameters.templeProfiles?.[label];
    const opposite=parameters.templeProfiles?.[i===0?'Right':'Left'];
    if (profile?.top?.length && opposite?.top?.length && !profile.side && opposite.side?.length) {
      // The second side remains estimated if all that was supplied was a shared overhead view.
      profile={...profile,side:opposite.side,height:opposite.height,heights:opposite.heights,tipStart:profile.tipStart ?? opposite.tipStart};
    }
    const joint=parameters.photoDetails?.hinges?.includes(label) ? (depth<2.4 ? armsPaint : frontPaint) : null;
    addProfiledTemple(group,label,sign,anchor,parameters,profile,armsPaint,tipPaint,replacement,joint);
    addPhotoNoseSupport(group,lenses[i],sign,label,parameters,recess,frontPaint,armsPaint);
  }
}

export const partOptions = [
  {id:'short-tip',name:'短脚套（标准）',part:'tip',mount:'temple-end',width:4,offset:0},
  {id:'long-tip',name:'加长脚套（+8 mm）',part:'tip',mount:'temple-end',width:4,offset:8},
  {id:'wide-tip',name:'宽脚套（位置待核对）',part:'tip',mount:'temple-end',width:8,offset:4},
];

export function buildGlasses(parameters, look = {}, replacement) {
  const group = new T.Group();
  group.name = 'Daime_Photo_Model_mm';
  group.userData.unit = 'mm';
  const {lensWidth:a,lensHeight:b,bridge:dbl,outer,temple,rim,depth,bend,contour} = parameters;
  const frameOpacity = Number.isFinite(look.frameOpacity) ? T.MathUtils.clamp(look.frameOpacity,0,1) : 1;
  const paint = material(look.frame || '#1b201b', {
    metalness:look.metal ? .72 : .13,
    opacity:frameOpacity, transparent:frameOpacity<1, depthWrite:frameOpacity===1,
  });
  const armsPaint = material(look.temple || look.frame || '#252725',{
    metalness:(look.templeMetal ?? look.metal) ? .7 : .08,
  });
  const tipPaint = look.tip ? material(look.tip,{metalness:.08}) : armsPaint;
  const lens = material(look.lens || '#bad0b9',{transparent:true,opacity:look.opacity ?? .2, roughness:.15, depthWrite:false, clearcoat:1, side:T.DoubleSide});
  if (parameters.frontGeometry?.lenses?.length===2) {
    buildPhotoFront(group,parameters,paint,armsPaint,tipPaint,lens,replacement);
    return group;
  }
  const pad = material('#848376',{transparent:true,opacity:.65});
  const hardware = material('#b69a62',{metalness:.7,roughness:.25});
  for (const sign of [-1,1]) {
    const label = sign === -1 ? 'Left' : 'Right';
    const center = sign*(dbl+a)/2;
    const armX = sign*(outer/2-1.85);
    const shape = trace(new T.Shape(),contour,a+2*rim,b+2*rim);
    shape.holes.push(trace(new T.Path(),contour,a,b,true));
    const frame = extrusion(shape,depth,-depth/2,paint,'Frame_'+label);
    frame.position.x = center;
    if (sign === -1) frame.rotation.y = Math.PI, frame.position.z = depth/2;
    group.add(frame);
    const glass = extrusion(trace(new T.Shape(),contour,a,b),.4,-.2,lens,'Lens_'+label);
    glass.position.x = center;
    if (sign === -1) glass.rotation.y = Math.PI, glass.position.z = .2;
    group.add(glass);

    const hinge = new T.Mesh(new T.BoxGeometry(3.7,4.2,depth+2),hardware);
    hinge.position.set(armX,b*.16,-1.5);
    hinge.name = 'Hinge_'+label;
    group.add(hinge);
    group.add(segment(vec(sign*(dbl/2+a*.94),b*.16,0),vec(armX,b*.16,0),1.75,1,paint,'Endpiece_'+label));

    const profile = parameters.templeProfiles?.[label];
    if (profile) {
      addProfiledTemple(group,label,sign,vec(armX,b*.16,-2),parameters,profile,armsPaint,tipPaint,replacement);
    } else {
      const end = temple + (replacement?.offset || 0);
      const arm = new T.CatmullRomCurve3([vec(armX,b*.16,-2),vec(armX*1.02,b*.16,-temple*.34),vec(armX*.96,b*.12,-temple*.67),vec(armX*.90,b*.11-bend*.35,-temple*.82)]);
      const templeMesh = new T.Mesh(new T.TubeGeometry(arm,32,1.9,12,false),armsPaint);
      templeMesh.name = 'Temple_'+label;
      group.add(templeMesh);
      const tipCurve = new T.CatmullRomCurve3([arm.getPoint(1),vec(armX*.82,b*.11-bend*.8,-end*.95),vec(armX*.77,b*.11-bend,-end)]);
      const tip = new T.Mesh(new T.TubeGeometry(tipCurve,24,(replacement?.width || 4)/2,12,false),tipPaint);
      tip.name = 'Tip_'+label;
      group.add(tip);
    }

    const nose = new T.Mesh(new T.SphereGeometry(2.7,16,8),pad);
    nose.scale.set(.6,1.35,.66);
    nose.position.set(sign*(dbl*.55),-3,-4.5);
    nose.name = 'Pad_'+label;
    group.add(nose);
    const logo = new T.Mesh(new T.SphereGeometry(1.1,16,8),hardware);
    logo.scale.set(1.2,.48,.3);
    logo.position.set(armX,b*.16,depth/2+0.6);
    logo.name = 'Logo_'+label;
    group.add(logo);
  }
  const bridgeLine = new T.CatmullRomCurve3([vec(-(dbl/2+1),b*.13,0),vec(-dbl*.23,b*.25,0),vec(dbl*.23,b*.25,0),vec(dbl/2+1,b*.13,0)]);
  const bridge = new T.Mesh(new T.TubeGeometry(bridgeLine,24,2.1,14,false),paint);
  bridge.name = 'Bridge';
  group.add(bridge);
  return group;
}

export function generatedMeasurements(params, replacement, model) {
  const frameGroup = model.children.filter(child => /^(?:Frame|Hinge|Endpiece)_/.test(child.name));
  const extent = new T.Box3();
  for (const mesh of frameGroup) extent.expandByObject(mesh,true);
  const arm = model.getObjectByName('Temple_Left');
  const tip = model.getObjectByName('Tip_Left');
  const profileLength = Number.isFinite(arm?.userData.hingeZ) && tip
    ? arm.userData.hingeZ-new T.Box3().setFromObject(tip,true).min.z
    : params.temple+(replacement?.offset || 0)-2;
  const temple = replacement?.kind==='upload' ? null : profileLength;
  if (params.frontGeometry?.lenses?.length===2) {
    const getLensBounds = side => new T.Box3().setFromObject(model.getObjectByName('Lens_'+side),true);
    const left = getLensBounds('Left'), right = getLensBounds('Right');
    const leftSize = left.getSize(new T.Vector3()), rightSize = right.getSize(new T.Vector3());
    // Existing SKU fields use one value for both sides, so average the actual opening extents.
    return { a:(leftSize.x+rightSize.x)/2,b:(leftSize.y+rightSize.y)/2,dbl:right.min.x-left.max.x,
      width:extent.getSize(new T.Vector3()).x,temple,local:null };
  }
  const leftLensX = -(params.bridge + params.lensWidth) / 2;
  const xs = params.contour.map(([x]) => x);
  const ys = params.contour.map(([,y]) => y);
  const lensWidth = (Math.max(...xs) - Math.min(...xs)) * params.lensWidth;
  const lensHeight = (Math.max(...ys) - Math.min(...ys)) * params.lensHeight;
  return {
    a:lensWidth, b:lensHeight, dbl: 2*(Math.abs(leftLensX) - (Math.max(...xs) -.5)*params.lensWidth),
    width: extent.getSize(new T.Vector3()).x,
    temple,
    local:4.2,
  };
}

const dataBlob = blob => {
  const reader = new FileReader();
  return new Promise((resolve,reject) => {
    reader.onerror = reject;
    reader.onload = () => resolve(reader.result);
    reader.readAsDataURL(blob);
  });
};

export async function bundleGltf(main, files) {
  const data = JSON.parse(await main.text());
  if (data.asset?.version !== '2.0') throw new Error('请使用 glTF 2.0 文件。');
  for (const resource of [...(data.buffers || []),...(data.images || [])]) {
    if (!resource.uri || resource.uri.startsWith('data:')) continue;
    const base = decodeURIComponent(resource.uri.split('/').pop());
    const file = [...files].find(candidate => candidate.name === base);
    if (!file) throw new Error('glTF 缺少依赖资源 ' + base + '。请与主文件一同选择。');
    resource.uri = await dataBlob(file);
  }
  return new File([JSON.stringify(data)], main.name, {type:'model/gltf+json'});
}
