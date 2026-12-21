export const dimensionFields = [
  ['a', '单镜片盒宽 A', '同侧镜片开口最左与最右的截距'],
  ['b', '单镜片盒高 B', '同侧镜片开口最高与最低的截距'],
  ['dbl', '镜片间距 DBL', '左右镜片开口最靠鼻梁的水平距离'],
  ['temple', '镜腿长', '图纸侧视铰链基准至末端投影'],
  ['width', '镜框总外宽', '镜框外侧对应基准点的水平截距'],
  ['local', '侧视局部尺寸', '原图侧视铰链附近的竖向标注'],
];
export const viewLabels = { angle: '45° 斜视', front: '正面', side: '侧面', left: '左侧', right: '右侧', top: '俯视', detail: '局部', folded: '折叠', cad: '二维图纸', model: '3D 模型', source: '工程源文件' };
export const parts = { frame: '镜框', lens: '镜片', bridge: '中梁', temple: '镜腿', pad: '鼻托', hinge: '铰链', tip: '脚套', logo: '装饰 / Logo' };

function asset(key, view, suffix = view, ext = 'webp', part = '') {
  return { id: key + '-' + suffix, name: (viewLabels[view] || view) + '.' + ext, url: '/samples/' + key + '-' + suffix + '.' + ext, view, part, color: '', kind: 'image' };
}
const standardViews = key => [
  { ...asset(key, 'angle', 'cover'), main: true }, asset(key, 'front'), asset(key, 'side'), asset(key, 'detail'), asset(key,'cad','cad','png'), 
  { id: key + '-model', name: key === 'sun' ? '板材太阳款.glb' : '金属款.glb', url:'/samples/' + key + '.glb', kind:'model', view:'model', part:'' },
];
export const defaultProjects = [
  { id:'sun', sku:'DM-S01', name:'板材太阳款', category:'板材', color:'曜石黑', model:'/samples/sun.glb', modelKind:'import', assets:standardViews('sun'), nominal:{ a:47, b:36.9, dbl:23, temple:145 }, status:'draft', background:'#e8ecdf' },
  { id:'metal', sku:'DM-M02', name:'金属款', category:'金属', color:'枪灰', model:'/samples/metal.glb', modelKind:'import', assets:standardViews('metal'), nominal:{a:52,b:38.3,dbl:17,temple:140}, status:'draft', background:'#e8ecdf' },
  { id:'black', sku:'DM-P01', name:'黑框照片参考', category:'板材', color:'黑色', modelKind:'photo', assets:[
    {...asset('black','angle'),main:true},asset('black','front'),asset('black','side'),asset('black','folded'),
    asset('black','detail','hinge','webp','hinge'),asset('black','detail','pad','webp','pad'),asset('black','detail','logo','webp','logo'),asset('black','detail','tip','webp','tip'),
  ], nominal:{}, status:'draft', background:'#e8ecdf' },
];
export const exampleDrawings = [
  { id:'drawing-8', name:'附件 8 · 57–18–140', sku:'DRAW-08', category:'金属', color:'银灰', status:'draft', unit:'mm', assets:[{id:'spec-8',name:'附件 8.png',url:'/samples/spec-57-18.png',kind:'image',view:'cad',main:true}], nominal:{a:57,b:39.2,dbl:18,temple:140,local:5}, drawingSource:'附件 8，侧视铰链局部 5.0 mm，款号待确认' },
  { id:'drawing-9', name:'附件 9 · 57–16–140', sku:'DRAW-09', category:'金属', color:'黑红', status:'draft', unit:'mm', assets:[{id:'spec-9',name:'附件 9.jpg',url:'/samples/spec-57-16.jpg',kind:'image',view:'cad',main:true}], nominal:{a:57,b:39.6,dbl:16,temple:140,local:6}, drawingSource:'附件 9，侧视铰链局部 6.0 mm，款号待确认' },
];
export const defaultContour = [
  [0.00,0.48], [0.08,0.83], [0.18,0.97], [0.43,1], [0.70,0.98], [0.88,0.89], [0.98,0.64],
  [1,0.44],[0.91,0.17],[0.81,0.04],[0.57,0],[0.27,0.02],[0.13,0.10],[0.05,0.28],
];
export const initialParameters = { lensWidth:54,lensHeight:41,bridge:17,temple:140,outer:139,rim:3,depth:4, bend:23, contour:defaultContour };
export const initialAdjust = { warmth:0,tint:0,exposure:0,brightness:0,contrast:0,vibrance:0,sharp:0,denoise:0,crop:0,rotation:0 };
export const emptyLayer = { x:0,y:0,rotation:0,scale:1,alpha:0.46 };
export const timeText = date => date ? new Date(date).toLocaleTimeString('zh-CN', {hour:'2-digit',minute:'2-digit'}) : '';

export function inspection(project) {
  const result = dimensionFields.map(([key, title, points]) => {
    const nominal = project.nominal?.[key];
    const measured = project.measured?.[key];
    const tolerance = project.tolerance?.[key];
    const absent = value => value === '' || value == null || !Number.isFinite(+value);
    let message = '通过';
    if (project.conflicts?.[key]) message = '同字段证据冲突';
    else if (!['mm','cm','m'].includes(project.unit)) message = '需确认导入单位';
    else if ((project.modelKind==='photo' ? 'mm' : project.modelMap?.confirmedUnit) &&
      (project.modelKind==='photo' ? 'mm' : project.modelMap.confirmedUnit) !== project.unit) message = '单位与来源不符';
    else if (absent(nominal)) message = '缺标称值';
    else if (!project.pointNotes?.[key]?.trim()) message = '缺实测点记录';
    else if (absent(measured)) message = '缺实测值';
    else if (absent(tolerance) || +tolerance < 0) message = '需确定容差';
    else if (Math.abs(+measured - +nominal) > +tolerance + 1e-8) message = '实测超差';
    return { key, title, points, nominal, measured, tolerance, message, ok:message === '通过' };
  });
  return result;
}

export function identifyFile(file) {
  const ext = file.name.split('.').pop().toLowerCase();
  const kind = ['png','jpg','jpeg','webp'].includes(ext) ? 'image' : ['glb','gltf'].includes(ext) ? 'model' : ext === 'pdf' ? 'pdf' : ['dwg','cdr','step','stp','fbx'].includes(ext) ? 'archive' : 'unsupported';
  return { ext, kind };
}
