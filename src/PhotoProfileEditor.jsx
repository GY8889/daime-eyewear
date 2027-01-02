import { useEffect, useRef, useState } from 'react';
import { Check, ScanLine, Undo2, X } from 'lucide-react';
import { normalizePhotoContour } from './photo-model.js';
import { viewLabels } from './project.js';
import './photo-profile.css';

const sideNames = { Left: '左镜腿', Right: '右镜腿' };
const stepNames = { front: '镜框外轮廓', leftLens: '左镜片开口', rightLens: '右镜片开口', side: '侧面弯折', top: '俯视收弯' };
const faceFields = { front: 'frontOutline', leftLens: 'leftLens', rightLens: 'rightLens' };
const zoomLevels = [100, 150, 200, 300];
const matches = (record, asset) => Boolean(asset && record?.assetId === asset.id && record.sourceUrl === asset.url);
const bounded = value => Math.min(1, Math.max(0, value));

function choicesFor(project, front, kind, side) {
  if (faceFields[kind]) return front ? [front] : [];
  const preferredSide = side.toLowerCase();
  const preferredViews = kind === 'side' ? [preferredSide, 'side', 'detail'] : ['top', 'detail'];
  return project.assets.filter(asset => asset.kind === 'image' && asset.id !== front?.id &&
    !asset.referenceOnly && !asset.part && preferredViews.includes(asset.view))
    .sort((a, b) => preferredViews.indexOf(a.view) - preferredViews.indexOf(b.view));
}

function directionFor(points, size) {
  if (points.length < 2 || !size) return null;
  const [startX, startY] = points[0];
  const [endX, endY] = points.at(-1);
  const dx = (endX - startX) * size.imageWidth;
  const dy = (endY - startY) * size.imageHeight;
  return { alongX: Math.abs(dx) >= Math.abs(dy), dx, dy };
}

function validate(points, size, kind, inward) {
  if (!size) throw new Error('请等照片加载完成后再保存。');
  if (faceFields[kind]) {
    normalizePhotoContour(points);
    return;
  }
  if (points.length < 3) throw new Error('请至少标记铰链中心、镜腿弯折处和尾端三个点。');
  const { alongX, dx, dy } = directionFor(points, size);
  if (kind === 'side' && !alongX) throw new Error('请换用镜腿接近水平的侧面照片，再从铰链描向尾端。');
  const longitudinalIndex = alongX ? 0 : 1;
  const extent = alongX ? dx : dy;
  const pixelSize = alongX ? size.imageWidth : size.imageHeight;
  if (Math.abs(extent) < pixelSize * .08) throw new Error('铰链与尾端距离过近，请检查两端标记或换一张近照。');
  const progresses = points.slice(1).every((point, index) =>
    (point[longitudinalIndex] - points[index][longitudinalIndex]) * Math.sign(extent) * pixelSize > .5);
  if (!progresses) throw new Error('标点应连续从铰链走向尾端。请移开重复点或撤销回折的点。');
  if (kind === 'top' && !inward) throw new Error('请选择照片上朝向眼镜中线的一侧。');
}

function TracingDialog({ asset, available, kind, side, record, onAsset, onClose, onSave, onRemove }) {
  const dialog = useRef(null);
  const surface = useRef(null);
  const drag = useRef(null);
  const previous = matches(record, asset) ? record : null;
  const [points, setPoints] = useState(() => previous?.points || []);
  const [history, setHistory] = useState([]);
  const [size, setSize] = useState(null);
  const [zoom, setZoom] = useState(100);
  const [inwardChoice, setInwardChoice] = useState(() => previous?.inward ? { sign: previous.inward, alongX: directionFor(previous.points, previous)?.alongX } : null);
  const [error, setError] = useState('');
  const [heightMm, setHeightMm] = useState(() => previous?.heightMm?.toString() || '');
  const [tipPercent, setTipPercent] = useState(() => previous?.tipStart == null ? '' : String(Number((previous.tipStart * 100).toFixed(2))));
  const title = (side ? sideNames[side] + ' · ' : '') + stepNames[kind];
  const direction = directionFor(points, size);
  const inward = inwardChoice?.alongX === direction?.alongX ? inwardChoice?.sign || 0 : 0;
  const maxPoints = faceFields[kind] ? 160 : 40;

  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => { if (element.open) element.close(); };
  }, []);

  function finish(action, value) {
    dialog.current.close();
    action(value);
  }

  function change(next) {
    setHistory(values => [...values.slice(-49), points]);
    setPoints(next);
    setError('');
  }

  function pointerPoint(event) {
    const { left, top, width, height } = surface.current.getBoundingClientRect();
    return [bounded((event.clientX - left) / width), bounded(1 - (event.clientY - top) / height)];
  }

  function save() {
    try {
      validate(points, size, kind, inward);
      if (heightMm && !(Number(heightMm) >= .5 && Number(heightMm) <= 20)) throw new Error('镜腿高度须在 0.5–20 mm 之间。');
      if (tipPercent && !(Number(tipPercent) >= 50 && Number(tipPercent) <= 95)) throw new Error('脚套起点须在铰链至尾端的 50–95% 之间。');
      const evidence = {
        origin: 'manual', assetId: asset.id, sourceUrl: asset.url, originalUrl: asset.originalUrl || asset.url, points, ...size,
        ...(kind === 'top' && { inward }),
      };
      if (kind === 'side' && heightMm) evidence.heightMm = Number(heightMm);
      else delete evidence.heightMm;
      if (!faceFields[kind] && tipPercent) evidence.tipStart = Number(tipPercent) / 100;
      else delete evidence.tipStart;
      finish(onSave, evidence);
    } catch (reason) { setError(reason.message); }
  }

  return <dialog ref={dialog} className="photo-profile-dialog" aria-label={title} onCancel={event => {
    event.preventDefault();
    finish(onClose);
  }}>
    <header className="photo-profile-dialog-heading">
      <div><h2>{title}</h2><p>{asset.name}</p></div>
      <button type="button" className="icon-button" aria-label="关闭描点" onClick={() => finish(onClose)}><X size={20}/></button>
    </header>
    <div className="photo-profile-dialog-body">
      <section className="photo-profile-image">
        <div className="photo-profile-toolbar">
          <span aria-live="polite">{points.length} 个点</span>
          <label>照片倍率<select value={zoom} onChange={event => setZoom(Number(event.target.value))}>
            {zoomLevels.map(value => <option key={value} value={value}>{value}%</option>)}
          </select></label>
        </div>
        <div className="photo-profile-scroll">
          <div ref={surface} className="photo-profile-surface" style={{ width: zoom + '%' }} onClick={event => {
            if (!size) return;
            if (points.length >= maxPoints) {
              setError('已达到本视图的标点上限。可拖动、撤销或清空后重画。');
              return;
            }
            change([...points, pointerPoint(event)]);
          }}>
            <img src={asset.url} alt={asset.name} draggable={false} onLoad={event => {
              const { naturalWidth: imageWidth, naturalHeight: imageHeight } = event.currentTarget;
              setSize({ imageWidth, imageHeight });
              if (previous?.imageWidth && (previous.imageWidth !== imageWidth || previous.imageHeight !== imageHeight)) {
                setPoints([]);
                setInwardChoice(null);
                setTipPercent('');
                setError('照片的像素尺寸已变化，请重新描点。');
              }
            }} onError={() => { setError('照片无法打开，请更换素材或重新上传。'); setSize(null); }}/>
            {!!points.length && <svg className="photo-profile-overlay" viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true">
              {faceFields[kind] && points.length >= 3 ? <polygon points={points.map(([x, y]) => x + ',' + (1 - y)).join(' ')}
                fill="#365b2e16" stroke="#20593e" strokeWidth="2" vectorEffect="non-scaling-stroke"/>
                : <polyline points={points.map(([x, y]) => x + ',' + (1 - y)).join(' ')}
                  fill="none" stroke="#20593e" strokeWidth="2" vectorEffect="non-scaling-stroke"/>}
            </svg>}
            {points.map(([x, y], index) => <button type="button" key={index} className="photo-profile-marker"
              aria-label={'描点 ' + (index + 1)} style={{ left: x * 100 + '%', top: (1 - y) * 100 + '%' }}
              onClick={event => event.stopPropagation()} onPointerDown={event => {
                if (event.button !== 0 || drag.current) return;
                event.currentTarget.setPointerCapture(event.pointerId);
                drag.current = { id: event.pointerId, points, changed: false };
              }} onPointerMove={event => {
                if (drag.current?.id !== event.pointerId) return;
                const next = pointerPoint(event);
                drag.current.changed = true;
                setPoints(values => values.map((value, i) => i === index ? next : value));
                setError('');
              }} onLostPointerCapture={event => {
                if (drag.current?.id !== event.pointerId) return;
                const original = drag.current.points;
                if (drag.current.changed) setHistory(values => [...values.slice(-49), original]);
                drag.current = null;
              }} onKeyDown={event => {
                const offset = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[event.key];
                if (!offset) return;
                event.preventDefault();
                const step = event.shiftKey ? .01 : .002;
                change(points.map((value, i) => i === index ? value.map((coordinate, axis) => bounded(coordinate + offset[axis] * step)) : value));
              }}>{index + 1}</button>)}
          </div>
        </div>
      </section>
      <section className="photo-profile-controls">
        {available.length > 1 && <label>参考照片<select value={asset.id} onChange={event => onAsset(event.target.value)}>
          {available.map(item => <option value={item.id} key={item.id}>{viewLabels[item.view] || '照片'} · {item.name}</option>)}
        </select></label>}
        <p className="photo-profile-instructions">{kind === 'front'
          ? '沿整个镜框的外边缘依次描点，经过中梁并绕回起点。角、弧线和外侧连接处多取点。镜腿和背景略过，起点无需重复。'
          : faceFields[kind] ? '沿该侧镜片与镜圈的内边界依次描点，直到绕回起点。按照片所见区分左右，起点无需重复。'
          : '从这一侧的铰链中心开始，沿镜腿中线依次标记笔直段、弯折处和尾端。画面若有两根镜腿，请只描所选一根。'}</p>
        {kind === 'top' && <label>照片里朝眼镜中线的方向<select value={inward} disabled={!direction} onChange={event => {
          setInwardChoice({ sign: Number(event.target.value), alongX: direction.alongX });
          setError('');
        }}>
          <option value={0}>先描点，再请选择方向</option>
          <option value={1}>{direction?.alongX ? '朝照片上方 ↑' : '朝照片右方 →'}</option>
          <option value={-1}>{direction?.alongX ? '朝照片下方 ↓' : '朝照片左方 ←'}</option>
        </select></label>}
        {!faceFields[kind] && <details className="workspace-details photo-profile-measures" open={Boolean(previous?.heightMm || previous?.tipStart)}>
          <summary>镜腿细节（选填）</summary>
          {kind === 'side' && <label>镜腿竖向高度（mm）<input type="number" min=".5" max="20" step=".1" value={heightMm} onChange={event => {
            setHeightMm(event.target.value);
            setError('');
          }} placeholder="实物测量值"/></label>}
          <label>脚套起点（%）<input type="number" min="50" max="95" step=".1" value={tipPercent} onChange={event => {
            setTipPercent(event.target.value);
            setError('');
          }} placeholder="50–95"/></label>
          <p className="muted">铰链为 0%，镜腿尾端为 100%。填脚套与镜腿相接的位置。</p>
        </details>}
        <p className="muted">点照片新增，拖动编号可微调。桌面也可用方向键移动已聚焦的点。</p>
        <div className="photo-profile-actions">
          <button type="button" className="button light" disabled={!history.length && !points.length} onClick={() => {
            setPoints(history.at(-1) || points.slice(0, -1));
            setHistory(values => values.slice(0, -1));
            setError('');
          }}><Undo2 size={15}/>撤销</button>
          <button type="button" className="button light" disabled={!points.length} onClick={() => change([])}>清空标点</button>
        </div>
        {error && <p className="photo-profile-error" role="alert">{error}</p>}
        <button type="button" className="button button-primary full" disabled={!size} onClick={save}><Check size={16}/>保存描点</button>
        {previous && <button type="button" className="button light full" onClick={() => finish(onRemove)}>移除这组描点</button>}
      </section>
    </div>
  </dialog>;
}

export default function PhotoProfileEditor({ project, front, evidence = {}, onChange }) {
  const [active, setActive] = useState(null);
  const current = faceFields[active?.kind] ? evidence[faceFields[active.kind]] : evidence.profiles?.[active?.side]?.[active?.kind];
  const choices = active ? choicesFor(project, front, active.kind, active.side) : [];
  const asset = choices.find(item => item.id === active?.assetId)
    || choices.find(item => matches(current, item))
    || choices[0];

  function update(record) {
    if (!active) return;
    if (faceFields[active.kind]) onChange({ ...evidence, [faceFields[active.kind]]: record || null });
    else onChange({
      ...evidence, profiles: {
        ...evidence.profiles,
        [active.side]: { ...evidence.profiles?.[active.side], [active.kind]: record || null },
      },
    });
    setActive(null);
  }

  function control(kind, side) {
    const candidates = choicesFor(project, front, kind, side);
    const record = faceFields[kind] ? evidence[faceFields[kind]] : evidence.profiles?.[side]?.[kind];
    const saved = candidates.some(item => matches(record, item));
    const label = (side ? sideNames[side] + ' · ' : '') + stepNames[kind];
    return <button type="button" className="button light photo-profile-control" aria-label={label} key={kind} disabled={!candidates.length}
      onClick={() => setActive({ kind, side })}>
      <span>{stepNames[kind]}</span>
      <small>{record?.origin==='oblique' ? '斜视估算' : saved ? '已描点' : record ? '照片已变' : candidates.length ? '可描点' : '待补照片'}</small>
    </button>;
  }

  return <section className="photo-profile-editor" aria-label="多视图细节描点">
    <h3><ScanLine size={16} aria-hidden="true"/>多视图细节描点</h3>
    <p className="muted">用同款正面、两侧和俯视照片补轮廓。以正面照片所见的左右区分镜腿。缺少的视角仍采用近似，尺寸在校验中另行核对。</p>
    {control('front')}
    <details className="workspace-details"><summary>手动校正左右开口</summary>
      <div className="photo-profile-side"><div>{control('leftLens')}{control('rightLens')}</div></div>
    </details>
    {Object.entries(sideNames).map(([side, label]) => <div className="photo-profile-side" key={side} role="group" aria-label={label}>
      <strong>{label}</strong><div>{control('side', side)}{control('top', side)}</div>
    </div>)}
    {active && asset?.url && <TracingDialog key={project.id + ':' + asset.id + ':' + asset.url} asset={asset} available={choices} kind={active.kind} side={active.side}
      record={current} onAsset={assetId => setActive(previous => ({ ...previous, assetId }))}
      onClose={() => setActive(null)} onSave={update} onRemove={() => update(null)}/>}
  </section>;
}
