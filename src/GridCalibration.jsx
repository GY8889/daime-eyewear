import { useEffect, useRef, useState } from 'react';
import { Crosshair, RotateCcw, Undo2, X } from 'lucide-react';
import { dimensionFields, viewLabels } from './project.js';
import { confirmGridMeasurement, createGridCalibration, gridMethodVersion, measureGridPoints, sameGridCalibration } from './grid-calibration.js';
import './grid-calibration.css';

const cornerNames = ['左上', '右上', '右下', '左下'];
const isTemplate = asset => asset?.referenceOnly === true || asset?.usage === 'grid-template';
const originalUrl = asset => asset?.originalUrl || asset?.url;
const sourceMatches = (record, asset) => Boolean(asset && record?.methodVersion === gridMethodVersion && record.sourceId === asset.id && record.sourceUrl === originalUrl(asset));
const validPointList = points => Array.isArray(points) && points.every(point => Array.isArray(point) && point.length === 2 && point.every(value => Number.isFinite(value) && value >= 0 && value <= 1));

function GridDialog({ project, asset, assets, changeAsset, update, toast, close }) {
  const dialog = useRef(null);
  const prior = project.gridCalibrations?.[asset.id];
  const saved = sourceMatches(prior, asset) && validPointList(prior.corners) && prior.corners.length === 4 && validPointList(prior.points || []) ? prior : null;
  const [cellMm, setCellMm] = useState(saved?.cellMm ?? asset.gridCellMm ?? 1);
  const [columns, setColumns] = useState(saved?.columns ?? 10);
  const [rows, setRows] = useState(saved?.rows ?? 10);
  const [corners, setCorners] = useState(saved?.corners || []);
  const [points, setPoints] = useState(saved?.points || []);
  const [field, setField] = useState(saved?.lastField || 'a');
  const [gridInPhoto, setGridInPhoto] = useState(saved?.gridInPhoto ?? asset.gridVisible === true);
  const [cellSizeConfirmed, setCellSizeConfirmed] = useState(saved?.cellSizeConfirmed ?? asset.gridCellEvidence === 'user-declared');
  const [planeConfirmed, setPlaneConfirmed] = useState(saved?.planeConfirmed === true);
  const [imageSize, setImageSize] = useState(null);
  const [calibration, setCalibration] = useState(null);
  const [mode, setMode] = useState('corners');
  const [zoom, setZoom] = useState(1);
  const [error, setError] = useState('');
  const [savedNow, setSavedNow] = useState(false);
  const template = isTemplate(asset);

  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);

  function invalidate() {
    setCalibration(null);
    setPoints([]);
    setMode('corners');
    setSavedNow(false);
    setError('');
  }

  function loaded(event) {
    const image = event.currentTarget;
    const size = { imageWidth: image.naturalWidth, imageHeight: image.naturalHeight };
    setImageSize(size);
    if (!saved || template) return;
    if (saved.imageWidth !== size.imageWidth || saved.imageHeight !== size.imageHeight) {
      setCorners([]);
      setPoints([]);
      setError('原图尺寸已变化，请重新标定网格和端点');
      if (!saved.invalidated || saved.observedImageWidth !== size.imageWidth || saved.observedImageHeight !== size.imageHeight) {
        update(previous => ({ gridCalibrations: {
          ...previous.gridCalibrations,
          [asset.id]: {
            ...previous.gridCalibrations?.[asset.id], invalidated: 'source-dimensions-changed',
            observedImageWidth: size.imageWidth, observedImageHeight: size.imageHeight,
          },
        } }));
      }
      return;
    }
    try {
      if (saved.invalidated) throw new Error('标定来源已变化，请重新选择网格角点并建立校准');
      if (!saved.gridInPhoto || !saved.cellSizeConfirmed) throw new Error('请重新确认同拍网格和每格尺寸');
      setCalibration(createGridCalibration({ ...saved, ...size }));
      setMode('measurement');
    } catch (reason) {
      setCorners([]);
      setPoints([]);
      setError(reason.message);
    }
  }

  function mark(event) {
    if (template || !imageSize) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const point = [(event.clientX - bounds.left) / bounds.width, (event.clientY - bounds.top) / bounds.height];
    if (point.some(value => value < 0 || value > 1)) return;
    setError('');
    setSavedNow(false);
    if (mode === 'corners') {
      if (corners.length >= 4) return setError('四角已选好，请建立校准或重新选角');
      setCorners(previous => [...previous, point]);
      setCalibration(null);
      setPoints([]);
      return;
    }
    if (points.length >= 2) return setError('端点已选好，可保存或点击重新取点');
    setPoints(previous => [...previous, point]);
  }

  function establish() {
    setError('');
    try {
      if (template) throw new Error('独立网格参考，需与镜架同拍后再测量');
      if (!gridInPhoto || !cellSizeConfirmed) throw new Error('请确认照片内实际包含网格，并用实物尺核实每格尺寸');
      if (!imageSize) throw new Error('请等待原图加载完成');
      const next = createGridCalibration({
        ...imageSize, sourceId: asset.id, sourceUrl: originalUrl(asset), sourceName: asset.name,
        corners, cellMm, columns, rows, gridInPhoto, cellSizeConfirmed, planeConfirmed,
      });
      setCalibration(next);
      setPoints([]);
      setMode('measurement');
      setSavedNow(false);
    } catch (reason) { setError(reason.message); }
  }

  let result = null;
  let measurementError = '';
  if (calibration && points.length === 2) {
    try { result = measureGridPoints({ ...calibration, planeConfirmed }, points, field); }
    catch (reason) { measurementError = reason.message; }
  }

  function save() {
    setError('');
    if (template || !gridInPhoto || !cellSizeConfirmed || !calibration || !result) {
      setError('请先完成当前照片的网格校准与两点测量');
      return;
    }
    const createdAt = new Date().toISOString();
    const record = { ...result, valueMm: Number(result.valueMm.toFixed(3)), createdAt };
    const storedCalibration = { ...calibration, planeConfirmed, points, lastField: field, createdAt };
    update(previous => ({
      gridCalibrations: { ...previous.gridCalibrations, [asset.id]: storedCalibration },
      photoMeasurements: { ...previous.photoMeasurements, [field]: record },
    }));
    setSavedNow(true);
    toast?.('照片参考值已保存，请继续复测模型尺寸');
  }

  const instruction = mode === 'corners'
    ? corners.length < 4 ? '请选择网格区域的' + cornerNames[corners.length] + '角（' + (corners.length + 1) + '/4）' : '请确认格数并建立校准'
    : points.length < 2 ? '请选择待测的第 ' + (points.length + 1) + ' 个端点' : '检查照片换算值后保存';

  return <dialog ref={dialog} className="grid-dialog" aria-label="网格照片校准" onCancel={event => { event.preventDefault(); close(); }}>
    <header className="grid-dialog-header">
      <div><h2>网格照片校准</h2><p>{asset.name}</p></div>
      <button type="button" className="icon-button" aria-label="关闭网格校准" onClick={close}><X size={20}/></button>
    </header>
    <div className="grid-dialog-body">
      <section className="grid-photo-panel">
        <div className="grid-photo-toolbar">
          <span role="status">{template ? '独立网格参考' : instruction}</span>
          <label>显示倍率<select aria-label="网格照片显示倍率" value={zoom} onChange={event => setZoom(Number(event.target.value))}>
            <option value="1">100%</option><option value="1.5">150%</option><option value="2">200%</option><option value="3">300%</option>
          </select></label>
        </div>
        <div className="grid-photo-scroll">
          <div className={'grid-photo' + (template ? ' reference-only' : '')} style={{ width: zoom * 100 + '%' }} data-grid-surface onClick={mark}>
            <img src={originalUrl(asset)} alt={asset.name + '原图'} onLoad={loaded} onError={() => { setError('原图无法打开，请检查素材权限或重新上传'); setImageSize(null); setCalibration(null); }} draggable={false}/>
            {!template && <>
              <svg className="grid-point-lines" viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true">
                {corners.length > 1 && <polyline points={[...corners, ...(corners.length === 4 ? [corners[0]] : [])].map(point => point.join(',')).join(' ')} fill={corners.length === 4 ? '#72b74818' : 'none'} stroke="#365b2e" strokeWidth="2" vectorEffect="non-scaling-stroke"/>}
                {points.length === 2 && <line x1={points[0][0]} y1={points[0][1]} x2={points[1][0]} y2={points[1][1]} stroke="#a65325" strokeWidth="2" vectorEffect="non-scaling-stroke"/>}
              </svg>
              {corners.map(([x, y], index) => <span className="grid-point" key={'c' + index} style={{ left: x * 100 + '%', top: y * 100 + '%' }}>{index + 1}</span>)}
              {points.map(([x, y], index) => <span className="grid-point measurement" key={'p' + index} style={{ left: x * 100 + '%', top: y * 100 + '%' }}>{index ? 'B' : 'A'}</span>)}
            </>}
          </div>
        </div>
        <p className="grid-image-note">保留原图，描点显示在独立图层。{imageSize && imageSize.imageWidth + ' × ' + imageSize.imageHeight + ' px'}</p>
      </section>
      <section className="grid-controls" aria-label="网格校准参数">
        <label>切换校准照片<select value={asset.id} onChange={event => changeAsset(event.target.value)}>{assets.map(item => <option key={item.id} value={item.id}>{viewLabels[item.view] || '照片'} · {item.name}</option>)}</select></label>
        {template ? <p className="grid-notice" role="status">独立网格参考，需与镜架同拍后再测量。</p> : <>
          <div className="grid-config-fields">
            <label>每格尺寸（mm）<input type="number" min="0.001" step="any" value={cellMm} onChange={event => { setCellMm(event.target.value); invalidate(); }}/></label>
            <label>横向格数<input type="number" min="1" max="1000" step="1" value={columns} onChange={event => { setColumns(event.target.value); invalidate(); }}/></label>
            <label>纵向格数<input type="number" min="1" max="1000" step="1" value={rows} onChange={event => { setRows(event.target.value); invalidate(); }}/></label>
          </div>
          <p className="grid-hint">圈选完整矩形区域，填写其中的小格数量。角点顺序为左上 → 右上 → 右下 → 左下。</p>
          <label className="grid-check"><input type="checkbox" checked={gridInPhoto} onChange={event => { setGridInPhoto(event.target.checked); invalidate(); }}/>照片中已实际拍入网格</label>
          <label className="grid-check"><input type="checkbox" checked={cellSizeConfirmed} onChange={event => { setCellSizeConfirmed(event.target.checked); invalidate(); }}/>确认采用上述每格尺寸</label>
          {asset.gridCellEvidence === 'user-declared' && <p className="grid-hint">用户提供的底盘为 1×1 mm 小格，放大后按小格计数。打印或更换底盘后请用实物尺复核。</p>}
          <div className="grid-action-row">
            <button type="button" className="button light" disabled={!corners.length} onClick={() => { setCorners(previous => previous.slice(0, -1)); invalidate(); }}><Undo2 size={14}/>撤销角点</button>
            <button type="button" className="button light" onClick={() => { setCorners([]); invalidate(); }}><RotateCcw size={14}/>重选四角</button>
          </div>
          <button type="button" className="button button-primary grid-full" disabled={!imageSize || corners.length !== 4 || !gridInPhoto || !cellSizeConfirmed} onClick={establish}>建立校准</button>
          <div className="grid-measure-section">
            <label>尺寸字段<select value={field} onChange={event => { setField(event.target.value); setPoints([]); setSavedNow(false); setError(''); }}>
              {dimensionFields.map(([key, title]) => <option value={key} key={key}>{title}</option>)}
            </select></label>
            <label className="grid-check"><input type="checkbox" checked={planeConfirmed} onChange={event => { setPlaneConfirmed(event.target.checked); setSavedNow(false); }}/>网格与待测端点处于同一平面</label>
            <p className="grid-hint">照片平面参考值，镜头畸变与高度差待实测复核。镜腿弯曲长度另行复测。</p>
            <button type="button" className="button light grid-full" disabled={!calibration} onClick={() => { setPoints([]); setMode('measurement'); setSavedNow(false); setError(''); }}>重新取两点</button>
            {result && <div className="grid-result" role="status"><strong>{result.valueMm.toFixed(2)} <small>mm</small></strong><span>{planeConfirmed ? '同平面照片参考' : '网格平面换算值 · 待复测'}</span>{result.extrapolated && <p>端点超出标定区域，请扩大网格圈选范围后复核。</p>}</div>}
            {measurementError && <p className="grid-error" role="alert">{measurementError}</p>}
            <button type="button" className="button button-primary grid-full" disabled={!result} onClick={save}>保存照片参考</button>
            {savedNow && <p className="grid-saved" role="status">照片参考已保存，继续校验模型实测和容差。</p>}
          </div>
        </>}
        {error && <p className="grid-error" role="alert">{error}</p>}
      </section>
    </div>
  </dialog>;
}

export default function GridCalibration({ project, update, toast }) {
  const assets = project.assets.filter(asset => asset.kind === 'image');
  const [assetId, setAssetId] = useState('');
  const [opened, setOpened] = useState(false);
  const asset = assets.find(item => item.id === assetId) || assets.find(item => item.gridVisible && item.view === 'top' && !isTemplate(item)) || assets.find(item => item.gridVisible && !isTemplate(item)) || assets.find(item => item.main && !isTemplate(item)) || assets.find(item => !isTemplate(item)) || assets[0];
  const records = Object.entries(project.photoMeasurements || {}).filter(([, record]) => record && typeof record === 'object');

  useEffect(() => { setOpened(false); setAssetId(''); }, [project.id]);

  function applyMeasurement(field) {
    try {
      const patch = confirmGridMeasurement(project, field, { confirmed: true });
      update(patch);
      toast?.('已带入标称尺寸，可在建模环节使用；生成后继续复测模型');
    } catch (reason) { toast?.(reason.message); }
  }

  return <details className="workspace-details grid-calibration">
    <summary>1×1 mm 网格校准</summary>
    <p className="muted">在同拍原图上选四个网格角，再选两个待测端点。先保存参考值，核对测点和平面后可确认带入建模尺寸。</p>
    <label>校准照片<select value={asset?.id || ''} onChange={event => setAssetId(event.target.value)}>
      {!assets.length && <option value="">请先上传照片</option>}
      {assets.map(item => <option key={item.id} value={item.id}>{viewLabels[item.view] || '照片'} · {item.name}</option>)}
    </select></label>
    {isTemplate(asset) && <p className="panel-note">独立网格参考，需与镜架同拍后再测量。</p>}
    {asset?.gridVisible && <p className="panel-note">本图已拍入 1 mm 底盘网格。底盘上的格子仅标定底盘平面，立起的镜框宽高、悬空镜腿需同平面标尺或实体复测。</p>}
    <button type="button" className="button light full" disabled={!asset} onClick={() => setOpened(true)}><Crosshair size={15}/>打开网格校准</button>
    {records.length > 0 && <ul className="grid-records">{records.map(([key, record]) => {
      const title = dimensionFields.find(([id]) => id === key)?.[1] || key;
      const source = assets.find(item => item.id === record.sourceId);
      const current = sourceMatches(record, source);
      const calibrationCurrent = sameGridCalibration(record, project.gridCalibrations?.[record.sourceId]);
      let status = '照片参考 · 待实体复测';
      if (!current) status = '来源已变化 · 需重校';
      else if (!calibrationCurrent) status = '标定已更改 · 需重测';
      const applied = project.dimensionEvidence?.[key]?.measurementCreatedAt === record.createdAt && Math.abs(Number(project.nominal?.[key]) - record.valueMm) < .0005;
      return <li key={key}><span>{title}</span><strong>{Number.isFinite(record.valueMm) ? record.valueMm.toFixed(2) + ' mm' : '待复测'}</strong><small>{status}</small>
        {current && calibrationCurrent && <div><small>{record.planeConfirmed ? '确认前请核对字段测点口径。' : '同平面尚待确认。'} 当前标称 {project.nominal?.[key] || '未录入'} mm</small><button type="button" className="button light full" disabled={applied || !record.planeConfirmed || record.extrapolated} onClick={() => applyMeasurement(key)}>{applied ? '已带入 · 模型待复测' : '确认带入标称尺寸'}</button></div>}
      </li>;
    })}</ul>}
    <details className="workspace-details grid-capture-guide">
      <summary>网格与单反拍摄说明</summary>
      <ol><li>网格贴平，打印后用实物尺核实小格尺寸，保留完整刻度。</li><li>底盘网格用于同平面俯视参考。测正面宽高时，把网格或标尺放到镜框的测量平面，记录高度与深度差。</li><li>单反固定焦距、曝光和白平衡，保留原图。分别补拍正面、斜视、两侧及俯视。</li><li>透明镜片与反光金属补拍细节，另记实体标称尺寸与容差。</li></ol>
    </details>
    {opened && asset && <GridDialog key={project.id + ':' + asset.id + ':' + originalUrl(asset)} project={project} asset={asset} assets={assets} changeAsset={setAssetId} update={update} toast={toast} close={() => setOpened(false)}/>}
  </details>;
}
