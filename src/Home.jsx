import { useEffect, useState } from 'react';
import { Glasses } from 'lucide-react';
import './home.css';

export default function Home({ onNavigate }) {
  const [product, setProduct] = useState(null);
  const [imageFailed, setImageFailed] = useState(false);
  const [draft, setDraft] = useState(null);

  useEffect(() => {
    const controller = new AbortController();
    const previousTitle = document.title;
    document.title = '戴么眼镜 · 线上体验';
    fetch('/api/public/shops/main', { signal: controller.signal })
      .then(response => response.ok ? response.json() : null)
      .then(result => {
        if (controller.signal.aborted) return;
        const products = result?.products || [];
        setProduct(products.find(item => item.category === '板材' && item.cover) || products.find(item => item.cover) || null);
      })
      .catch(() => {});
    fetch('/api/manage/context', { signal: controller.signal })
      .then(response => response.ok ? response.json() : null)
      .then(async result => {
        const actor = result?.actor;
        if (!actor || !['admin','staff'].includes(actor.role)) return;
        const response = await fetch('/api/manage/workspace?storeId=' + encodeURIComponent(actor.storeId), { signal: controller.signal });
        if (!response.ok) return;
        const workspace = await response.json();
        if (controller.signal.aborted) return;
        const active = workspace.draft?.projects?.find(project => project.id === workspace.draft?.active);
        if (active) setDraft(active);
      }).catch(() => {});
    return () => {
      controller.abort();
      document.title = previousTitle;
    };
  }, []);

  return <main className="project-home">
    <section className="project-home-card">
      <header className="project-home-brand">
        <span className="project-home-logo" aria-hidden="true">戴</span>
        <strong>戴么眼镜</strong>
      </header>
      <div className="project-home-feature">
        <div>
          <h1>眼镜线上体验</h1>
          <p>挑选镜架、查看 3D、照片试戴，保存五图选款记录。</p>
          <nav className="project-home-links" aria-label="项目入口">
            <a className="project-home-button primary" href="/shop/main" onClick={event => onNavigate?.(event, '/shop/main')}>进入顾客店铺 <span aria-hidden="true">↗</span></a>
            <div className="project-home-secondary">
              <a className="project-home-button" href="/workbench#workbench">产品工作台</a>
              <a className="project-home-button" href="/workbench#stores">多级门店</a>
            </div>
            <small className="project-home-merchant-note">工作台制作商品并保存到门店，门店管理库存、发布和订单。</small>
            {draft && <a className="project-home-resume" href="/workbench#workbench">继续制作 · {draft.name} →</a>}
          </nav>
        </div>
        <div className="project-home-art">
          {product?.cover && !imageFailed
            ? <img src={product.cover} alt={product.name} onError={() => setImageFailed(true)}/>
            : <Glasses size={120} strokeWidth={1} aria-hidden="true"/>}
        </div>
      </div>
    </section>
  </main>;
}
