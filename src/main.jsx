import React, { Suspense, lazy, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import Home from './Home.jsx';

const App = lazy(() => import('./App.jsx'));
const Customer = lazy(() => import('./Customer.jsx'));

function Project() {
  const [address, setAddress] = useState(() => location.href);
  const [accessError, setAccessError] = useState(null);
  const [accessAttempt, setAccessAttempt] = useState(0);
  const url = new URL(address);
  const shareParameters = new URLSearchParams(url.hash.slice(1));
  const access = shareParameters.get('access');

  useEffect(() => {
    const synchronize = () => setAddress(location.href);
    addEventListener('hashchange', synchronize);
    addEventListener('popstate', synchronize);
    return () => {
      removeEventListener('hashchange', synchronize);
      removeEventListener('popstate', synchronize);
    };
  }, []);

  useEffect(() => {
    if (!access) return;
    const controller = new AbortController();
    async function openSharedProject() {
      setAccessError(null);
      try {
        const response = await fetch('/api/manage/share-access', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ token: access }),
          signal: controller.signal,
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || '项目访问暂时无法确认，请重试。');
        if (controller.signal.aborted) return;
        const destination = new URL(location.href);
        const parameters = new URLSearchParams(destination.hash.slice(1));
        parameters.delete('access');
        destination.hash = [...parameters].map(([key, value]) => value ? new URLSearchParams([[key, value]]).toString() : encodeURIComponent(key)).join('&');
        history.replaceState(null, '', destination.pathname + destination.search + destination.hash);
        setAddress(location.href);
      } catch (error) {
        if (!controller.signal.aborted) setAccessError({ token: access, message: error.message });
      }
    }
    openSharedProject();
    return () => controller.abort();
  }, [access, accessAttempt]);

  if (access) {
    const error = accessError?.token === access ? accessError.message : '';
    return <main className="workspace"><section className="workspace-access">
      <h1>戴么眼镜</h1>
      <p role={error ? 'alert' : 'status'}>{error || '正在打开项目…'}</p>
      {error && <div>
        <button className="button button-primary" onClick={() => setAccessAttempt(value => value + 1)}>重新打开</button>
        <a className="button" href="/">返回首页</a>
      </div>}
    </section></main>;
  }

  function navigate(event, path) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    history.pushState(null, '', path);
    setAddress(location.href);
    window.scrollTo({ top: 0 });
  }

  const isCustomer = /^\/(p|shop|card|s|c)(\/|$)/.test(url.pathname);
  const isHome = url.pathname === '/' && !['#workbench', '#stores'].includes(url.hash);
  return <Suspense fallback={<p className="app-loading">正在打开戴么眼镜…</p>}>
    {isHome ? <Home onNavigate={navigate}/> : isCustomer ? <Customer onNavigate={navigate}/> : <App/>}
  </Suspense>;
}

createRoot(document.getElementById('root')).render(<Project/>);
