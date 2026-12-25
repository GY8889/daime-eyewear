import React, { useEffect, useRef, useState } from 'react';
import { Check, RotateCcw, ScanLine, Undo2, X } from 'lucide-react';
import { uploadFile } from './api.js';
import { asBlob, imageCanvas } from './photo.js';
import { backgroundMask, maskBounds, subjectFor, subjectMethodVersion } from './subject-photo.js';
import './subject-photo.css';

function SubjectDialog({ project, image, update, toast, onApplied, close }) {
  const dialog = useRef(null);
  const output = useRef(null);
  const source = useRef(null);
  const mask = useRef(null);
  const history = useRef([]);
  const gesture = useRef(null);
  const active = useRef(true);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [tool, setTool] = useState('region');
  const [brush, setBrush] = useState(24);
  const [tolerance, setTolerance] = useState(28);
  const [region, setRegion] = useState([0, 0, 1, 1]);
  const [selection, setSelection] = useState(null);
  const [error, setError] = useState('');
  const [undoCount, setUndoCount] = useState(0);
  const [showOriginal, setShowOriginal] = useState(false);
  const originalVisible = useRef(showOriginal);
  originalVisible.current = showOriginal;
  const [size, setSize] = useState(null);

  useEffect(() => {
    dialog.current.showModal();
    active.current = true;
    async function load() {
      try {
        const original = await imageCanvas(image.url, 1800);
        if (!active.current) return;
        source.current = original;
        const layer = document.createElement('canvas');
        layer.width = original.width; layer.height = original.height;
        mask.current = layer;
        output.current.width = original.width; output.current.height = original.height;
        layer.getContext('2d').fillStyle = '#fff';
        layer.getContext('2d').fillRect(0, 0, layer.width, layer.height);
        setSize([original.width, original.height]);
        const saved = subjectFor(project, image);
        if (saved) {
          const existing = await imageCanvas(saved.url, 1800);
          if (!active.current) return;
          const context = layer.getContext('2d');
          context.clearRect(0, 0, layer.width, layer.height);
          context.drawImage(existing, 0, 0, layer.width, layer.height);
        } else autoMask([0, 0, 1, 1], false);
        draw();
      } catch (reason) { if (active.current) setError(reason.message); }
      finally { if (active.current) setLoading(false); }
    }
    load();
    return () => { active.current = false; dialog.current?.close(); };
  }, []);

  useEffect(() => { draw(); }, [showOriginal]);

  function draw() {
    if (!source.current || !output.current || !mask.current) return;
    const context = output.current.getContext('2d');
    context.clearRect(0, 0, output.current.width, output.current.height);
    context.globalCompositeOperation = 'source-over';
    context.drawImage(source.current, 0, 0);
    if (!originalVisible.current) {
      context.globalCompositeOperation = 'destination-in';
      context.drawImage(mask.current, 0, 0);
      context.globalCompositeOperation = 'source-over';
    }
  }

  function remember() {
    const context = mask.current.getContext('2d', { willReadFrequently: true });
    history.current.push({ pixels: context.getImageData(0, 0, mask.current.width, mask.current.height), region: [...region] });
    if (history.current.length > 8) history.current.shift();
    setUndoCount(history.current.length);
  }

  function autoMask(nextRegion = region, keepUndo = true) {
    if (!source.current || !mask.current) return;
    try {
      const pixels = source.current.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, source.current.width, source.current.height);
      const result = backgroundMask(pixels, { region: nextRegion, tolerance: +tolerance });
      if (keepUndo) remember();
      const context = mask.current.getContext('2d');
      const layer = context.createImageData(mask.current.width, mask.current.height);
      for (let index = 0; index < result.alpha.length; index++) {
        layer.data[index * 4] = layer.data[index * 4 + 1] = layer.data[index * 4 + 2] = 255;
        layer.data[index * 4 + 3] = result.alpha[index];
      }
      context.putImageData(layer, 0, 0);
      setRegion(nextRegion); setError(''); draw();
    } catch (reason) { setError(reason.message); }
  }

  function point(event) {
    const rect = output.current.getBoundingClientRect();
    return [Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)), Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height))];
  }

  function paint(from, to) {
    const context = mask.current.getContext('2d');
    context.globalCompositeOperation = tool === 'erase' ? 'destination-out' : 'source-over';
    context.strokeStyle = '#fff'; context.fillStyle = '#fff';
    context.lineWidth = brush * mask.current.width / 600;
    context.lineCap = 'round'; context.lineJoin = 'round';
    context.beginPath(); context.moveTo(from[0] * mask.current.width, from[1] * mask.current.height);
    context.lineTo(to[0] * mask.current.width, to[1] * mask.current.height); context.stroke();
    context.beginPath(); context.arc(to[0] * mask.current.width, to[1] * mask.current.height, context.lineWidth / 2, 0, Math.PI * 2); context.fill();
    context.globalCompositeOperation = 'source-over'; draw();
  }

  function down(event) {
    if (loading || saving || showOriginal || !mask.current) return;
    event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId);
    const start = point(event); gesture.current = { start, previous: start };
    if (tool === 'region') setSelection([start[0], start[1], 0, 0]);
    else { remember(); paint(start, start); }
  }

  function move(event) {
    if (!gesture.current) return;
    const next = point(event);
    if (tool === 'region') {
      const start = gesture.current.start;
      setSelection([Math.min(start[0], next[0]), Math.min(start[1], next[1]), Math.abs(start[0] - next[0]), Math.abs(start[1] - next[1])]);
    } else paint(gesture.current.previous, next);
    gesture.current.previous = next;
  }

  function up(event) {
    if (!gesture.current) return;
    if (tool === 'region') {
      const start = gesture.current.start, end = point(event);
      const selected = [Math.min(start[0], end[0]), Math.min(start[1], end[1]), Math.abs(start[0] - end[0]), Math.abs(start[1] - end[1])];
      if (selected[2] > .02 && selected[3] > .02) autoMask(selected);
      else setError('请拖动框选完整眼镜范围');
      setSelection(null);
    }
    gesture.current = null;
  }

  async function save() {
    setSaving(true); setError('');
    try {
      const context = mask.current.getContext('2d', { willReadFrequently: true });
      const pixels = context.getImageData(0, 0, mask.current.width, mask.current.height).data;
      const alpha = new Uint8ClampedArray(pixels.length / 4);
      for (let index = 0; index < alpha.length; index++) alpha[index] = pixels[index * 4 + 3];
      const metrics = maskBounds(alpha, mask.current.width, mask.current.height);
      if (metrics.visibleFraction > .995) throw new Error('请先框选眼镜范围或擦除环境，再保存主体');
      const resultCanvas = document.createElement('canvas');
      resultCanvas.width = source.current.width; resultCanvas.height = source.current.height;
      const resultContext = resultCanvas.getContext('2d');
      resultContext.drawImage(source.current, 0, 0);
      resultContext.globalCompositeOperation = 'destination-in'; resultContext.drawImage(mask.current, 0, 0);
      const blob = await asBlob(resultCanvas);
      if (!active.current) return;
      const file = await uploadFile(new File([blob], image.name.replace(/\.[^.]+$/, '') + '-眼镜主体.png', { type: 'image/png' }));
      if (!active.current) return;
      const record = { sourceUrl: image.url, url: file.url, imageWidth: resultCanvas.width, imageHeight: resultCanvas.height, ...metrics, region, tolerance: +tolerance, reviewed: true, methodVersion: subjectMethodVersion, createdAt: new Date().toISOString() };
      update(previous => {
        const current = previous.assets.find(asset => asset.id === image.id);
        return current?.url === image.url ? { subjects: { ...previous.subjects, [image.id]: record } } : {};
      });
      toast?.('眼镜主体已保存，原图保留'); onApplied?.(record); close();
    } catch (reason) { if (active.current) setError(reason.message); }
    finally { if (active.current) setSaving(false); }
  }

  return <dialog className="subject-dialog" ref={dialog} aria-label="眼镜主体提取" onCancel={event => { event.preventDefault(); if (!saving) close(); }}>
    <header className="subject-dialog-header"><div><h2>提取眼镜主体</h2><p>{image.name}</p></div><button className="icon-button" type="button" aria-label="关闭主体提取" disabled={saving} onClick={close}><X size={20}/></button></header>
    <div className="subject-dialog-body">
      <section className="subject-editor-main"><div className="subject-tools">
        {[['region', '框选眼镜'], ['erase', '擦除环境'], ['keep', '保留细节']].map(([value, label]) => <button className={'button light' + (tool === value ? ' selected' : '')} type="button" key={value} aria-pressed={tool === value} onClick={() => { setTool(value); setShowOriginal(false); }}>{label}</button>)}
        <button className="button light" type="button" aria-pressed={showOriginal} onClick={() => setShowOriginal(value => !value)}>{showOriginal ? '查看主体' : '查看原图'}</button>
      </div><div className="subject-editor-scroll"><div className="subject-editor-surface">
        <canvas ref={output} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { gesture.current = null; setSelection(null); }}/>
        {selection && <span className="subject-selection" style={{ left: selection[0] * 100 + '%', top: selection[1] * 100 + '%', width: selection[2] * 100 + '%', height: selection[3] * 100 + '%' }}/>} 
      </div></div>{loading && <p role="status">正在读取照片并分析背景…</p>}</section>
      <aside className="subject-controls"><p>先拖动框选完整眼镜，避开底盘和周围物品。再检查镜框边缘、透明镜片和 Logo，用画笔修正。</p>
        <label>去底强度 <output>{tolerance}</output><input type="range" min="5" max="70" value={tolerance} onChange={event => setTolerance(+event.target.value)}/></label>
        <button type="button" className="button light" disabled={loading || saving} onClick={() => autoMask()}><ScanLine size={15}/>重新自动去底</button>
        <label>画笔大小 <output>{brush}</output><input type="range" min="3" max="100" value={brush} onChange={event => setBrush(+event.target.value)}/></label>
        <div className="subject-tools"><button className="button light" type="button" disabled={!undoCount || saving} onClick={() => { const prior = history.current.pop(); mask.current.getContext('2d').putImageData(prior.pixels, 0, 0); setRegion(prior.region); setUndoCount(history.current.length); draw(); }}><Undo2 size={14}/>撤销</button>
        <button className="button light" type="button" disabled={loading || saving} onClick={() => { remember(); const context = mask.current.getContext('2d'); context.clearRect(0, 0, mask.current.width, mask.current.height); context.fillStyle = '#fff'; context.fillRect(0, 0, mask.current.width, mask.current.height); setRegion([0, 0, 1, 1]); draw(); }}><RotateCcw size={14}/>还原</button></div>
        {size && <small>{size[0]} × {size[1]} px · 透明 PNG，保留原比例</small>}
        {error && <p className="subject-error" role="alert">{error}</p>}
        <button className="button button-primary" type="button" disabled={loading || saving || !size} onClick={save}><Check size={16}/>{saving ? '正在保存…' : '保存眼镜主体'}</button>
      </aside>
    </div>
  </dialog>;
}

export default function SubjectEditor({ project, image, update, toast, onApplied, onClose, openSignal = 0 }) {
  const [opened, setOpened] = useState(openSignal > 0);
  const signal = useRef(openSignal);
  const identity = useRef(project.id + ':' + image?.id + ':' + image?.url);
  const saved = subjectFor(project, image);
  useEffect(() => { if (openSignal !== signal.current) { signal.current = openSignal; if (openSignal) setOpened(true); } }, [openSignal]);
  useEffect(() => {
    const current = project.id + ':' + image?.id + ':' + image?.url;
    if (identity.current !== current) { identity.current = current; setOpened(false); }
  }, [project.id, image?.id, image?.url]);
  if (!image || image.kind !== 'image') return null;
  return <div className="subject-entry"><button type="button" className="button light full" onClick={() => setOpened(true)}><ScanLine size={15}/>{saved ? '修正眼镜主体' : '提取眼镜主体'}</button>
    {saved && <small>已提取主体，可继续修正边缘。</small>}
    {opened && <SubjectDialog key={project.id + ':' + image.id + ':' + image.url} project={project} image={image} update={update} toast={toast} onApplied={onApplied} close={() => { setOpened(false); onClose?.(); }}/>} 
  </div>;
}
