import { useEffect, useState } from 'react';
import { Aperture, ArrowDown, ArrowRight, Glasses, Store } from 'lucide-react';
import './home.css';

const shopPath = '/shop/main';
const priceFormat = new Intl.NumberFormat('zh-CN', {
  style: 'currency', currency: 'CNY', minimumFractionDigits: 0, maximumFractionDigits: 2,
});

function ProductCover({ cover }) {
  const [failed, setFailed] = useState(false);
  return <div className="project-home-cover" aria-hidden="true">
    {cover && !failed ? <img src={cover} alt="" onError={() => setFailed(true)}/> : <Glasses size={38} strokeWidth={1.35}/>}
  </div>;
}

export default function Home({ onNavigate }) {
  const [catalog, setCatalog] = useState({ state: 'loading', products: [] });
  const [attempt, setAttempt] = useState(0);
  const [draft, setDraft] = useState(null);

  useEffect(() => {
    const controller = new AbortController();
    async function loadCatalog() {
      try {
        const response = await fetch('/api/public/shops/main', { signal: controller.signal });
        if (!response.ok) throw new Error('商品列表暂时无法加载');
        const result = await response.json();
        if (!Array.isArray(result.products)) throw new Error('商品列表格式异常');
        if (!controller.signal.aborted) setCatalog({ state: 'ready', products: result.products });
      } catch {
        if (!controller.signal.aborted) setCatalog({ state: 'error', products: [] });
      }
    }
    loadCatalog();
    return () => controller.abort();
  }, [attempt]);

  useEffect(() => {
    const controller = new AbortController();
    const previousTitle = document.title;
    document.title = '戴么眼镜 · 选购与试戴';

    async function loadDraft() {
      const response = await fetch('/api/manage/context', { signal: controller.signal });
      if (!response.ok) return;
      const { actor } = await response.json();
      if (!actor || !['admin', 'staff'].includes(actor.role)) return;
      const workspace = await fetch('/api/manage/workspace?storeId=' + encodeURIComponent(actor.storeId), { signal: controller.signal });
      if (!workspace.ok) return;
      const { draft: saved } = await workspace.json();
      const active = saved?.projects?.find(project => project.id === saved.active);
      if (active && !controller.signal.aborted) setDraft(active.name);
    }

    loadDraft().catch(() => {});
    return () => {
      controller.abort();
      document.title = previousTitle;
    };
  }, []);

  return <main className="project-home">
    <header className="project-home-header">
      <div className="project-home-brand">
        <span className="project-home-logo" aria-hidden="true">戴</span>
        <strong>戴么眼镜</strong>
      </div>
      <a className="project-home-merchant-link" href="#merchant-access">门店工作入口 <ArrowDown size={15} aria-hidden="true"/></a>
    </header>

    <section className="project-home-feature" aria-labelledby="home-heading">
      <div className="project-home-intro">
        <h1 id="home-heading">眼镜选购与试戴</h1>
        <p>查看款式、颜色和尺寸，用照片或摄像头试戴，也可先用模特体验。</p>
        <a className="project-home-button" href={shopPath} onClick={event => onNavigate?.(event, shopPath)}>
          进入顾客店铺 <ArrowRight size={19} aria-hidden="true"/>
        </a>
      </div>

      <div className="project-home-catalog">
        <h2>店铺镜架</h2>
        {catalog.products.length > 0 ? <ul className="project-home-products">
          {catalog.products.slice(0, 2).map(product => {
            const path = '/p/' + encodeURIComponent(product.id);
            return <li key={product.id}>
              <a className="project-home-product" href={path} onClick={event => onNavigate?.(event, path)}>
                <ProductCover key={product.cover} cover={product.cover}/>
                <div className="project-home-product-info">
                  <h3>{product.name}</h3>
                  <span className="project-home-product-color">{product.color || product.category}</span>
                  <div className="project-home-product-bottom">
                    <span>{Number.isFinite(product.price) && priceFormat.format(product.price)}</span>
                    <ArrowRight size={16} aria-hidden="true"/>
                  </div>
                </div>
              </a>
            </li>;
          })}
        </ul> : <div className="project-home-catalog-state">
          <p role="status">{catalog.state === 'loading' ? '正在加载款式…' : catalog.state === 'error' ? '款式暂时无法加载。' : '店铺暂未发布款式。'}</p>
          {catalog.state === 'error' && <button type="button" onClick={() => {
            setCatalog({ state: 'loading', products: [] });
            setAttempt(value => value + 1);
          }}>重新加载</button>}
        </div>}
      </div>
    </section>

    <section className="project-home-merchant" id="merchant-access" aria-labelledby="merchant-heading">
      <h2 id="merchant-heading">门店工作入口</h2>
      <div className="project-home-merchant-grid">
        <div className="project-home-operation">
          <a className="project-home-operation-link" href="/workbench#workbench">
            <span className="project-home-operation-icon"><Aperture size={21} aria-hidden="true"/></span>
            <span><strong>产品工作台</strong><small>上传照片、制作 3D、渲染出图</small></span>
            <ArrowRight size={17} aria-hidden="true"/>
          </a>
          {draft && <a className="project-home-resume" href="/workbench#workbench">继续制作 · {draft}</a>}
        </div>
        <div className="project-home-operation">
          <a className="project-home-operation-link" href="/workbench#stores">
            <span className="project-home-operation-icon"><Store size={21} aria-hidden="true"/></span>
            <span><strong>多级门店</strong><small>管理商品、库存、发布和订单</small></span>
            <ArrowRight size={17} aria-hidden="true"/>
          </a>
        </div>
      </div>
    </section>
  </main>;
}
