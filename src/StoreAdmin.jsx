import React, { useEffect, useRef, useState } from 'react'
import { Box, ChevronRight, CirclePlus, ClipboardList, ExternalLink, Megaphone, MoreHorizontal, Package, QrCode, Radio, Search, SlidersHorizontal, Store, X } from 'lucide-react'
import './store.css'

const sections = [['sku', 'SKU', Box], ['publish', '发布记录', Radio], ['growth', '推广与奖励', Megaphone], ['orders', '订单', ClipboardList]]
const stateName = {
  site_success: '独立站已发布', withdrawn: '已撤回', missing_credentials: '缺少授权', missing_qualification: '待补资质',
  sandbox_success: '测试环境已发布', production_success: '正式环境已发布', failed: '失败', running: '执行中',
  pending: '待付款', paid: '已付款', expired: '已超时', cancelled: '已取消', test_credited: '测试已到账', recorded: '已记录',
  verified_visit: '服务端有效访问', system_completed: '系统分享已完成', saved: '已保存图片', platform_client_reported: '设备报告平台已返回',
}
const dimensions = [['a','盒宽 A'], ['b','盒高 B'], ['dbl','镜片间距 DBL'], ['temple','镜腿长'], ['width','总外宽']]
const platformFields = {taobao:['categoryId','brandId','qualificationId'],jd:['categoryId','brandId','qualificationId'],pdd:['categoryId','goodsType','qualificationId'],douyin:['categoryId','brandId','qualificationId']}
const platformNames = {taobao:'淘宝天猫',jd:'京东',pdd:'拼多多',douyin:'抖音'}
const fieldNames = {categoryId:'类目编号', brandId:'品牌编号', qualificationId:'资质编号', goodsType:'商品类型'}
const emptySku = {sku:'',name:'',color:'',category:'',price:'',stock:0,fitMin:'',fitMax:'',fitPenalty:4,description:'',isNew:true,catalogOpen:false,dimensions:{}}
const emptyCampaign = {name:'',trigger:'visit',kind:'points',amount:10,perOwner:5,total:50,hours:72,active:true}

export async function storeRequest(url, method = 'GET', payload) {
  const response = await fetch('/api/manage/' + url, {
    method, headers: payload ? {'Content-Type': 'application/json'} : undefined,
    body: payload ? JSON.stringify(payload) : undefined,
  })
  const body = await response.json()
  if (!response.ok) throw new Error(body.error || '操作失败')
  return body
}

function dates(value) {
  return value ? new Date(value).toLocaleString('zh-CN', {hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'}) : '—'
}

function cash(n) { return '¥' + Number(n).toFixed(2) }

function Badge({children, mode = ''}) { return <span className={'sa-badge ' + mode}>{children}</span> }

function Empty({children}) { return <div className="sa-empty">{children}</div> }

function Disclosure({className = '', label, icon: Icon = MoreHorizontal, children, closeOnAction = false}) {
  return <details className={'sa-disclosure ' + className}
    onBlur={event => {
      if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false
    }}
    onKeyDown={event => {
      if (event.key === 'Escape' && event.currentTarget.open) {
        event.stopPropagation()
        event.currentTarget.open = false
        event.currentTarget.querySelector('summary').focus()
      }
    }}>
    <summary className="sa-button"><Icon size={16}/>{label}</summary>
    <div className="sa-disclosure-content" onClick={event => {
      const control = event.target.closest('button, a')
      if (closeOnAction && control) {
        const disclosure = event.currentTarget.closest('details')
        disclosure.open = false
        disclosure.querySelector('summary').focus()
      }
    }}>{children}</div>
  </details>
}

const skuFilters = [['all','全部'], ['new','新品'], ['ready','现货'], ['stock','库存']]
const skuSorts = [['default','最近录入'], ['available','可售库存从高到低'], ['price','售价从低到高']]
const skuListings = [['all','全部商品'], ['listed','已上架'], ['unlisted','待上架']]

function activeRelease(row) {
  return row.versions?.find(version => version.releaseId && version.active)
}

function searchText(value) {
  return String(value ?? '').normalize('NFKC').toLowerCase()
}

function TextField({label, value, change, type = 'text', ...props}) {
  return <label className="sa-field"><span>{label}</span><input type={type} value={value ?? ''} onChange={event => change(event.target.value)} {...props}/></label>
}

function Dialog({title, onClose, children}) {
  const dialog = useRef(null)
  useEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => element.close()
  }, [])
  return <dialog ref={dialog} aria-label={title} className="sa-dialog"
    onCancel={event => { event.preventDefault(); onClose() }}
    onClick={event => { if (event.target === event.currentTarget) onClose() }}>
    <div className="sa-dialog-inner">
      <header><h2>{title}</h2><button type="button" className="sa-icon" aria-label="关闭" onClick={onClose}><X size={20}/></button></header>
      {children}
    </div>
  </dialog>
}

function SkuEditor({initial, operation, close, canPublish}) {
  const [draft, setDraft] = useState(initial || emptySku)
  const field = (key, value) => setDraft(old => ({...old, [key]:value}))
  const [channels, setChannels] = useState(['site'])
  const [links, setLinks] = useState(null)
  const [localError, setLocalError] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(event, publishing) {
    event.preventDefault()
    setBusy(true)
    setLocalError('')
    try {
      const result = await operation(draft, publishing ? channels : null)
      if (publishing) setLinks(result)
      else close()
    } catch (error) { setLocalError(error.message) }
    finally { setBusy(false) }
  }
  return <Dialog title={initial ? '编辑 SKU' : '新建 SKU'} onClose={close}>
    <form onInvalid={event => { const disclosure = event.target.closest('details'); if (disclosure) disclosure.open = true }} onSubmit={event => submit(event, false)}>
      <div className="sa-editgrid">
        <TextField label="款名" value={draft.name} change={value => field('name', value)} required/>
        <TextField label="SKU 编码" value={draft.sku} change={value => field('sku', value)} required/>
        <TextField label="款色" value={draft.color} change={value => field('color', value)}/>
        <TextField label="品类" value={draft.category} change={value => field('category', value)}/>
        <TextField label="售价（元）" type="number" min="0" step="0.01" value={draft.price} change={value => field('price', value)}/>
        <TextField label="账面库存" type="number" min="0" value={draft.stock} change={value => field('stock', value)} required/>
        <TextField label="商品说明" value={draft.description} change={value => field('description', value)}/>
      </div>
      <div className="sa-tools">
        <label><input type="checkbox" checked={draft.isNew === true} onChange={event => field('isNew', event.target.checked)}/> 新品</label>
        <label><input type="checkbox" checked={draft.catalogOpen === true} onChange={event => field('catalogOpen', event.target.checked)}/> 向下级门店开放选品</label>
      </div>
      <details className="sa-platform">
        <summary>商品素材</summary>
        <div className="sa-editgrid">
          <TextField label="封面商品素材路径" value={draft.cover} change={value => field('cover', value)} placeholder="/samples/sun-cover.webp"/>
          <TextField label="3D 商品素材路径" value={draft.model} change={value => field('model', value)} placeholder="/samples/sun.glb"/>
        </div>
      </details>
      <details className="sa-platform">
        <summary>尺寸和面宽适配</summary>
        <div className="sa-editgrid sa-dimensions">
          {dimensions.map(([key,label]) => <TextField key={key} label={label + '（mm）'} type="number" min="0" step="any" value={draft.dimensions?.[key]} change={value => field('dimensions', {...draft.dimensions,[key]:value})}/>)}
          <TextField label="推荐面宽下限（mm）" type="number" min="0" step="any" value={draft.fitMin} change={value => field('fitMin', value)}/>
          <TextField label="推荐面宽上限（mm）" type="number" min="0" step="any" value={draft.fitMax} change={value => field('fitMax', value)}/>
          <TextField label="每毫米扣分" type="number" min="0" step="any" value={draft.fitPenalty} change={value => field('fitPenalty', value)}/>
        </div>
      </details>
      {canPublish && <details className="sa-platform">
        <summary>发布渠道和商品资质</summary>
        <div className="sa-tools">
          {Object.entries({site:'独立站', ...platformNames}).map(([key,label]) => <label key={key}><input type="checkbox" checked={channels.includes(key)} onChange={event => setChannels(old => event.target.checked ? [...old,key] : old.filter(item => item !== key))}/> {label}</label>)}
        </div>
        {channels.filter(item => item !== 'site').map(channel => <fieldset key={channel}>
          <legend>{platformNames[channel]}</legend><div className="sa-editgrid">
            {platformFields[channel].map(key => <TextField key={key} label={fieldNames[key]} value={draft.channelFields?.[channel]?.[key]} change={value => field('channelFields', {...draft.channelFields,[channel]:{...draft.channelFields?.[channel],[key]:value}})}/>)}
          </div>
        </fieldset>)}
      </details>}
      {localError && <div role="alert" className="sa-error">{localError}</div>}
      {links && <div className="sa-release">
        {links.release && <><img src={links.release.qrUrl} alt="商品发布二维码"/><div><a href={links.release.url} target="_blank" rel="noreferrer">打开发布商品</a><a href={links.release.zipUrl} download>下载商品 ZIP</a><a href={links.release.qrUrl} download>保存二维码</a></div></>}
        <ul>{links.tasks.map(task => <li key={task.id}>{task.channelName} · {stateName[task.status] || task.status}</li>)}</ul>
      </div>}
      <footer className="sa-tools sa-actions">
        {canPublish && <small className="sa-publish-choice">发布到 {channels.map(channel => channel === 'site' ? '独立站' : platformNames[channel]).join('、') || '请选择渠道'}</small>}
        <button type="submit" className="sa-button" disabled={busy}>保存 SKU 草稿</button>
        {canPublish && <button type="button" className="sa-button sa-primary" disabled={busy || !channels.length} onClick={event => {
          const form = event.currentTarget.form
          for (const invalid of form.querySelectorAll('input:invalid')) {
            const disclosure = invalid.closest('details')
            if (disclosure) disclosure.open = true
          }
          if (form.reportValidity()) submit(event, true)
        }}>{busy ? '正在处理' : '保存并发布'}</button>}
      </footer>
    </form>
  </Dialog>
}

function CampaignEditor({initial, close, submit}) {
  const [draft, setDraft] = useState(initial ? {...initial,perOwner:initial.per_owner,active:Boolean(initial.active)} : emptyCampaign)
  const field = (key, value) => setDraft(old => ({...old, [key]:value}))
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  return <Dialog title={initial ? '编辑分享活动' : '新建分享活动'} onClose={close}>
    <form onSubmit={async event => {
      event.preventDefault()
      setBusy(true)
      try { await submit(draft); close() }
      catch (error) { setError(error.message) }
      finally { setBusy(false) }
    }}>
      <div className="sa-editgrid">
        <TextField label="活动名称" value={draft.name} change={value => field('name', value)} required/>
        <label className="sa-field"><span>奖励触发</span><select value={draft.trigger} onChange={event=>field('trigger',event.target.value)}><option value="visit">服务端验证的有效访问</option><option value="paid_order">归因订单已支付</option></select></label>
        <label className="sa-field"><span>奖励种类</span><select value={draft.kind} onChange={event=>field('kind',event.target.value)}><option value="points">积分</option><option value="coupon">优惠券</option></select></label>
        <TextField label="单次奖励数量" type="number" min="1" value={draft.amount} change={value => field('amount',value)} required/>
        <TextField label="每人奖励次数上限" type="number" min="1" value={draft.perOwner} change={value=>field('perOwner',value)} required/>
        <TextField label="活动奖励次数上限" type="number" min="1" value={draft.total} change={value=>field('total',value)} required/>
        <TextField label="归因时间（小时）" type="number" min="1" max="720" value={draft.hours} change={value=>field('hours',value)} required/>
      </div>
      <div className="sa-tools"><label><input type="checkbox" checked={draft.active} onChange={event=>field('active',event.target.checked)}/> 启用活动</label></div>
      {error && <p role="alert" className="sa-error">{error}</p>}
      <footer className="sa-tools sa-actions"><button className="sa-button sa-primary" disabled={busy}>保存活动</button></footer>
    </form>
  </Dialog>
}

export function StoreAdmin({ onLogin }) {
  const [ctx, setCtx] = useState(null)
  const [section, selectSection] = useState('sku')
  const [rows, setRows] = useState({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [filter, setFilter] = useState('all')
  const [sort, setSort] = useState('default')
  const [query, setQuery] = useState('')
  const [listing, setListing] = useState('all')
  const [dialog, setDialog] = useState(null)
  const [password, setPassword] = useState('')
  const [loginId, setLoginId] = useState('admin-main')
  const [promoName, setPromoName] = useState('')
  const [promoHours, setPromoHours] = useState(72)
  const [promoAccount, setPromoAccount] = useState('')
  const [promoFormOpen, setPromoFormOpen] = useState(false)
  const requestedSku = new URLSearchParams(location.search).get('sku') || ''
  const openedSkuLink = useRef('')
  const actor = ctx?.actor
  const store = ctx?.stores?.[0]
  const isPromoter = actor?.role === 'promoter'
  const isAdmin = actor?.role === 'admin'
  const isStaff = ['admin','staff'].includes(actor?.role)
  const openedSection = isPromoter ? 'growth' : section

  useEffect(() => { storeRequest('context').then(setCtx).catch(err => setError(err.message)) }, [])

  async function load(tab, storeId) {
    if (!storeId) return
    const result = await storeRequest(tab + '?storeId=' + encodeURIComponent(storeId))
    setRows({...result, scopeStoreId:storeId, scopeActorId:actor?.id})
  }

  useEffect(() => {
    let current = true
    setRows({})
    setError('')
    if (!actor || !store || (!isStaff && !isPromoter)) { setBusy(false); return }
    setBusy(true)
    storeRequest(openedSection + '?storeId=' + encodeURIComponent(store.id)).then(value => {
      if (current) setRows({...value, scopeStoreId:store.id, scopeActorId:actor.id})
    }).catch(err => {
      if (current) setError(err.message)
    }).finally(() => {
      if (current) setBusy(false)
    })
    return () => { current = false }
  }, [openedSection, actor?.id, store?.id, isPromoter, isStaff])

  useEffect(() => {
    if (!requestedSku || !actor || !store || busy) return
    const request = actor.id + ':' + requestedSku
    if (openedSkuLink.current === request) return
    if (!isStaff) {
      openedSkuLink.current = request
      setMessage('当前账号无法编辑门店 SKU。')
      return
    }
    if (openedSection !== 'sku' || rows.scopeStoreId !== store.id || rows.scopeActorId !== actor.id || !Array.isArray(rows.skus)) return
    openedSkuLink.current = request
    const row = rows.skus.find(item => item.id === requestedSku)
    if (!row) {
      setMessage('该 SKU 不在当前门店的可编辑目录中，请核对账号或返回工作台重新保存。')
      return
    }
    setFilter('all')
    setSort('default')
    setQuery('')
    setListing(activeRelease(row) ? 'all' : 'unlisted')
    setDialog({kind:'sku', row})
    setMessage('已打开工作台同步的 SKU 草稿。')
  }, [requestedSku, actor?.id, store?.id, busy, openedSection, rows, isStaff])

  async function modify(action, success) {
    setError('')
    setMessage('')
    try {
      await action()
      if (success) setMessage(success)
      await load(openedSection, store.id)
    } catch (err) { setError(err.message) }
  }

  async function switchActor(id, secret) {
    setError('')
    setMessage('')
    try {
      await storeRequest('login', 'POST', {id, password: secret})
      const next = await storeRequest('context')
      setCtx(next)
      onLogin?.(next.actor)
      setPassword('')
      selectSection('sku')
      setListing('all')
      setFilter('all')
      setSort('default')
      setQuery('')
      setDialog(null)
      setPromoFormOpen(false)
    } catch (err) { setError(err.message) }
  }

  async function saveSku(draft, channels) {
    const skuId = draft.id || dialog?.row?.id
    const {sku} = await storeRequest(skuId ? 'sku/' + skuId : 'sku', skuId ? 'PUT' : 'POST', {...draft,storeId:store.id})
    if (dialog) setDialog(old => ({...old, row:sku}))
    setMessage('SKU 已保存')
    await load('sku', store.id)
    if (!channels) {
      if (!skuId) {
        setQuery('')
        setFilter('all')
        setListing('unlisted')
        setSort('default')
      }
      return null
    }
    const {version} = await storeRequest('sku/' + sku.id + '/confirm', 'POST', {})
    const result = await storeRequest('versions/' + version.id + '/publish', 'POST', {channels})
    await load('sku', store.id)
    if (result.release) setListing(current => current === 'unlisted' ? 'listed' : current)
    return result
  }

  const skuData = rows.scopeStoreId === store?.id && rows.scopeActorId === actor?.id ? rows : {}
  const skuRows = (skuData.skus || []).map(row => ({row, release:activeRelease(row)}))
  const listedCount = skuRows.filter(({release}) => release).length
  const listingCounts = {all:skuRows.length, listed:listedCount, unlisted:skuRows.length - listedCount}
  const terms = searchText(query).trim().split(/\s+/).filter(Boolean)
  const isFiltered = terms.length > 0 || filter !== 'all' || listing !== 'all'
  const visibleSkus = skuRows.filter(({row, release}) => {
    if (listing !== 'all' && (listing === 'listed') !== Boolean(release)) return false
    const labels = searchText([row.name, row.sku, row.category, row.color].join(' '))
    if (!terms.every(term => labels.includes(term))) return false
    if (filter === 'new') return row.isNew
    if (filter === 'ready') return row.available > 0
    if (filter === 'stock') return row.stock > 0
    return true
  })
  if (sort === 'available') visibleSkus.sort((left, right) => right.row.available - left.row.available)
  if (sort === 'price') visibleSkus.sort((left, right) => (left.row.price ?? Infinity) - (right.row.price ?? Infinity))

  return <div className="sa-shell" onPointerDown={event => {
    for (const disclosure of event.currentTarget.querySelectorAll('.sa-disclosure[open]')) {
      if (!disclosure.contains(event.target)) disclosure.open = false
    }
  }}>
    <section className="sa-heading">
      <div className="sa-heading-title"><div className="sa-mark"><Store size={24}/></div><div><h1>多级门店</h1><p>{store?.name || '门店工作区'}{store?.parent ? ' · 下级门店' : store ? ' · 上级门店' : ''}</p></div></div>
      <div className="sa-tools">
        {ctx?.demo && <label className="sa-role">演示身份<select aria-label="演示身份" value={actor?.id || ''} onChange={event => switchActor(event.target.value)}>{ctx.actors.map(account => <option key={account.id} value={account.id}>{account.label}</option>)}</select></label>}
        {actor && !ctx?.demo && <button className="sa-button" onClick={async()=>{try{await storeRequest('logout','POST',{});setCtx(await storeRequest('context'))}catch(err){setError(err.message)}}}>退出门店</button>}
        {store && <a className="sa-button" href={'/shop/' + store.id} target="_blank" rel="noreferrer">顾客店铺 <ExternalLink size={15}/></a>}
      </div>
    </section>

    {!actor && ctx && <form className="sa-login sa-section" onSubmit={event=>{event.preventDefault();switchActor(loginId,password)}}>
      <TextField label="门店账号" value={loginId} change={setLoginId} required/>
      <TextField label="密码" type="password" value={password} change={setPassword} required/>
      <button className="sa-button sa-primary">登录门店</button>
    </form>}
    {(error || message) && <div role={error ? 'alert' : 'status'} className={error ? 'sa-error' : 'sa-message'}>{error || message}</div>}
    {actor?.role === 'guest' && <Empty>顾客可打开公开店铺。门店管理需要运营账号。 <a href="/shop/main">打开总店</a></Empty>}

    {(isStaff || isPromoter) && <nav className="sa-tabs" aria-label="门店导航">
      {sections.filter(([key])=>!isPromoter || key === 'growth').map(([key,label,Icon]) => <button type="button" key={key} className={key === openedSection ? 'sa-selected' : ''} onClick={() => {selectSection(key);setMessage('')}}><Icon size={17}/>{label}</button>)}
    </nav>}
    {busy && <p className="sa-loading" role="status">正在读取门店数据…</p>}

    {isStaff && openedSection === 'sku' && <section className="sa-section">
      <header className="sa-section-head"><h2>商品 SKU</h2><button className="sa-button sa-primary" onClick={()=>setDialog({kind:'sku'})}><CirclePlus size={17}/> 新建 SKU</button></header>
      <div className="sa-listing-nav" role="group" aria-label="顾客店铺上架状态">
        {skuListings.map(([key,label]) => <button type="button" key={key} aria-pressed={listing === key} onClick={()=>setListing(key)}>
          {label}{!busy && <span>{listingCounts[key]}</span>}
        </button>)}
      </div>
      <div className="sa-filter">
        <label className="sa-search">
          <Search size={16}/>
          <input type="search" aria-label="搜索商品 SKU" placeholder="款名、SKU、款色" value={query} onChange={event=>setQuery(event.target.value)}/>
        </label>
        <Disclosure className="sa-filters" label="筛选与排序" icon={SlidersHorizontal} closeOnAction>
          <label className="sa-field"><span>货品标签</span>
            <select aria-label="货品标签" value={filter} onChange={event=>setFilter(event.target.value)}>
              {skuFilters.map(([value,label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <label className="sa-field"><span>排序</span>
            <select aria-label="排序" value={sort} onChange={event=>setSort(event.target.value)}>
              {skuSorts.map(([value,label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          {(filter !== 'all' || sort !== 'default') && <button type="button" className="sa-link" onClick={()=>{setFilter('all');setSort('default')}}>重置筛选与排序</button>}
        </Disclosure>
      </div>
      {!busy && (terms.length > 0 || filter !== 'all' || sort !== 'default') && <div className="sa-filter-state" aria-live="polite">
        {filter !== 'all' && <Badge>{skuFilters.find(([value]) => value === filter)?.[1]}</Badge>}
        {sort !== 'default' && <Badge>{skuSorts.find(([value]) => value === sort)?.[1]}</Badge>}
        <small>{visibleSkus.length} 款商品</small>
      </div>}
      {visibleSkus.length ? <div className="sa-table-wrap"><table className="sa-table sa-sku-table" role="table">
        <thead role="rowgroup"><tr role="row"><th scope="col">商品</th><th scope="col">货品标签</th><th scope="col">售价</th><th scope="col">店铺状态 / 来源</th><th scope="col">操作</th></tr></thead>
        <tbody role="rowgroup">{visibleSkus.map(({row, release}) => <tr key={row.id} role="row">
            <td role="cell" className="sa-row-title">
              <div className="sa-product">
                {row.cover ? <img src={row.cover} alt=""/> : <Package size={30}/>}
                <div><strong>{release ? <a href={'/p/' + release.releaseId} target="_blank" rel="noreferrer" title="打开 3D 详情">{row.name}</a> : row.name}</strong><small>{row.sku} · {row.color || row.category || '待补款色'}</small></div>
              </div>
            </td>
            <td role="cell" className="sa-row-tags" data-label="货品标签"><div className="sa-tools">{row.isNew && <Badge mode="sa-good">新品</Badge>}<Badge mode={row.available?'sa-good':''}>{row.available?'现货':'缺货'}</Badge><Badge>库存 {row.available}</Badge></div></td>
            <td role="cell" className="sa-row-price" data-label="售价"><strong>{row.price == null ? '—' : cash(row.price)}</strong></td>
            <td role="cell" className="sa-row-source" data-label="店铺状态 / 来源">
              <Badge mode={release ? 'sa-good' : 'sa-unlisted'}>{release ? '已上架 · V' + release.number : '待上架'}</Badge>
              <small>{row.sourceStoreId === store.id ? '本店' : '总店'}</small>
            </td>
            <td role="cell" className="sa-row-actions"><div className="sa-tools">
              <button type="button" className="sa-link" onClick={()=>setDialog({kind:'sku',row})}>编辑</button>
              {release && <Disclosure label="更多" closeOnAction>
                <a href={'/p/' + release.releaseId} target="_blank" rel="noreferrer">3D 详情 <ChevronRight size={14}/></a>
                <a href={'/api/public/releases/' + release.releaseId + '/qr.png'} download>下载二维码</a>
                <a href={'/api/public/releases/' + release.releaseId + '/package.zip'} download>下载商品包</a>
              </Disclosure>}
            </div></td>
          </tr>)}</tbody>
      </table></div> : !busy && <Empty>
        {isFiltered ? <div className="sa-empty-filter">
          <span>{terms.length || filter !== 'all' ? '没有符合条件的商品' : listing === 'unlisted' ? '暂无待上架商品' : '暂无已上架商品'}</span>
          <button type="button" className="sa-link" onClick={()=>{setListing('all');setQuery('');setFilter('all');setSort('default')}}>清除筛选</button>
        </div> : '本店暂无商品，可新建 SKU 或从产品工作台保存到门店。'}
      </Empty>}
      {Boolean(skuData.catalog?.length) && <div className="sa-catalog">
        <h2>上级开放目录</h2>
        <div className="sa-card-grid">{skuData.catalog.map(row => <article className="sa-catalog-card" key={row.id}>
          {row.cover && <img src={row.cover} alt=""/>}<div><strong>{row.name}</strong><small>{row.sku} · V{row.versionNumber}</small></div>
          <button className="sa-button" disabled={row.selected} onClick={()=>modify(()=>storeRequest('catalog/' + row.id + '/select','POST',{storeId:store.id}),'已加入本店草稿')}>{row.selected?'已选品':'选入草稿'}</button>
        </article>)}</div>
      </div>}
    </section>}

    {isStaff && openedSection === 'publish' && <section className="sa-section">
      <header className="sa-section-head"><h2>发布记录</h2></header>
      {rows.tasks?.length ? <div className="sa-table-wrap"><table className="sa-table" role="table">
        <thead role="rowgroup"><tr role="row"><th scope="col">SKU 版本</th><th scope="col">渠道</th><th scope="col">结果</th><th scope="col">更新时间</th><th scope="col">操作</th></tr></thead>
        <tbody role="rowgroup">{rows.tasks.map(row => {
          const live = row.channel === 'site' && row.status === 'site_success'
          const retry = isAdmin && ['failed','missing_credentials','missing_qualification','running'].includes(row.status)
          return <tr key={row.id} role="row">
            <td role="cell" className="sa-row-title"><strong>{row.sku}</strong><small>V{row.version}</small></td>
            <td role="cell" data-label="渠道">{row.channelName}</td>
            <td role="cell" data-label="结果">
              <Badge mode={row.status.endsWith('success')?'sa-good':''}>{stateName[row.status] || row.status}</Badge>
              {row.detail && <small>{row.detail}</small>}
            </td>
            <td role="cell" data-label="更新时间">{dates(row.updated)}<small>{row.attempts} 次提交</small></td>
            <td role="cell" className="sa-row-actions"><div className="sa-tools">
              {live && <a className="sa-link" href={'/p/' + row.releaseId} target="_blank" rel="noreferrer">查看商品</a>}
              {retry && <button type="button" className="sa-link" onClick={()=>modify(()=>storeRequest('versions/' + row.version_id + '/publish','POST',{channels:[row.channel],retry:true}),'发布任务已更新')}>重试</button>}
              <Disclosure label="更多" closeOnAction>
                {live && <a href={'/api/public/releases/'+row.releaseId+'/qr.png'} download>下载二维码</a>}
                <a href={'/api/manage/versions/' + row.version_id + '/package.zip?channel=' + row.channel} download>下载渠道物料</a>
                {live && isAdmin && <button type="button" onClick={()=>setDialog({kind:'withdraw',row})}>撤回版本</button>}
              </Disclosure>
            </div></td>
          </tr>
        })}</tbody>
      </table></div> : !busy && <Empty>从 SKU 编辑窗口选择渠道后，发布进度会显示在这里</Empty>}
    </section>}

    {(isStaff || isPromoter) && openedSection === 'growth' && <div className="sa-panels">
      <section className="sa-section">
        <header className="sa-section-head"><h2>分销与推广员</h2>
          {isAdmin && <button type="button" className="sa-button sa-primary" aria-expanded={promoFormOpen} aria-controls="sa-create-promoter" onClick={()=>setPromoFormOpen(!promoFormOpen)}>
            {promoFormOpen ? <X size={16}/> : <CirclePlus size={16}/>} {promoFormOpen ? '取消创建' : '创建推广员'}
          </button>}
        </header>
        {isAdmin && promoFormOpen && <form id="sa-create-promoter" className="sa-create" onSubmit={event=>{
          event.preventDefault()
          modify(async()=>{
            await storeRequest('promoters','POST',{storeId:store.id,name:promoName,hours:promoHours,actor:promoAccount})
            setPromoName('')
            setPromoAccount('')
            setPromoFormOpen(false)
          },'推广员已创建')
        }}>
          <TextField label="推广员姓名" value={promoName} change={setPromoName} required/>
          <TextField label="归因窗口（小时）" type="number" value={promoHours} change={setPromoHours} min="1" max="720" required/>
          {Boolean(rows.eligibleAccounts?.length) && <label className="sa-field"><span>关联推广员账号</span>
            <select value={promoAccount} onChange={event=>setPromoAccount(event.target.value)}>
              <option value="">仅生成推广链接</option>
              {rows.eligibleAccounts.map(account=><option key={account.id} value={account.id}>{account.label}</option>)}
            </select>
          </label>}
          <button className="sa-button sa-primary">保存推广员</button>
        </form>}
        {rows.promoters?.length ? <div className="sa-table-wrap"><table className="sa-table" role="table">
          <thead role="rowgroup"><tr role="row"><th scope="col">推广员</th><th scope="col">归因窗口</th><th scope="col">有效邀请</th><th scope="col">归因订单</th><th scope="col">操作</th></tr></thead>
          <tbody role="rowgroup">{rows.promoters.map(row=><tr key={row.code} role="row">
            <td role="cell" className="sa-row-title"><div className="sa-tools"><strong>{row.name}</strong><Badge mode={row.active?'sa-good':''}>{row.active?'已启用':'已停用'}</Badge></div></td>
            <td role="cell" data-label="归因窗口">{row.hours} 小时</td>
            <td role="cell" data-label="有效邀请">{row.invites}</td>
            <td role="cell" data-label="归因订单">{row.orders}</td>
            <td role="cell" className="sa-row-actions"><div className="sa-tools">
              <button type="button" className="sa-link" onClick={()=>setDialog({kind:'promoter',row})}><QrCode size={15}/> 推广码</button>
              {isAdmin && <Disclosure label="更多" closeOnAction><button type="button" onClick={()=>modify(()=>storeRequest('promoters/'+row.code,'PUT',{active:!row.active}),'推广员状态已更新')}>{row.active?'停用推广员':'启用推广员'}</button></Disclosure>}
            </div></td>
          </tr>)}</tbody>
        </table></div> : !busy && <Empty>本店暂无推广员</Empty>}
        {Boolean(rows.invites?.length || rows.orders?.length) && <details className="sa-platform sa-history"><summary>推广记录</summary>
          {Boolean(rows.invites?.length) && <details className="sa-platform"><summary>有效邀请（{rows.invites.length}）</summary><ul>{rows.invites.map(row=><li key={row.code+row.happened}>{row.code} · {dates(row.happened)}</li>)}</ul></details>}
          {Boolean(rows.orders?.length) && <details className="sa-platform"><summary>归因订单（{rows.orders.length}）</summary><ul>{rows.orders.map(row=><li key={row.id}>{row.id} · {cash(row.total / 100)} · {dates(row.created)}</li>)}</ul></details>}
        </details>}
      </section>
      {isStaff && <section className="sa-section">
        <header className="sa-section-head"><h2>试戴分享奖励</h2>{isAdmin && <button type="button" className="sa-button sa-primary" onClick={()=>setDialog({kind:'campaign'})}><CirclePlus size={16}/> 新建活动</button>}</header>
        {rows.campaigns?.length ? <div className="sa-table-wrap"><table className="sa-table" role="table">
          <thead role="rowgroup"><tr role="row"><th scope="col">活动</th><th scope="col">触发事件</th><th scope="col">奖励</th><th scope="col">次数上限</th><th scope="col">操作</th></tr></thead>
          <tbody role="rowgroup">{rows.campaigns.map(row=><tr key={row.id} role="row">
            <td role="cell" className="sa-row-title"><div className="sa-tools"><strong>{row.name}</strong><Badge mode={row.active?'sa-good':''}>{row.active?'已启用':'已停用'}</Badge></div></td>
            <td role="cell" data-label="触发事件">{row.trigger==='visit'?'有效访问':'支付成功订单'}</td>
            <td role="cell" data-label="奖励">{row.amount} {row.kind==='points'?'积分':'张券'}</td>
            <td role="cell" data-label="次数上限">每人 {row.per_owner} / 总计 {row.total}</td>
            <td role="cell" className="sa-row-actions">{isAdmin && <button type="button" className="sa-link" onClick={()=>setDialog({kind:'campaign',row})}>编辑活动</button>}</td>
          </tr>)}</tbody>
        </table></div> : !busy && <Empty>本店暂无分享活动</Empty>}
        <div className="sa-records">
          <details className="sa-platform"><summary>奖励明细（{rows.rewards?.length || 0}）</summary>
            {rows.rewards?.length ? <ul>{rows.rewards.map(row=><li key={row.id}>{dates(row.happened)} · {row.campaign} · {row.amount} {row.kind==='points'?'积分':'张券'} · {stateName[row.state]}</li>)}</ul> : <Empty>有效事件发生后显示明细</Empty>}
          </details>
          <details className="sa-platform"><summary>分享事件（{rows.events?.length || 0}）</summary>
            {rows.events?.length ? <ul>{rows.events.map((row,index)=><li key={row.code+row.event+index}>{dates(row.happened)} · {stateName[row.event] || row.event}</li>)}</ul> : <Empty>本店暂无分享事件</Empty>}
          </details>
        </div>
      </section>}
    </div>}

    {isStaff && openedSection === 'orders' && <section className="sa-section">
      <header className="sa-section-head"><h2>订单</h2><button type="button" className="sa-button" onClick={()=>modify(async()=>{})}>刷新状态</button></header>
      {rows.orders?.length ? <div className="sa-table-wrap"><table className="sa-table" role="table">
        <thead role="rowgroup"><tr role="row"><th scope="col">订单</th><th scope="col">购买项</th><th scope="col">金额</th><th scope="col">状态</th><th scope="col">操作</th></tr></thead>
        <tbody role="rowgroup">{rows.orders.map(row=><tr key={row.id} role="row">
          <td role="cell" className="sa-row-title"><strong>{row.id.slice(-12)}</strong><small>{dates(row.createdAt)}</small></td>
          <td role="cell" data-label="购买项">{row.items.map(item=><div key={item.releaseId}>{item.name} · {item.color} × {item.quantity}</div>)}</td>
          <td role="cell" data-label="金额"><strong>{cash(row.total)}</strong></td>
          <td role="cell" data-label="状态"><Badge mode={row.status==='paid'?'sa-good':''}>{stateName[row.status] || row.status}</Badge><small>{row.paymentMode==='test'?'测试支付':row.paymentMode==='unconfigured'?'支付待开通':'支付网关'}</small></td>
          <td role="cell" className="sa-row-actions"><div className="sa-tools">
            <button type="button" className="sa-link" onClick={()=>setDialog({kind:'order',row})}>订单详情</button>
            {row.status==='pending' && <Disclosure label="更多" closeOnAction><button type="button" onClick={()=>setDialog({kind:'cancel',row})}>取消订单</button></Disclosure>}
          </div></td>
        </tr>)}</tbody>
      </table></div> : !busy && <Empty>当前门店暂无订单</Empty>}
    </section>}

    {dialog?.kind==='sku' && <SkuEditor initial={dialog.row} operation={saveSku} close={()=>setDialog(null)} canPublish={isAdmin}/>}
    {dialog?.kind==='campaign' && <CampaignEditor initial={dialog.row} close={()=>setDialog(null)} submit={async draft=>{
      await storeRequest(draft.id?'campaigns/'+draft.id:'campaigns',draft.id?'PUT':'POST',{...draft,storeId:store.id})
      await load('growth',store.id)
    }}/>}
    {dialog?.kind==='promoter' && <Dialog title={dialog.row.name + ' · 推广码'} onClose={()=>setDialog(null)}>
      <div className="sa-release"><img src={dialog.row.qrUrl} alt="推广二维码"/><div><a href={dialog.row.url} target="_blank" rel="noreferrer">打开推广链接</a><a href={dialog.row.qrUrl} download>下载二维码</a></div></div>
    </Dialog>}
    {dialog?.kind==='order' && <Dialog title="订单详情" onClose={()=>setDialog(null)}>
      <dl className="sa-order-details">
        <dt>订单号</dt><dd>{dialog.row.id}</dd>
        <dt>付款状态</dt><dd>{stateName[dialog.row.status] || dialog.row.status}</dd>
        <dt>订单金额</dt><dd>{cash(dialog.row.total)}</dd>
        <dt>收件人</dt><dd>{dialog.row.shipping?.name || '—'}</dd>
        <dt>联系电话</dt><dd>{dialog.row.shipping?.phone || '—'}</dd>
        <dt>收件地址</dt><dd>{dialog.row.shipping?.address || '—'}</dd>
        {dialog.row.referralCode && <><dt>推广归因</dt><dd>{dialog.row.referralCode}</dd></>}
        {dialog.row.shareCode && <><dt>分享归因</dt><dd>{dialog.row.shareCode}</dd></>}
      </dl>
    </Dialog>}
    {['withdraw','cancel'].includes(dialog?.kind) && <Dialog title={dialog.kind==='withdraw'?'撤回商品版本':'取消待支付订单'} onClose={()=>setDialog(null)}>
      <p>{dialog.kind==='withdraw'?'二维码访问时将显示该版本已撤回。':'取消后会立即释放该订单锁定的库存。'}</p>
      <footer className="sa-tools sa-actions"><button className="sa-button" onClick={()=>setDialog(null)}>返回</button><button className="sa-button sa-primary" onClick={()=>{
        const current=dialog
        setDialog(null)
        modify(()=>current.kind==='withdraw'?storeRequest('releases/'+current.row.releaseId,'DELETE'):storeRequest('orders/'+current.row.id+'/cancel','POST',{}),'状态已更新')
      }}>确认</button></footer>
    </Dialog>}
  </div>
}

export default StoreAdmin
