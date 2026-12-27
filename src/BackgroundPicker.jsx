import React from 'react';
import {Palette} from 'lucide-react';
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
    <i aria-hidden="true" className={background==='transparent'?'checker-background':undefined} style={background==='transparent'?undefined:{backgroundColor:background}}/>
  </label>;
}
