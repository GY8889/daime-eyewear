export const dimensionFields = [
  ['a', '单镜片盒宽 A', '同侧镜片开口最左与最右的截距'],
  ['b', '单镜片盒高 B', '同侧镜片开口最高与最低的截距'],
  ['dbl', '镜片间距 DBL', '左右镜片开口最靠鼻梁的水平距离'],
  ['temple', '镜腿长', '图纸侧视铰链基准至末端投影'],
  ['width', '镜框总外宽', '镜框外侧对应基准点的水平截距'],
  ['local', '侧视局部尺寸', '原图侧视铰链附近的竖向标注'],
];
export const viewLabels = { angle: '45° 斜视', front: '正面', side: '侧面', left: '左侧', right: '右侧', top: '俯视', back: '背面', unassigned:'未归类', grid: '网格参考', detail: '局部', folded: '折叠', cad: '二维图纸', model: '3D 模型', source: '工程源文件' };
export const parts = { frame: '镜框', lens: '镜片', bridge: '中梁', temple: '镜腿', pad: '鼻托', hinge: '铰链', tip: '脚套', logo: '装饰 / Logo' };

function asset(key, view, suffix = view, ext = 'webp', part = '') {
  return { id: key + '-' + suffix, name: (viewLabels[view] || view) + '.' + ext, url: '/samples/' + key + '-' + suffix + '.' + ext, view, part, color: '', kind: 'image' };
}
const standardViews = key => [
  { ...asset(key, 'angle', 'cover'), main: true }, asset(key, 'front'), asset(key, 'side'), asset(key, 'detail'), asset(key,'cad','cad','png'), 
  { id: key + '-model', name: key === 'sun' ? '板材太阳款.glb' : '金属款.glb', url:'/samples/' + key + '.glb', kind:'model', view:'model', part:'' },
];
export const captureProjects = [{
  id: 'dw5877-capture', sku: 'DW5877', name: 'DW5877 实拍资料', category: '镜架',
  color: '灰透配金色（待核对）', modelKind: 'photo', status: 'draft', background: '#e8ecdf', nominal: {},
  drawingSource: '本次附件 4、6 的镜片印字，款号和 50–19–148 尚待人工确认',
  labelCandidate: { sku: 'DW5877', a: 50, dbl: 19, temple: 148, status: 'pending_confirmation' },
  captureProtocol: { gridCellMm: 1, gridCellEvidence: 'user-declared', camera: '', gridCaptured: true, deviceEvidence: '照片设备待录入，用户说明底盘每格 1×1 mm' },
  assets: [
    ['back', '背面参考', false], ['angle', '斜视参考 A', false], ['angle', '斜视参考 B', false],
    ['front', '正面原图 A', true], ['top', '俯视原图', false], ['front', '正面原图 B', false],
    ['side', '侧面原图 A', false], ['side', '侧面原图 B', false], ['grid', '圆形网格参考', false],
  ].map(([view, label, main], index) => {
    const number = String(index + 1).padStart(2, '0');
    return {
      id: 'dw5877-' + number, name: label + '.jpg', kind: 'image', view, main,
      url: '/samples/dw5877/preview-' + number + '.webp', prior: '/samples/dw5877/original-' + number + '.jpg',
      originalUrl: '/samples/dw5877/original-' + number + '.jpg',
      sourceAttachment: '本次附件 ' + (index + 1), gridVisible: false,
      referenceOnly: view === 'grid', usage: view === 'grid' ? 'grid-template' : 'product-reference',
    };
  }).concat([
    {"id": "dw5877-grid-01", "name": "后视俯拍 · 同拍网格.jpg", "kind": "image", "view": "back", "url": "/samples/dw5877/grid-preview-01.webp", "originalUrl": "/samples/dw5877/grid-original-01.jpg", "sourceAttachment": "本轮网格附件 2", "gridVisible": true, "gridCellMm": 1, "gridCellEvidence": "user-declared", "referenceOnly": false, "usage": "product-reference", "viewNeedsConfirmation": true},
    {"id": "dw5877-grid-02", "name": "后视 · 同拍网格.jpg", "kind": "image", "view": "back", "url": "/samples/dw5877/grid-preview-02.webp", "originalUrl": "/samples/dw5877/grid-original-02.jpg", "sourceAttachment": "本轮网格附件 3", "gridVisible": true, "gridCellMm": 1, "gridCellEvidence": "user-declared", "referenceOnly": false, "usage": "product-reference", "viewNeedsConfirmation": true},
    {"id": "dw5877-grid-03", "name": "侧面 · 同拍网格.jpg", "kind": "image", "view": "side", "url": "/samples/dw5877/grid-preview-03.webp", "originalUrl": "/samples/dw5877/grid-original-03.jpg", "sourceAttachment": "本轮网格附件 4", "gridVisible": true, "gridCellMm": 1, "gridCellEvidence": "user-declared", "referenceOnly": false, "usage": "product-reference", "viewNeedsConfirmation": true},
    {"id": "dw5877-grid-04", "name": "斜视 A · 同拍网格.jpg", "kind": "image", "view": "angle", "url": "/samples/dw5877/grid-preview-04.webp", "originalUrl": "/samples/dw5877/grid-original-04.jpg", "sourceAttachment": "本轮网格附件 5", "gridVisible": true, "gridCellMm": 1, "gridCellEvidence": "user-declared", "referenceOnly": false, "usage": "product-reference", "viewNeedsConfirmation": false},
    {"id": "dw5877-grid-05", "name": "斜视 B · 同拍网格.jpg", "kind": "image", "view": "angle", "url": "/samples/dw5877/grid-preview-05.webp", "originalUrl": "/samples/dw5877/grid-original-05.jpg", "sourceAttachment": "本轮网格附件 6", "gridVisible": true, "gridCellMm": 1, "gridCellEvidence": "user-declared", "referenceOnly": false, "usage": "product-reference", "viewNeedsConfirmation": false},
    {"id": "dw5877-grid-06", "name": "正面 · 同拍网格.jpg", "kind": "image", "view": "front", "url": "/samples/dw5877/grid-preview-06.webp", "originalUrl": "/samples/dw5877/grid-original-06.jpg", "sourceAttachment": "本轮网格附件 7", "gridVisible": true, "gridCellMm": 1, "gridCellEvidence": "user-declared", "referenceOnly": false, "usage": "product-reference", "viewNeedsConfirmation": false},
    {"id": "dw5877-grid-07", "name": "俯视 · 同拍网格.jpg", "kind": "image", "view": "top", "url": "/samples/dw5877/grid-preview-07.webp", "originalUrl": "/samples/dw5877/grid-original-07.jpg", "sourceAttachment": "本轮网格附件 8", "gridVisible": true, "gridCellMm": 1, "gridCellEvidence": "user-declared", "referenceOnly": false, "usage": "product-reference", "viewNeedsConfirmation": false},
    {"id": "dw5877-grid-08", "name": "独立圆形网格底盘.jpg", "kind": "image", "view": "grid", "url": "/samples/dw5877/grid-preview-08.webp", "originalUrl": "/samples/dw5877/grid-original-08.jpg", "sourceAttachment": "本轮网格附件 9", "gridVisible": false, "gridCellMm": 1, "gridCellEvidence": "user-declared", "referenceOnly": true, "usage": "grid-template", "viewNeedsConfirmation": false},
  ]),
}, {
  id: 'xinadu-realibox', sku: 'XINADU-2-REF', name: 'XINADU-2 · 外部 3D', category: '镜架',
  color: '来源色材', status: 'draft', modelKind: 'external', background: '#e8ecdf', nominal: {},
  drawingSource: '本轮二维码公开分享，XINADU-2；尺寸、款号及业务 SKU 待核对',
  externalViewer: {
    provider: 'Realibox', url: 'https://hub.realibox.com/share/2380657139281559642',
    embedUrl: 'https://hub.realibox.com/viewer/scene/2326472213564227822/2326747776615973102/2326747779886481646?share=true&organiz_id=2324232098825634030',
    sourceQrAttachment: '本轮附件 1', format: 'rbx', exportAvailable: false,
    note: '公开 3D 分享可浏览，原始 GLB 与测点未提供。导入原始模型后可编辑和出图。',
  },
  assets: [
    { id: 'xinadu-cover', name: 'XINADU-2 分享封面.png', kind: 'image', view: 'front', main: true,
      url: '/samples/xinadu-realibox-cover.png', sourceAttachment: '本轮附件 1 指向的公开分享封面', referenceOnly: true },
    { id: 'xinadu-external-model', name: 'XINADU-2 Realibox 3D', kind: 'external-model', view: 'model',
      url: 'https://hub.realibox.com/share/2380657139281559642', provider: 'Realibox', sourceAttachment: '本轮附件 1' },
  ],
}];

export const defaultProjects = [
  { id:'sun', sku:'DM-S01', name:'板材太阳款', category:'板材', color:'曜石黑', model:'/samples/sun.glb', modelKind:'import', assets:standardViews('sun'), nominal:{ a:47, b:36.9, dbl:23, temple:145 }, status:'draft', background:'#e8ecdf' },
  { id:'metal', sku:'DM-M02', name:'金属款', category:'金属', color:'枪灰', model:'/samples/metal.glb', modelKind:'import', assets:standardViews('metal'), nominal:{a:52,b:38.3,dbl:17,temple:140}, status:'draft', background:'#e8ecdf' },
  { id:'black', sku:'DM-P01', name:'黑框照片参考', category:'板材', color:'黑色', modelKind:'photo', assets:[
    {...asset('black','angle'),main:true},asset('black','front'),asset('black','side'),asset('black','folded'),
    asset('black','detail','hinge','webp','hinge'),asset('black','detail','pad','webp','pad'),asset('black','detail','logo','webp','logo'),asset('black','detail','tip','webp','tip'),
  ], nominal:{}, status:'draft', background:'#e8ecdf' },
  ...captureProjects,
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
    else if (project.modelProvenance?.dimensionStatus==='pending') message = '建模比例待确认';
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
  const kind = ['png','jpg','jpeg','webp'].includes(ext) ? 'image' : ['glb','gltf'].includes(ext) ? 'model' : ext === 'pdf' ? 'pdf' : ['dwg','dxf','cdr','step','stp','fbx','xls','docx'].includes(ext) ? 'archive' : 'unsupported';
  return { ext, kind };
}
