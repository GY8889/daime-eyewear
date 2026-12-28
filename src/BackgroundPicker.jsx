import React,{useRef} from 'react';
import {ChevronDown,Palette} from 'lucide-react';
import {backgroundPresets} from './backgrounds.js';

export default function BackgroundPicker({selection,background,recommendation,onChange,compact=false}) {
  return <label className={'background-picker'+(compact?' compact':'')}>
    <Palette size={14} aria-hidden="true"/>
    <span>背景</span>
    <select aria-label="3D背景预设" value={selection} onChange={event=>{
      const id=event.target.value;
      onChange(id,id==='auto'?recommendation.color:backgroundPresets.find(preset=>preset.id===id).color);
    }}>
      <option value="auto">自动 · {recommendation.label}</option>
      {backgroundPresets.map(item=><option value={item.id} key={item.id}>{item.label}</option>)}
      {selection==='custom' && <option value="custom" disabled>自定义纯色</option>}
    </select>
    {compact ? <ChevronDown size={11} aria-hidden="true"/>
      : <i aria-hidden="true" className={background==='transparent'?'checker-background':undefined} style={background==='transparent'?undefined:{backgroundColor:background}}/>}
  </label>;
}

export function PhotoBackgroundPicker({choice,image,disabled,onChange,onUpload}) {
  const input = useRef(null);
  return <><label className="background-picker compact">
    <Palette size={14} aria-hidden="true"/>
    <span>背景</span>
    <select aria-label="照片背景" value={choice} disabled={disabled} onChange={event=>{
      const value=event.target.value;
      if (value==='upload') input.current.click();
      else onChange(value);
    }}>
      <option value="original">原图背景</option>
      {backgroundPresets.map(item=><option value={item.id} key={item.id}>{item.label}</option>)}
      {image && <option value="image">已上传的背景照片</option>}
      <option value="upload">上传背景照片…</option>
    </select>
    <ChevronDown size={11} aria-hidden="true"/>
    </label>
    <input hidden ref={input} type="file" aria-label="背景照片文件" accept="image/jpeg,image/png,image/webp" onChange={event=>{
      const file=event.target.files[0];
      event.target.value='';
      if (file) onUpload(file);
    }}/>
  </>;
}
