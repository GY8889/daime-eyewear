import React, { useEffect, useRef, useState } from 'react';
import { Check, FileText, Glasses, Plus, Search, X } from 'lucide-react';

const normalize = value => value.normalize('NFKC').toLowerCase();

function ProjectOption({ project, active, storeId, example, onChoose }) {
  const preview = project.assets.find(asset => asset.kind === 'image' && asset.main)
    || project.assets.find(asset => asset.kind === 'image' && !asset.referenceOnly);
  const state = example ? null : project.referenceOnly ? '内部资料' : project.release ? '已有发布版本'
    : project.storeSync?.storeId === storeId ? '已保存到门店'
    : project.externalViewer && !project.model && !project.parameters ? '外部参考' : '工作台草稿';

  return <button type="button" className="project-option" aria-current={active || undefined} onClick={() => onChoose(project)}>
    <span className="project-option-thumb">
      {example || project.referenceOnly ? <FileText size={23} aria-hidden="true"/> : <Glasses size={24} aria-hidden="true"/>}
      {preview && <img src={preview.url} alt="" loading="lazy" onError={event => { event.currentTarget.hidden = true; }}/>}
    </span>
    <span className="project-option-name"><strong>{project.name}</strong><small>{project.referenceOnly ? project.assets.length + ' 项文件' : project.sku + ' · ' + project.assets.length + ' 项素材'}</small></span>
    <span className="project-option-state">{state}{active && <Check size={15} aria-label="当前款式"/>}</span>
  </button>;
}

export default function ProjectPicker({ projects, examples, currentId, storeId, onClose, onChoose, onExample, onCreate }) {
  const [search, setSearch] = useState('');
  const dialog = useRef(null);
  const input = useRef(null);
  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    if (matchMedia('(pointer: fine)').matches) input.current.focus();
    return () => { if (element.open) element.close(); };
  }, []);

  function finish(action, project) {
    dialog.current.close();
    action(project);
  }

  const terms = normalize(search).trim().split(/\s+/).filter(Boolean);
  const matches = project => {
    const values = normalize([project.name, project.sku, project.category, project.color].join(' '));
    return terms.every(term => values.includes(term));
  };
  const available = projects.filter(project => !examples.some(example => example.id === project.id) && matches(project));
  const references = examples.map(example => projects.find(project => project.id === example.id) || example).filter(matches);

  return <dialog ref={dialog} className="project-picker" aria-labelledby="project-picker-title" onCancel={event => {
    event.preventDefault();
    finish(onClose);
  }} onClick={event => { if (event.target === dialog.current) finish(onClose); }}>
    <div className="project-picker-inner">
      <header className="project-picker-heading">
        <h2 id="project-picker-title">工作台款式</h2>
        <button className="icon-button" type="button" aria-label="关闭款式列表" onClick={() => finish(onClose)}><X size={20}/></button>
      </header>
      <label className="project-picker-search">
        <Search size={18} aria-hidden="true"/>
        <input ref={input} type="search" aria-label="搜索款名或款号" placeholder="搜索款名或款号" value={search} onChange={event => setSearch(event.target.value)} onKeyDown={event => {
          if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
            event.preventDefault();
            finish(onClose);
          }
        }}/>
      </label>
      <div className="project-picker-list">
        {available.map(project => <ProjectOption key={project.id} project={project} active={project.id === currentId} storeId={storeId} onChoose={item => finish(item.id === currentId ? onClose : onChoose, item)}/>)}
        {references.length > 0 && <section className="project-picker-references" aria-label="图纸参考">
          <h3>图纸参考</h3>
          {references.map(project => <ProjectOption key={project.id} project={project} active={project.id === currentId} example onChoose={item => finish(onExample, item)}/>)}
        </section>}
        {!available.length && !references.length && <div className="project-picker-empty" role="status"><p>没有找到匹配的款式</p><button type="button" className="button" onClick={() => { setSearch(''); input.current.focus(); }}>清除搜索</button></div>}
      </div>
      <footer className="project-picker-footer"><button type="button" className="button button-primary" onClick={() => finish(onCreate)}><Plus size={16}/>新建款式</button></footer>
    </div>
  </dialog>;
}
