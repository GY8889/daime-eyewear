import * as T from 'three';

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
  const paint = material(look.frame || '#1b201b', {metalness:look.metal ? .72 : .13});
  const armsPaint = material(look.temple || look.frame || '#252725',{metalness:look.metal ? .7 : .08});
  const lens = material(look.lens || '#bad0b9',{transparent:true,opacity:look.opacity ?? .2, roughness:.15, depthWrite:false, clearcoat:1, side:T.DoubleSide});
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

    const end = temple + (replacement?.offset || 0);
    const arm = new T.CatmullRomCurve3([vec(armX,b*.16,-2),vec(armX*1.02,b*.16,-temple*.34),vec(armX*.96,b*.12,-temple*.67),vec(armX*.90,b*.11-bend*.35,-temple*.82)]);
    const templeMesh = new T.Mesh(new T.TubeGeometry(arm,32,1.9,12,false),armsPaint);
    templeMesh.name = 'Temple_'+label;
    group.add(templeMesh);
    const tipCurve = new T.CatmullRomCurve3([arm.getPoint(1),vec(armX*.82,b*.11-bend*.8,-end*.95),vec(armX*.77,b*.11-bend,-end)]);
    const tip = new T.Mesh(new T.TubeGeometry(tipCurve,24,(replacement?.width || 4)/2,12,false),armsPaint);
    tip.name = 'Tip_'+label;
    group.add(tip);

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
  const leftLensX = -(params.bridge + params.lensWidth) / 2;
  const xs = params.contour.map(([x]) => x);
  const ys = params.contour.map(([,y]) => y);
  const lensWidth = (Math.max(...xs) - Math.min(...xs)) * params.lensWidth;
  const lensHeight = (Math.max(...ys) - Math.min(...ys)) * params.lensHeight;
  return {
    a:lensWidth, b:lensHeight, dbl: 2*(Math.abs(leftLensX) - (Math.max(...xs) -.5)*params.lensWidth),
    width: extent.getSize(new T.Vector3()).x,
    temple:replacement?.kind==='upload' ? null : params.temple + (replacement?.offset || 0) - 2,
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
