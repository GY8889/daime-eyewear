import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Box, Camera, Check, ChevronRight, Coins,
  Download, Focus, Glasses, House, ImagePlus, Link2, Maximize2, RotateCcw, ScanFace, Share2,
  ShoppingBag, SlidersHorizontal, Store, Trash2, X,
} from 'lucide-react';
import ModelViewer from './ModelViewer.jsx';
import {
  buildCard, copyFrame, evaluateMeasurement, faceGeometry, fitScore, getLandmarker,
  loadPicture, paintTryOn, saveImage, suggestCoin,
} from './customer-fit.js';
import './customer.css';

const yuan = value => '¥' + Number(value || 0).toLocaleString('zh-CN', { maximumFractionDigits: 2 });
const photoViews = { cover: '商品主图', front: '正面', angle: '45°', side: '侧面', back: '背面', top: '俯视', detail: '细节' };
const cameraViews = { front: 'front', '正面': 'front', angle: 'angle', '45°': 'angle', side: 'side', '侧面': 'side',
  back: 'back', '背面': 'back', top: 'top', '俯视': 'top', detail: 'detail', '细节': 'detail', '局部': 'detail' };
const pointLabels = ['左侧面颊', '右侧面颊', '硬币横径起点', '硬币横径终点', '硬币纵径起点', '硬币纵径终点'];
const baseTuning = { scale: 1, x: 0, y: 0, roll: 0 };
const dimensions = [['a', '镜片宽 A'], ['b', '镜片高 B'], ['dbl', '镜片间距 DBL'], ['temple', '镜腿长'], ['width', '镜框总外宽']];
const portraits = [['/portraits/front.jpg', '正面示例'], ['/portraits/angle.jpg', '斜视示例']];
const shareStorageKey = 'daimo-public-card';
let sessionReady;
// 试戴和选购内容仅保留在当前标签页的运行内存中。
let customerDraft = { photos: [], cart: [], measurement: null, card: null };

async function api(url, method = 'GET', body) {
  const response = await fetch('/api/public' + url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const value = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(value.error || `请求失败（${response.status}）`);
  return value;
}

function publicSession() {
  sessionReady ||= api('/session').catch(error => { sessionReady = undefined; throw error; });
  return sessionReady;
}

function productSpec(product) {
  const spec = product.dimensions ?? {};
  if (!spec.a || !spec.dbl || !spec.temple) return '展示规格待核验';
  return [spec.a, spec.dbl, spec.temple].join(' – ') + ' mm';
}

function NavButton({ children, icon: Icon, ...props }) {
  return <button type="button" className="cu-button cu-neutral" {...props}>{Icon && <Icon size={17}/>} {children}</button>;
}

function Notice({ children, tone = '', ...props }) {
  return children && <p role="status" className={'cu-notice ' + tone} {...props}>{children}</p>;
}

export default function Customer({ onNavigate }) {
  const [route, setRoute] = useState(() => location.pathname + location.search);
  const [viewState, setViewState] = useState({ route: '', busy: true });
  const [panel, setPanel] = useState('product');
  const [photos, setPhotos] = useState(() => customerDraft.photos);
  const [cart, setCart] = useState(() => customerDraft.cart);
  const [measurement, setMeasurement] = useState(() => customerDraft.measurement);
  const [card, setCard] = useState(() => customerDraft.card);
  const [share, setShare] = useState(() => {
    try { return JSON.parse(localStorage.getItem(shareStorageKey) || 'null'); }
    catch { return null; }
  });
  const [visitState, setVisitState] = useState('');
  const [shared, setShared] = useState(null);
  const [checkedShares, setCheckedShares] = useState({});
  const [buyMessage, setBuyMessage] = useState('');
  // 换款试戴时沿用同一张照片，离开顾客页面即释放文件引用。
  const lastTryOnPhoto = useRef(null);

  useEffect(() => {
    customerDraft = { photos, cart, measurement, card };
  }, [photos, cart, measurement, card]);

  useEffect(() => {
    try {
      if (share) localStorage.setItem(shareStorageKey, JSON.stringify(share));
      else localStorage.removeItem(shareStorageKey);
    } catch {}
  }, [share]);

  useEffect(() => {
    const change = () => { setRoute(location.pathname + location.search); setPanel('product'); };
    window.addEventListener('popstate', change);
    return () => window.removeEventListener('popstate', change);
  }, []);

  useEffect(() => {
    let active = true;
    const url = new URL(route, location.origin);
    const isStore = url.pathname.startsWith('/shop/');
    const id = url.pathname.split('/')[2];
    const code = url.searchParams.get('share');
    setShared(null);
    setVisitState('');
    const path = isStore ? '/shops/' : '/releases/';
    api(path + encodeURIComponent(id || '')).then(payload => {
      if (!active) return;
      setViewState({ route, ...payload });
      if (code) api('/shares/' + encodeURIComponent(code)).then(data => {
        if (active) setShared(data);
      }).catch(error => { if (active) setShared({ error: error.message }); });
    }).catch(error => { if (active) setViewState({ route, error: error.message }); });
    publicSession().catch(() => {});
    return () => { active = false; };
  }, [route]);

  const navigate = (path, nextPanel = 'product') => {
    history.pushState({}, '', path);
    setRoute(path);
    setPanel(nextPanel);
    window.scrollTo({ top: 0 });
  };

  const switchPanel = name => {
    setPanel(name);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const store = viewState.route === route ? viewState.store : null;
  const product = viewState.route === route ? viewState.product : null;
  const currentError = viewState.route === route ? viewState.error : '';
  const search = new URL(route, location.origin).searchParams;
  const refCode = search.get('ref');
  const shareCode = search.get('share');
  const shopId = product?.storeId || store?.id || 'main';
  const below = photos.length < 5;
  const shopRoute = '/shop/' + shopId + (refCode ? '?ref=' + encodeURIComponent(refCode) : '');

  const verifyVisit = useCallback(async () => {
    if ((!refCode && !shareCode) || (!product && !store) || checkedShares[route]) return;
    setCheckedShares(previous => ({ ...previous, [route]: true }));
    try {
      await publicSession();
      const result = await api('/visit', 'POST', {
        releaseId: product?.id, storeId: store?.id, referralCode: refCode, shareCode,
      });
      setVisitState(result.rewarded ? '已记录有效分享访问' : result.attributed ? '已记录推广邀请' : '已打开链接');
    } catch (error) {
      setCheckedShares(previous => ({ ...previous, [route]: false }));
      setVisitState(error.message);
    }
  }, [refCode, shareCode, product, store, checkedShares, route]);

  const addToCart = p => {
    const sameStore = cart.length === 0 || cart[0].storeId === p.storeId;
    if (!sameStore) {
      setBuyMessage('请先完成当前门店订单，再选另一家门店的商品。');
      switchPanel('checkout');
      return;
    }
    if (!cart.some(item => item.id === p.id)) setCart(previous => [...previous, { ...p, quantity: 1 }]);
    setBuyMessage('');
    switchPanel('checkout');
  };

  const setCandidates = change => {
    setPhotos(change);
    setCard(null);
  };

  return <main className="cu-app">
    <header className="cu-header">
      <a href={shopRoute} onClick={event => { event.preventDefault(); navigate(shopRoute); }} className="cu-brand">
        <span className="cu-brand-symbol"><Glasses size={21}/></span>
        <span>戴么眼镜<small>DAIMO EYEWEAR</small></span>
      </a>
      <div className="cu-header-right">
        <a className="cu-icon-btn cu-home" href="/" aria-label="返回首页" onClick={event => {
          customerDraft = { photos, cart, measurement, card };
          onNavigate?.(event, '/');
        }}>
          <House size={19} aria-hidden="true"/>
          <span className="cu-home-label-full">返回首页</span>
          <span className="cu-home-label-compact" aria-hidden="true">首页</span>
        </a>
        <button type="button" className="cu-icon-btn cu-nav-card" title="候选试戴" onClick={() => switchPanel('card')}>
          <ScanFace size={19}/><span>模卡</span>{photos.length > 0 && <b>{photos.length}</b>}
        </button>
        <button type="button" className="cu-icon-btn" title="确认购买" onClick={() => switchPanel('checkout')}>
          <ShoppingBag size={19}/><span>选购</span>{cart.length > 0 && <b>{cart.length}</b>}
        </button>
      </div>
    </header>
    <div className="cu-content">
      {panel !== 'product' && <button className="cu-back" type="button" onClick={() => switchPanel('product')}><ArrowLeft size={17}/> 返回商品</button>}
      {(panel === 'product' || panel === 'tryon') && !store && !product && (
        <div className="cu-empty"><Glasses size={34}/><h2>{currentError ? '暂时无法打开商品' : '正在打开门店'}</h2>
          {currentError && <><p>{currentError}</p><NavButton onClick={() => navigate('/shop/main')}>返回门店</NavButton></>}
        </div>
      )}
      {panel === 'product' && store && <Storefront store={store} products={viewState.products} measurement={measurement}
        invite={refCode && !checkedShares[route]} visitState={visitState} onVisit={verifyVisit}
        onProduct={(p, nextPanel) => { verifyVisit(); navigate('/p/' + p.id + (refCode ? '?ref=' + encodeURIComponent(refCode) : ''), nextPanel); }}/>}
      {panel === 'product' && product && <>
        {(shareCode || refCode) && <div className="cu-shared">
          {shared?.error ? <Notice>{shared.error}</Notice> : <>
            <p>{shareCode ? '好友分享的试戴模卡' : '门店推广邀请'}</p>
            {shareCode && shared?.imageUrl && shared.releaseId === product.id && <img src={shared.imageUrl} alt="分享的五图试戴模卡"/>}
            {!checkedShares[route] && <NavButton onClick={verifyVisit} icon={Check}>确认访问</NavButton>}
          </>}
          <Notice>{visitState}</Notice>
        </div>}
        <ProductDetail key={product.id} product={product} measurement={measurement} buy={() => { verifyVisit(); addToCart(product); }}
          openFit={() => { verifyVisit(); switchPanel('tryon'); }} back={() => navigate(shopRoute)}/>
      </>}
      {panel === 'tryon' && product && <TryOn key={product.id} product={product} measurement={measurement}
        startingPhoto={lastTryOnPhoto.current} onPhotoOpened={photo => { lastTryOnPhoto.current = photo; }}
        changeProduct={() => navigate(shopRoute)} onMeasure={setMeasurement} onAdd={(url, replaceAt) => {
          const item = { id: globalThis.crypto?.randomUUID?.() || String(Date.now() + Math.random()), releaseId: product.id, label: product.name + ' · ' + product.color, url };
          setCandidates(previous => {
            const result = [...previous];
            if (replaceAt >= 0) result[replaceAt] = item;
            else if (result.length < 5) result.push(item);
            return result;
          });
        }} photos={photos} toCard={() => switchPanel('card')}/>}
      {panel === 'card' && <FitCard items={photos} setItems={setCandidates} card={card} setCard={setCard} share={share}
        setShare={setShare} releaseId={product?.id || cart[0]?.id || photos[0]?.releaseId}
        toFit={() => product ? switchPanel('tryon') : switchPanel('product')}
        toCheckout={() => switchPanel('checkout')}/>}
      {panel === 'checkout' && <Checkout items={cart} setItems={setCart} product={product} photoCount={photos.length}
        notice={buyMessage} openCard={() => switchPanel('card')} back={() => switchPanel('product')} addProduct={addToCart}/>}
      {panel === 'card' && below && !product && <button className="cu-button cu-neutral" onClick={() => navigate(shopRoute)}>打开门店挑选镜架<ArrowRight size={17}/></button>}
    </div>
  </main>;
}

function Storefront({ store, products = [], measurement, invite, visitState, onVisit, onProduct }) {
  const [category, setCategory] = useState('全部系列');
  const categories = ['全部系列', ...new Set(products.map(p => p.category).filter(Boolean))];
  const options = products.filter(p => category === '全部系列' || p.category === category)
    .sort((a, b) => (fitScore(b, measurement).score ?? -1) - (fitScore(a, measurement).score ?? -1));
  return <>
    <section className="cu-shop-hero">
      <div><p><Store size={17}/> {store.name}</p><h1>选一副合适的镜架</h1><span>查看镜架细节、尺寸和可试戴的款色。</span></div>
      {products[0]?.cover && <img src={products[0].cover} alt={products[0].name}/>}
    </section>
    {invite && <NavButton onClick={onVisit} icon={Check}>确认推广访问</NavButton>}
    <Notice>{visitState}</Notice>
    <nav className="cu-filters" aria-label="商品系列">
      {categories.map(label => <button type="button" aria-pressed={label === category} key={label} onClick={() => setCategory(label)}>{label}</button>)}
    </nav>
    {options.length === 0 && <div className="cu-empty">该系列当前没有已发布商品。</div>}
    <div className="cu-product-grid">{options.map(p => {
      const fit = fitScore(p, measurement);
      return <article className="cu-product-card" key={p.id}>
        <button className="cu-product-open" type="button" onClick={() => onProduct(p)}>
          <div className="cu-product-image">{p.cover ? <img src={p.cover} alt=""/> : <Glasses size={58}/>}</div>
          <div className="cu-product-card-body">
            <small>{p.category} · {p.color}</small><strong id={'shop-product-' + p.id}>{p.name}</strong><span>{productSpec(p)}</span>
            {measurement && <span>{fit.score === null ? fit.reason : `匹配 ${fit.score} · ${fit.reason}`}</span>}
            <div><b>{yuan(p.price)}</b><span className="cu-card-detail">详情<ChevronRight size={17}/></span></div>
          </div>
        </button>
        <div className="cu-product-actions">
          <button className="cu-button cu-neutral" type="button" aria-describedby={'shop-product-' + p.id} onClick={() => onProduct(p, 'tryon')}>
            <ScanFace size={17}/> 立即试戴
          </button>
        </div>
      </article>;
    })}</div>
  </>;
}

function ProductDetail({ product, measurement, openFit, buy, back }) {
  const pics = (product.images || []).filter(item => item?.url);
  const [smallScreen, setSmallScreen] = useState(() => matchMedia('(max-width: 760px)').matches);
  useEffect(() => {
    const media = matchMedia('(max-width: 760px)');
    const update = () => setSmallScreen(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  const model = smallScreen ? product.modelPreview || product.model : product.model || product.modelPreview;
  const gallery = product.cover && !pics.some(item => item.url === product.cover)
    ? [{ url: product.cover, view: 'cover' }, ...pics] : pics;
  const [picture, setPicture] = useState(0);
  const [mode, setMode] = useState('photo');
  const [zoom, setZoom] = useState(false);
  const current = gallery[picture] || gallery[0];
  const fit = fitScore(product, measurement);
  return <>
    <button className="cu-back" type="button" onClick={back}><ArrowLeft size={17}/> {product.storeName || '门店目录'}</button>
    <section className="cu-detail">
      <div className="cu-gallery">
        <div className="cu-gallery-main">
          {mode === 'three' && model ? <ModelViewer key={product.id} src={model} poster={current?.url || product.cover} view={cameraViews[current?.view] || 'angle'} background={/^#[\da-f]{6}$/i.test(product.snapshot?.background) ? product.snapshot.background : '#edf0e7'} modelMap={product.modelMap}/>
            : current?.url ? <img src={current.url} alt={product.name + ' ' + (photoViews[current.view] || current.view || '')}/> : <Glasses size={80}/>}
          {mode === 'photo' && current && <button type="button" className="cu-zoom" aria-label="放大照片" onClick={() => setZoom(true)}><Maximize2 size={17}/></button>}
        </div>
        <div className="cu-gallery-tabs">
          <button type="button" aria-pressed={mode === 'photo'} onClick={() => setMode('photo')}>商品图</button>
          {model && <button type="button" aria-pressed={mode === 'three'} onClick={() => setMode('three')}><Box size={16}/> 3D 展示</button>}
          <button type="button" onClick={openFit}><ScanFace size={16}/> 模特试戴</button>
        </div>
        {gallery.length > 0 && <div className="cu-thumbs" aria-label="查看其他角度">{gallery.map((img, i) => (
          <button key={img.url + i} type="button" aria-pressed={i === picture} onClick={() => { setPicture(i); }}>
            <img src={img.url} alt=""/><span>{photoViews[img.view] || img.view || '商品图'}</span>
          </button>
        ))}</div>}
      </div>
      <div className="cu-product-copy">
        <div className="cu-category">{product.category || '镜架'}<span>{product.stock > 0 ? '现货' : '缺货'}</span></div>
        <h1>{product.name}</h1>
        {product.description && <p>{product.description}</p>}
        <strong className="cu-price">{yuan(product.price)}</strong>
        <div className="cu-color"><span>当前款色</span><b>{product.color}</b></div>
        <div className="cu-spec">
          <div><h2>镜架规格</h2><span>{product.verified ? '已核验' : '展示规格待核验'}</span></div>
          <dl>{dimensions.map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{product.dimensions?.[key] ?? '—'} {product.dimensions?.[key] ? 'mm' : ''}</dd></div>)}</dl>
        </div>
        {measurement && <p className="cu-spec-fit">{fit.score === null ? fit.reason : `匹配值 ${fit.score} / 100 · ${fit.reason}`}</p>}
        <div className="cu-buybar">
          <button type="button" className="cu-button cu-main" onClick={openFit}><ScanFace size={18}/> 开始试戴</button>
          <button type="button" className="cu-button cu-dark" onClick={buy} disabled={!product.stock}><ShoppingBag size={17}/> 选购</button>
        </div>
      </div>
    </section>
    {zoom && <div className="cu-modal" role="dialog" aria-modal="true" aria-label="商品图放大" onClick={() => setZoom(false)}>
      <button type="button" className="cu-icon-btn" aria-label="关闭放大图片" onClick={() => setZoom(false)}><X size={22}/></button>
      <img src={current?.url} alt={product.name + '大图'}/>
    </div>}
  </>;
}

function TryOn({ product, photos, onAdd, toCard, measurement, onMeasure, startingPhoto, onPhotoOpened, changeProduct }) {
  const display = useRef(null);
  const video = useRef(null);
  const file = useRef(null);
  const activeCamera = useRef(null);
  const generation = useRef(0);
  const source = useRef(null);
  const face = useRef(null);
  const tuningLive = useRef(baseTuning);
  const overlayLive = useRef(null);
  const modelLive = useRef(null);
  const [tuning, setTuning] = useState(baseTuning);
  const [mode, setMode] = useState('photo');
  const [status, setStatus] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [camera, setCamera] = useState(false);
  const [calibrate, setCalibrate] = useState(false);
  const [manual, setManual] = useState(false);
  const [replaceAt, setReplaceAt] = useState(0);
  const [overlay, setOverlay] = useState(null);
  const [overlayState, setOverlayState] = useState('loading');
  const [modelState, setModelState] = useState('idle');
  const modelReady = modelState === 'ready';
  const [aligned, setAligned] = useState(false);
  const [manualConfirmed, setManualConfirmed] = useState(false);

  useEffect(() => {
    let active = true;
    setOverlay(null);
    setOverlayState('loading');
    const tryOnOverlay = product.modelMap?.tryOnOverlay || product.tryOnOverlay;
    const defaultOverlay = product.id.startsWith('sun') ? '/samples/sun-tryon.webp'
      : product.id.startsWith('metal') ? '/samples/metal-tryon.webp' : null;
    if (tryOnOverlay || defaultOverlay) loadPicture(tryOnOverlay || defaultOverlay).then(image => {
      if (active) { setOverlay(image); setOverlayState('ready'); }
    }).catch(() => { if (active) setOverlayState('generic'); });
    else setOverlayState('generic');
    return () => { active = false; };
  }, [product.id, product.modelMap, product.tryOnOverlay]);

  useEffect(() => {
    const controller = new AbortController();
    if (product.model && (product.modelMap?.orientation || product.snapshot?.photoModel === true)) {
      setModelState('loading');
      import('./tryon-model.js').then(
        ({ openTryOnModel }) => openTryOnModel(product, controller.signal, () => {
          if (!controller.signal.aborted) setModelState('unavailable');
        }),
      ).then(result => {
        if (controller.signal.aborted) { result?.dispose(); return; }
        modelLive.current = result;
        setModelState(result ? 'ready' : 'unavailable');
      }).catch(() => { if (!controller.signal.aborted) setModelState('unavailable'); });
    } else setModelState('unavailable');
    return () => {
      controller.abort();
      modelLive.current?.dispose();
      modelLive.current = null;
    };
  }, [product]);

  const stopCamera = useCallback(() => {
    if (activeCamera.current) {
      activeCamera.current.getTracks().forEach(track => track.stop());
      activeCamera.current = null;
    }
    setCamera(false);
  }, []);

  useEffect(() => () => {
    generation.current++;
    activeCamera.current?.getTracks().forEach(track => track.stop());
  }, []);

  useEffect(() => {
    tuningLive.current = tuning;
    overlayLive.current = overlay;
    if (!camera && display.current && source.current) {
      paintTryOn(display.current, source.current, product, face.current, tuning, overlay, modelLive.current);
    }
  }, [tuning, camera, product, overlay, mode, calibrate, modelReady]);

  const startPhoto = async (input, type) => {
    const ticket = ++generation.current;
    stopCamera();
    setMode(type);
    setLoaded(false);
    setAligned(false);
    setManualConfirmed(false);
    setCalibrate(false);
    setTuning(baseTuning);
    setStatus('正在打开照片');
    const uploaded = typeof input !== 'string';
    const url = uploaded ? URL.createObjectURL(input) : input;
    try {
      const image = await loadPicture(url);
      if (ticket !== generation.current) return;
      const prepared = copyFrame(image);
      if (uploaded) onPhotoOpened(input);
      source.current = prepared;
      face.current = null;
      paintTryOn(display.current, prepared, product, null, baseTuning, overlayLive.current, modelLive.current);
      setLoaded(true);
      setStatus('正在检测面部关键点');
      try {
        const detector = await getLandmarker('IMAGE');
        const result = detector.detect(prepared);
        if (ticket !== generation.current) return;
        face.current = faceGeometry(result, prepared.width, prepared.height);
        setAligned(Boolean(face.current));
        setStatus(face.current ? '已定位面部，可微调镜架' : '请用单人清晰照片，或手动调整镜架。');
      } catch {
        if (ticket !== generation.current) return;
        setStatus('面部模型暂不可用，请手动调整。');
      }
      paintTryOn(display.current, prepared, product, face.current, tuningLive.current, overlayLive.current, modelLive.current);
    } catch (error) {
      if (ticket === generation.current) setStatus(error.message);
    } finally {
      if (uploaded) URL.revokeObjectURL(url);
    }
  };

  useEffect(() => {
    if (startingPhoto) startPhoto(startingPhoto, 'photo');
    else startPhoto(portraits[0][0], 'model');
  }, []);

  const onChooseFile = event => {
    const value = event.target.files?.[0];
    event.target.value = '';
    if (!value) return;
    if ((!/^image\/(jpeg|png|webp|heic|heif)$/.test(value.type) && !/\.(jpe?g|png|webp|heic|heif)$/i.test(value.name)) || value.size > 25 * 1024 * 1024) {
      setStatus('请选择 25 MB 以内的照片。'); return;
    }
    startPhoto(value, 'photo');
  };

  const startCamera = async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setStatus('实时相机需要 HTTPS 或本机浏览器，请上传照片继续。'); return;
    }
    const ticket = ++generation.current;
    stopCamera();
    setMode('video');
    setLoaded(false);
    setAligned(false);
    setManualConfirmed(false);
    setCalibrate(false);
    setStatus('正在请求相机');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 960 } }, audio: false });
      if (ticket !== generation.current) { stream.getTracks().forEach(track => track.stop()); return; }
      activeCamera.current = stream;
      const player = video.current;
      player.srcObject = stream;
      await player.play();
      if (ticket !== generation.current) return;
      setCamera(true);
      setLoaded(true);
      setStatus('正在加载面部追踪');
      let timing = 0;
      let lastPaint = 0;
      let detector = null;
      let liveFace = null;
      getLandmarker('VIDEO').then(value => {
        if (ticket === generation.current) { detector = value; setStatus('相机已开启，请正视屏幕。'); }
      }).catch(() => {
        if (ticket === generation.current) setStatus('追踪暂不可用，可微调或上传照片。');
      });
      const loop = t => {
        if (ticket !== generation.current || !activeCamera.current) return;
        if (detector && t - timing > 58) {
          timing = t;
          try {
            const ratio = Math.min(1, 1600 / Math.max(player.videoWidth, player.videoHeight));
            liveFace = faceGeometry(detector.detectForVideo(player, t), Math.round(player.videoWidth * ratio), Math.round(player.videoHeight * ratio));
          } catch { liveFace = null; }
          setAligned(Boolean(liveFace));
        }
        if (display.current && t - lastPaint >= 1000 / 24) {
          lastPaint = t;
          paintTryOn(display.current, player, product, liveFace, tuningLive.current, overlayLive.current, modelLive.current);
        }
        requestAnimationFrame(loop);
      };
      requestAnimationFrame(loop);
    } catch {
      if (ticket !== generation.current) return;
      stopCamera();
      setStatus('相机无法开启。可检查浏览器相机权限或上传照片。');
    }
  };

  const openCalibration = () => {
    if (camera) {
      source.current = copyFrame(video.current);
      face.current = null;
      ++generation.current;
      stopCamera();
      setMode('photo');
      const frame = source.current;
      getLandmarker('IMAGE').then(detector => {
        if (source.current === frame) {
          face.current = faceGeometry(detector.detect(frame), frame.width, frame.height);
        }
      }).catch(() => {});
    }
    if (source.current) setCalibrate(true);
  };

  return <section className="cu-flow">
    <div className="cu-section-top">
      <div><h1>试戴 {product.name}</h1><p>{product.color} · {productSpec(product)}</p></div>
      <NavButton icon={Glasses} onClick={changeProduct}>换款试戴</NavButton>
    </div>
    {modelReady ? <p className="cu-fineprint">同款 3D 试戴 · 镜架随脸部朝向转动</p>
      : overlayState === 'ready' ? <p className="cu-fineprint">同款正面图试戴</p>
        : modelState === 'loading' ? <Notice>正在加载同款 3D。</Notice>
        : overlayState === 'generic' && <Notice>当前为通用镜架轮廓，商品试戴素材待补充。</Notice>}
    <div className="cu-try-grid">
      <div className="cu-fit-stage">
        <canvas ref={display} className="cu-try-canvas" hidden={!loaded || calibrate} aria-label="试戴画布"/>
        <video ref={video} muted playsInline className="cu-camera-source"/>
        {!loaded && !calibrate && <div className="cu-empty"><ScanFace size={38}/><p>选择模特、上传照片或开启相机</p></div>}
        {calibrate && source.current && <Calibration source={source.current} initialFace={face.current}
          onResult={value => { onMeasure(value); setCalibrate(false); setStatus(`已记录正脸投影面宽 ${value.width} mm`); }}
          cancel={() => setCalibrate(false)}/>}
      </div>
      <div className="cu-fit-controls">
        <div className="cu-tabline">
          <button type="button" aria-pressed={mode === 'model'} onClick={() => startPhoto(portraits[0][0], 'model')}><ScanFace size={17}/> 内置模特</button>
          <button type="button" aria-pressed={mode === 'photo'} onClick={() => file.current.click()}><ImagePlus size={17}/> 上传照片</button>
          <button type="button" aria-pressed={mode === 'video'} onClick={startCamera}><Camera size={17}/> 实时试戴</button>
          <input hidden ref={file} type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" onChange={onChooseFile}/>
        </div>
        {mode === 'model' && <div className="cu-portrait-options">{portraits.map(([url, label]) => (
          <button key={url} type="button" onClick={() => startPhoto(url, 'model')}><img src={url} alt=""/><span>{label}</span></button>
        ))}</div>}
        <div className="cu-fit-feedback">
          <Notice>{status}</Notice>
          {camera && <NavButton icon={X} onClick={() => { ++generation.current; stopCamera(); setLoaded(false); setStatus('相机已关闭。'); }}>关相机</NavButton>}
        </div>
        {photos.length === 5 && <label className="cu-field">五张已选齐，可替换其中一张
          <select value={replaceAt} onChange={event => setReplaceAt(Number(event.target.value))}>{photos.map((item, i) => <option key={item.id} value={i}>{i + 1}. {item.label}</option>)}</select>
        </label>}
        {loaded && !aligned && !calibrate && <label className="cu-check"><input type="checkbox" checked={manualConfirmed}
          onChange={event => setManualConfirmed(event.target.checked)}/> 我已检查镜架位置，确认保存这张手动试戴照。</label>}
        <div className={'cu-section-row cu-fit-actions' + (calibrate ? ' cu-fit-actions-inline' : '')}>
          <button type="button" className="cu-button cu-main" disabled={!loaded || calibrate ||
            (!modelReady && (overlayState === 'loading' || (modelState === 'loading' && overlayState !== 'ready'))) || (!aligned && !manualConfirmed)} onClick={() => {
            onAdd(display.current.toDataURL('image/jpeg', 0.93), photos.length === 5 ? replaceAt : -1);
            setStatus(photos.length === 5 ? '已替换候选照片。' : `已加入候选试戴（${photos.length + 1}/5）。`);
          }}><ImagePlus size={18}/> {photos.length === 5 ? '替换候选照片' : '加入候选试戴'}</button>
          <NavButton icon={ScanFace} onClick={toCard}>候选试戴 {photos.length}/5</NavButton>
        </div>
        <details className="cu-disclosure">
          <summary><SlidersHorizontal size={17}/> 调整与尺码 {measurement && <span>{measurement.width} mm</span>}</summary>
          <div>
            <div className="cu-section-row">
              <NavButton onClick={() => setManual(!manual)} icon={SlidersHorizontal} disabled={!loaded} aria-expanded={manual}>微调镜架</NavButton>
              <NavButton onClick={openCalibration} icon={Coins} disabled={!loaded || mode === 'model'}>硬币校准</NavButton>
              <NavButton disabled={!loaded || calibrate} icon={Download} onClick={() => saveImage(display.current.toDataURL('image/jpeg', 0.94), '戴么试戴.jpg')}>保存单张</NavButton>
            </div>
            {mode === 'model' && <p className="cu-fineprint">上传自己的正面照或用相机拍照后，可校准尺码。</p>}
            {manual && <div className="cu-tune">
              {[['scale', '缩放', 0.5, 1.8, 0.01], ['x', '水平', -25, 25, 0.1], ['y', '垂直', -25, 25, 0.1], ['roll', '旋转', -30, 30, 1]].map(([key, title, min, max, step]) =>
                <label key={key}>{title}<input type="range" min={min} max={max} step={step} value={tuning[key]} onChange={e => setTuning({ ...tuning, [key]: Number(e.target.value) })}/><b>{tuning[key]}</b></label>)}
              <NavButton icon={RotateCcw} onClick={() => setTuning(baseTuning)}>复位</NavButton>
            </div>}
            {measurement && <div className="cu-fit-summary"><Focus size={21}/><div>
              <b>面宽 {measurement.width} mm · {fitScore(product, measurement).reason}</b>
              <span>{measurement.confidence} · {measurement.method} · 正脸面颊外侧投影</span>
            </div></div>}
          </div>
        </details>
        <p className="cu-fineprint">照片和相机画面在当前页面处理，换款时可继续用同一张上传照片。公开分享模卡时需确认图像使用权。</p>
      </div>
    </div>
  </section>;
}

function Calibration({ source, initialFace, onResult, cancel }) {
  const canvas = useRef(null);
  const [face, setFace] = useState(initialFace);
  const [points, setPoints] = useState(() => initialFace?.endpoints || []);
  const [editing, setEditing] = useState(initialFace ? 2 : 0);
  const [coin, setCoin] = useState('custom');
  const [custom, setCustom] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [manualFrontal, setManualFrontal] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    let active = true;
    if (!initialFace) getLandmarker('IMAGE').then(detector => {
      if (active) setFace(faceGeometry(detector.detect(source), source.width, source.height));
    }).catch(() => {});
    return () => { active = false; };
  }, [source, initialFace]);

  useEffect(() => {
    const ctx = canvas.current.getContext('2d');
    ctx.drawImage(source, 0, 0);
    const radius = Math.max(5, Math.round(source.width * 0.008));
    ctx.lineWidth = radius / 3;
    ctx.strokeStyle = '#c8ed8d';
    for (let i = 0; i < 6; i += 2) {
      if (!points[i] || !points[i + 1]) continue;
      ctx.beginPath();
      ctx.moveTo(points[i].x, points[i].y);
      ctx.lineTo(points[i + 1].x, points[i + 1].y);
      ctx.stroke();
    }
    points.forEach((p, i) => {
      ctx.fillStyle = i === editing ? '#ffd865' : '#c8ed8d';
      ctx.beginPath();
      ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#20352a';
      ctx.stroke();
    });
  }, [source, points, editing]);

  const auto = () => {
    const coinResult = suggestCoin(source, face);
    if (!coinResult) {
      if (face) { setPoints(face.endpoints); setEditing(2); }
      setMessage('未发现可靠的圆形边缘，请按位置手动标点。');
      return;
    }
    setPoints([...face.endpoints, ...coinResult.pairs.flat()]);
    setEditing(2);
    setMessage('已建议硬币边缘。请确认币种，逐点复核，并检查反光或其他圆形物体。');
  };

  return <div className="cu-calibration">
    <div className="cu-section-top"><h2>硬币校准</h2><button type="button" className="cu-icon-btn" aria-label="关闭校准" onClick={cancel}><X size={20}/></button></div>
    <p>使用正面照，硬币完整可见并放在眉间附近。轻点照片复核面颊外侧、币面横径和纵径端点。</p>
    <canvas ref={canvas} className="cu-calibration-canvas" width={source.width} height={source.height} aria-label="校准标点画布" onPointerDown={event => {
      const rect = event.currentTarget.getBoundingClientRect();
      const p = { x: (event.clientX - rect.left) * source.width / rect.width, y: (event.clientY - rect.top) * source.height / rect.height };
      const list = [...points];
      list[editing] = p;
      setPoints(list);
      setEditing((editing + 1) % 6);
      setMessage('');
    }}/>
    <div className="cu-point-list">{pointLabels.map((label, i) =>
      <button type="button" key={label} aria-pressed={i === editing} onClick={() => setEditing(i)}>{points[i] ? '✓ ' : ''}{label}</button>)}</div>
    <div className="cu-section-row">
      <NavButton icon={Focus} onClick={auto}>自动建议测点</NavButton>
      <NavButton icon={RotateCcw} onClick={() => { setPoints([]); setEditing(0); setMessage(''); }}>重新标点</NavButton>
    </div>
    <div className="cu-field-row">
      <label className="cu-field">参考直径<select value={coin} onChange={e => { setCoin(e.target.value); setConfirmed(false); }}>
        <option value="custom">自定义直径</option><option value="22.25">2019 年版人民币 1 元 · 22.25 mm</option>
        <option value="25">1999 年版人民币 1 元 · 25 mm</option><option value="20.5">2019 年版人民币 5 角 · 20.5 mm</option>
      </select></label>
      {coin === 'custom' && <label className="cu-field">直径（mm）<input type="number" min="10" max="60" step=".01" value={custom}
        placeholder="输入实测直径" onChange={e => { setCustom(e.target.value); setConfirmed(false); }}/></label>}
    </div>
    <label className="cu-check"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)}/> 我已确认版别及直径，参考物完整可见且与本次面宽测量平面接近。</label>
    {!face && <label className="cu-check"><input type="checkbox" checked={manualFrontal} onChange={e => setManualFrontal(e.target.checked)}/> 我已复核正视、面部无遮挡及端点位置。</label>}
    <Notice>{message}</Notice>
    <button type="button" className="cu-button cu-main" onClick={() => {
      const result = evaluateMeasurement({
        points, face, diameter: Number(coin === 'custom' ? custom : coin), confirmed, manualFrontal,
        imageWidth: source.width, imageHeight: source.height,
      });
      if (result.reason) setMessage(result.reason);
      else onResult(result);
    }}><Check size={18}/> 确认并估测</button>
    <p className="cu-fineprint">结果用于选款参考。镜腿、鼻托与验配尺寸由对应真实测量确认。</p>
  </div>;
}

function FitCard({ items, setItems, card, setCard, share, setShare, releaseId, toFit, toCheckout }) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [consent, setConsent] = useState(false);
  const [systemConsent, setSystemConsent] = useState(false);
  const [preview, setPreview] = useState('');
  const [pendingSharedUrl, setPendingSharedUrl] = useState('');
  const [shareOpen, setShareOpen] = useState(false);
  const shareId = share?.code;
  const move = (from, to) => setItems(previous => {
    const changed = [...previous];
    [changed[from], changed[to]] = [changed[to], changed[from]];
    return changed;
  });

  const run = async task => {
    setBusy(true);
    setStatus('');
    try { await task(); }
    catch (error) {
      if (error.name !== 'AbortError') setStatus(error.message);
    } finally { setBusy(false); }
  };

  const generate = () => run(async () => {
    if (items.length !== 5) {
      setStatus(`还需 ${5 - items.length} 张有效试戴照。`);
      return;
    }
    setCard(await buildCard(items));
    setStatus('已生成 1800 × 2470 模卡。');
  });

  const recordEvent = event => shareId ? api('/shares/' + encodeURIComponent(shareId) + '/events', 'POST', { event }).catch(() => {}) : Promise.resolve();

  const shareSystemFile = async () => {
    if (!navigator.share || !navigator.canShare) return;
    const image = await fetch(card.url).then(response => response.blob());
    const file = new File([image], '戴么五图模卡.jpg', { type: 'image/jpeg' });
    const data = { title: '我的试戴模卡', files: [file] };
    if (!navigator.canShare(data)) {
      setStatus('当前设备支持保存后分享此图。');
      return;
    }
    await navigator.share(data);
    await recordEvent('system_completed');
    setStatus('系统分享已完成。');
  };

  const publish = () => run(async () => {
    await publicSession();
    const data = await api('/shares', 'POST', { releaseId, consent: true, image: card.share });
    setShare(data);
    setPendingSharedUrl(data.url);
    setStatus('分享链接已生成。有效访问按门店活动记录。');
  });

  const revoke = () => run(async () => {
    await api('/shares/' + encodeURIComponent(shareId), 'DELETE');
    setShare(null);
    setPendingSharedUrl('');
    setStatus('分享链接已撤回。');
  });

  return <section className="cu-flow">
    <div className="cu-section-top"><div><h1>候选试戴</h1><p>已挑选 {items.length} / 5 张，第一张作为模卡主图。</p></div>
      <NavButton onClick={toFit} icon={ImagePlus}>{items.length === 5 ? '替换试戴照' : '添加试戴照'}</NavButton></div>
    <Notice>{status}</Notice>
    <div className="cu-section-row cu-card-actions">
      {card ? <>
        <button type="button" className="cu-button cu-main" disabled={busy} onClick={() => {
          saveImage(card.url, '戴么五图模卡.jpg');
          recordEvent('saved');
          setStatus('已请求保存。可从设备相册或下载目录打开。');
        }}><Download size={17}/> 下载合成图</button>
        <NavButton icon={Share2} onClick={() => setShareOpen(!shareOpen)} aria-expanded={shareOpen} aria-controls="cu-card-share">分享模卡</NavButton>
      </> : <button type="button" className="cu-button cu-main" disabled={busy} onClick={generate}><ScanFace size={17}/> 生成五图模卡</button>}
      <NavButton icon={ShoppingBag} onClick={toCheckout}>确认购买</NavButton>
    </div>
    {card && <div className="cu-card-result">
      <button className="cu-card-result-preview" type="button" aria-label="放大模卡" onClick={() => setPreview(card.url)}>
        <img src={card.url} alt="生成的五图试戴模卡"/><span><Maximize2 size={16}/> 放大模卡</span>
      </button>
      <div className="cu-share-panel" id="cu-card-share" hidden={!shareOpen}>
        <h2>分享模卡</h2>
        <p>你可以保存后发朋友圈，或创建可撤回的链接。公开链接可被转发。</p>
        {typeof navigator.share === 'function' && <>
          <label className="cu-check"><input type="checkbox" checked={systemConsent} onChange={e => setSystemConsent(e.target.checked)}/> 我已确认有权通过系统分享模卡中所有人物的图片。</label>
          <NavButton icon={Share2} disabled={busy || !systemConsent} onClick={() => run(shareSystemFile)}>系统分享图片</NavButton>
        </>}
        {shareId ? <>
          <label className="cu-field">分享链接<input readOnly value={pendingSharedUrl || share.url || ''} onFocus={event => event.target.select()}/></label>
          <div className="cu-section-row">
            {typeof navigator.share === 'function' && <NavButton icon={Share2} disabled={busy} onClick={() => run(async () => {
              await navigator.share({ title: '我的试戴模卡', url: share.url });
              await recordEvent('system_completed');
              setStatus('系统分享已完成。');
            })}>系统分享链接</NavButton>}
            {navigator.clipboard && <NavButton icon={Link2} disabled={busy} onClick={() => run(async () => {
              await navigator.clipboard.writeText(share.url);
              setStatus('链接已复制。');
            })}>复制链接</NavButton>}
            <NavButton icon={Trash2} disabled={busy} onClick={revoke}>撤回公开分享</NavButton>
          </div>
        </> : <>
          <label className="cu-check"><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)}/> 我有权使用模卡中所有人物的图片，同意上传合成图并公开分享。</label>
          <NavButton icon={Link2} disabled={busy || !consent || !releaseId} onClick={publish}>创建公开链接</NavButton>
        </>}
      </div>
    </div>}
    {items.length === 0 && <div className="cu-empty"><ScanFace size={40}/><h2>添加五张试戴照</h2><p>不同款式、款色和人物可以放在同一张模卡上。</p></div>}
    {items.length > 0 && <div className="cu-card-grid">{items.map((item, i) => <article key={item.id} className="cu-card-tile">
      <button type="button" className="cu-card-preview" onClick={() => setPreview(item.url)} aria-label={'预览 ' + item.label}><img src={item.url} alt={item.label}/></button>
      <strong>{item.label}</strong>
      <div>
        <button type="button" disabled={busy || i === 0} aria-label={'上移第 ' + (i + 1) + ' 张'} onClick={() => move(i, i - 1)}><ArrowUp size={16}/></button>
        <button type="button" disabled={busy || i === items.length - 1} aria-label={'下移第 ' + (i + 1) + ' 张'} onClick={() => move(i, i + 1)}><ArrowDown size={16}/></button>
        <button type="button" aria-label={'下载第 ' + (i + 1) + ' 张'} onClick={() => saveImage(item.url, `戴么试戴-${i + 1}.jpg`)}><Download size={16}/></button>
        <button type="button" disabled={busy} aria-label={'删除第 ' + (i + 1) + ' 张'} onClick={() => setItems(previous => previous.filter(photo => photo.id !== item.id))}><Trash2 size={16}/></button>
      </div>
    </article>)}</div>}
    {card && <button type="button" className="cu-back cu-rebuild-card" disabled={busy} onClick={generate}><RotateCcw size={16}/> 重新生成模卡</button>}
    {!card && shareId && <div className="cu-section-row"><NavButton icon={Trash2} disabled={busy} onClick={revoke}>撤回此前公开链接</NavButton></div>}
    {preview && <div className="cu-modal" role="dialog" aria-modal="true" aria-label="试戴图片预览" onClick={() => setPreview('')}>
      <button className="cu-icon-btn" type="button" aria-label="关闭预览" onClick={() => setPreview('')}><X size={20}/></button>
      <img src={preview} alt={preview === card?.url ? '试戴模卡大图' : '候选试戴大图'}/>
    </div>}
  </section>;
}

const orderLabels = {
  pending: '待支付', pending_payment: '待支付', unpaid: '待支付', paid: '已支付', succeeded: '已支付',
  failed: '支付失败', payment_failed: '支付失败', cancelled: '已取消', canceled: '已取消', expired: '已超时',
  refunded: '已退款',
};
const awaitingPayment = new Set(['pending', 'pending_payment', 'unpaid', 'failed', 'payment_failed']);

function Checkout({ items, setItems, product, photoCount, openCard, back, notice, addProduct }) {
  const [shipping, setShipping] = useState({ name: '', phone: '', address: '' });
  const [status, setStatus] = useState('');
  const [order, setOrder] = useState(null);
  const [busy, setBusy] = useState(false);
  const request = useRef({});
  const total = items.reduce((sum, item) => sum + item.price * item.quantity, 0);
  const key = 'daimo.previous-order';
  const [savedOrder, setSavedOrder] = useState(() => {
    try { return sessionStorage.getItem(key) || ''; }
    catch { return ''; }
  });
  const [confirmedOrder, setConfirmedOrder] = useState(false);

  const clearOrder = () => {
    setOrder(null);
    setSavedOrder('');
    setConfirmedOrder(false);
    try { sessionStorage.removeItem(key); } catch {}
  };
  const updateOrder = value => {
    setOrder(value);
    setSavedOrder(value.id);
    try { sessionStorage.setItem(key, value.id); } catch {}
    if (['paid', 'succeeded'].includes(value.status)) setItems([]);
  };
  const run = async fn => {
    setBusy(true);
    setStatus('');
    try {
      await publicSession();
      await fn();
    } catch (error) { setStatus(error.message); }
    finally { setBusy(false); }
  };
  const create = event => {
    event.preventDefault();
    run(async () => {
      const body = { shipping, items: items.map(item => ({ releaseId: item.id, quantity: item.quantity })) };
      const fingerprint = JSON.stringify(body);
      if (request.current.fingerprint !== fingerprint) request.current = {
        fingerprint, id: globalThis.crypto?.randomUUID?.() || String(Date.now() + Math.random()),
      };
      const result = await api('/orders', 'POST', { ...body, requestId: request.current.id });
      updateOrder(result.order);
      setStatus('订单已创建，请核对服务端金额及付款状态。');
    });
  };
  const orderDemo = order && ['demo', 'test', 'test_payment'].includes(order.paymentMode);
  const gatewayAvailable = order && !orderDemo && order.paymentMode !== 'unconfigured';
  const pay = outcome => run(async () => {
    const result = await api('/orders/' + encodeURIComponent(order.id) + '/pay', 'POST', { outcome });
    updateOrder(result.order);
    setStatus(outcome === 'failure' ? '已记录测试支付失败。可重新支付或取消订单。' : '已收到服务端测试支付结果。');
  });
  const goToGateway = () => run(async () => {
    const { order: current } = await api('/orders/' + encodeURIComponent(order.id) + '/pay', 'POST', {});
    updateOrder(current);
    if (current.paymentUrl) location.assign(current.paymentUrl);
  });
  const refresh = id => run(async () => {
    const result = await api('/orders/' + encodeURIComponent(id));
    updateOrder(result.order);
  });
  const cancel = () => run(async () => {
    const result = await api('/orders/' + encodeURIComponent(order.id) + '/cancel', 'POST');
    updateOrder(result.order);
    setStatus('订单状态已更新。');
  });
  const shownOrderStatus = order ? (order.paymentStatus === 'failed' && awaitingPayment.has(order.status) ? '支付失败，可重试'
    : orderLabels[order.status] || order.status) : '';

  return <section className="cu-flow">
    <div className="cu-section-top"><div><h1>确认购买</h1><p>核对所选款色、数量和收货信息。</p></div>
      <NavButton icon={ScanFace} onClick={openCard}>候选试戴 {photoCount}/5</NavButton></div>
    <Notice>{status || notice}</Notice>
    {order ? <div className="cu-order-result">
      <div className="cu-section-top"><h2>{shownOrderStatus}</h2><span className="cu-category">{yuan(order.total)}</span></div>
      <dl><div><dt>订单号</dt><dd>{order.id}</dd></div>
        <div><dt>付款渠道</dt><dd>{orderDemo ? '测试支付' : gatewayAvailable ? '配置的支付网关' : '待开通'}</dd></div>
        {order.expiresAt && awaitingPayment.has(order.status) && <div><dt>支付截止</dt><dd>{new Date(order.expiresAt).toLocaleString('zh-CN')}</dd></div>}</dl>
      {Array.isArray(order.items) && order.items.length > 0 && <ul>{order.items.map((item, index) => (
        <li key={item.releaseId || item.skuId || index}>{item.name || item.title || item.skuId || '商品'}{item.color ? ' · ' + item.color : ''} × {item.quantity}</li>
      ))}</ul>}
      <div className="cu-section-row">
        {awaitingPayment.has(order.status) && orderDemo && <>
          <button type="button" className="cu-button cu-main" disabled={busy} onClick={() => pay('success')}><Check size={18}/> 完成测试支付</button>
          <NavButton disabled={busy} onClick={() => pay('failure')}>模拟付款失败</NavButton>
        </>}
        {awaitingPayment.has(order.status) && gatewayAvailable &&
          <button type="button" className="cu-button cu-main" disabled={busy} onClick={goToGateway}>前往支付</button>}
        <NavButton disabled={busy} icon={RotateCcw} onClick={() => refresh(order.id)}>查询状态</NavButton>
        {awaitingPayment.has(order.status) && <NavButton disabled={busy} onClick={cancel}>取消订单</NavButton>}
        {!awaitingPayment.has(order.status) && <NavButton disabled={busy} onClick={() => {
          request.current = {};
          clearOrder();
          setStatus('');
        }}>返回选购</NavButton>}
      </div>
    </div> : <>
      {savedOrder && <div className="cu-section-row"><NavButton icon={RotateCcw} disabled={busy} onClick={() => refresh(savedOrder)}>查找上次订单</NavButton></div>}
      {product && !items.some(item => item.id === product.id) && <div className="cu-section-row">
        <NavButton icon={ShoppingBag} disabled={!product.stock} onClick={() => addProduct(product)}>选择 {product.name} · {product.color}</NavButton>
      </div>}
      {items.length === 0 ? <div className="cu-empty"><ShoppingBag size={40}/><h2>请先选择商品</h2><NavButton onClick={back}>返回商品</NavButton></div> :
        <form className="cu-checkout-grid" onSubmit={create}>
          <div className="cu-order-lines">
            {items.map(item => <article key={item.id} className="cu-order-item">
              {item.cover ? <img src={item.cover} alt=""/> : <Glasses size={30}/>}
              <div><strong>{item.name}</strong><span>{item.color} · {yuan(item.price)}</span><span>可售 {item.stock} 件</span></div>
              <label className="cu-field cu-qty">数量<input type="number" min="1" max={Math.max(1, item.stock)} value={item.quantity}
                onChange={e => setItems(previous => previous.map(row => row.id === item.id ? { ...row, quantity: Math.max(1, Math.min(item.stock, Number(e.target.value) || 1)) } : row))}/></label>
              <button type="button" className="cu-icon-btn" aria-label={'移除 ' + item.name} onClick={() => setItems(previous => previous.filter(row => row.id !== item.id))}><Trash2 size={17}/></button>
            </article>)}
            <div className="cu-section-row"><NavButton icon={ArrowLeft} onClick={back}>继续选款</NavButton></div>
          </div>
          <div className="cu-shipping">
            <h2>收货信息</h2>
            <label className="cu-field">收货人<input required autoComplete="shipping name" maxLength={50} value={shipping.name}
              onChange={e => setShipping({ ...shipping, name: e.target.value })}/></label>
            <label className="cu-field">手机号码<input required type="tel" autoComplete="shipping tel" maxLength={24} value={shipping.phone}
              onChange={e => setShipping({ ...shipping, phone: e.target.value })}/></label>
            <label className="cu-field">收货地址<textarea required autoComplete="shipping street-address" maxLength={250} value={shipping.address}
              onChange={e => setShipping({ ...shipping, address: e.target.value })}/></label>
            <p className="cu-total"><span>商品合计</span><b>{yuan(total)}</b></p>
            <label className="cu-check"><input type="checkbox" checked={confirmedOrder} onChange={e => setConfirmedOrder(e.target.checked)}/> 我确认本次购买的商品和收货信息。</label>
            <button type="submit" disabled={busy || !confirmedOrder} className="cu-button cu-main"><ShoppingBag size={17}/> {busy ? '正在提交' : '创建订单'}</button>
          </div>
        </form>}
    </>}
  </section>;
}
