'use client';

import { ensurePushSubscription } from '@/lib/vapid';
import { usePathname, useRouter } from 'next/navigation';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useOperatorBranding } from '@/lib/useOperatorBranding';

// The CCN APK's WebView has been observed dropping the auth cookie after a
// short time (regular browsers are unaffected). As a fallback, every
// /api/admin/* fetch also carries the token from localStorage as an
// Authorization header — proxy.ts accepts either. Patched once at
// module load so every existing `fetch(...)` call across the admin section
// picks it up without having to be rewritten individually.
if (typeof window !== 'undefined' && !(window as any).__ccnAdminFetchPatched) {
  (window as any).__ccnAdminFetchPatched = true;
  const originalFetch = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes('/api/admin/')) {
      let token: string | null = null;
      try { token = localStorage.getItem('ccn_admin_token'); } catch { /* storage unavailable */ }
      if (token) {
        const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
        if (!headers.has('Authorization')) headers.set('Authorization', `Bearer ${token}`);
        init = { ...init, headers };
      }
    }
    return originalFetch(input, init);
  };
}

type NavItem = { href: string; label: string; icon: string; desc: string };

const NAV_ITEMS: NavItem[] = [
  { href: '/admin/pending', label: 'Pending', icon: '⏳', desc: 'Activations' },
  { href: '/admin/recharges', label: 'Recharges', icon: '💳', desc: 'All orders' },
  { href: '/admin/online-recharge', label: 'Website On/Off', icon: '🟢', desc: 'Open or close online recharge' },
  { href: '/admin/revenue', label: 'Revenue', icon: '📊', desc: 'Earnings & charts' },
  { href: '/admin/expiring', label: 'Expiring', icon: '🔔', desc: 'Plans expiring soon' },
  { href: '/admin/autopay', label: 'AutoPay', icon: '🔁', desc: 'Monthly mandates' },
  { href: '/admin/deliveries', label: 'Deliveries', icon: '🚚', desc: 'Deliveries' },
  { href: '/admin/customers', label: 'Customers', icon: '👥', desc: 'Manage users' },
  { href: '/admin/plans', label: 'Plans', icon: '📋', desc: 'Manage plans' },
  { href: '/admin/accessories', label: 'Accessories', icon: '📦', desc: 'Manage products' },
  { href: '/admin/advertisements', label: 'Ads', icon: '📢', desc: 'Business posters' },
  { href: '/admin/stream-ads', label: 'Live Ads', icon: '📺', desc: 'Stream banner bookings' },
  { href: '/admin/coupon', label: 'Daily Coupon', icon: '🎟️', desc: 'Code for the channel' },
  { href: '/admin/expenses', label: 'Expenses', icon: '💰', desc: 'Payroll & costs' },
  { href: '/admin/retrack', label: 'Retrack', icon: '📺', desc: 'STB retrack requests' },
  { href: '/admin/settings', label: 'Settings', icon: '⚙️', desc: 'Config' },
];

const NAV_ORDER_KEY = 'ccn_admin_nav_order';

// The saved order first; anything not in it (e.g. a page added later) keeps its default spot at the end.
function applyNavOrder(order: string[]): NavItem[] {
  const byHref = new Map(NAV_ITEMS.map((i) => [i.href, i]));
  const ordered = order.map((h) => byHref.get(h)).filter((i): i is NavItem => Boolean(i));
  return [...ordered, ...NAV_ITEMS.filter((i) => !order.includes(i.href))];
}

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const branding = useOperatorBranding();
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [loading, setLoading] = useState(true);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [navOrder, setNavOrder] = useState<string[]>([]);
  const [sorting, setSorting] = useState(false);

  // The admin's own menu order, kept on this device.
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(NAV_ORDER_KEY) || '[]');
      if (Array.isArray(saved)) setNavOrder(saved.filter((h): h is string => typeof h === 'string'));
    } catch { /* storage unavailable or bad JSON — keep the default order */ }
  }, []);

  const saveNavOrder = (order: string[]) => {
    setNavOrder(order);
    try { localStorage.setItem(NAV_ORDER_KEY, JSON.stringify(order)); } catch { /* storage unavailable */ }
  };
  const moveNav = (href: string, step: -1 | 1) => {
    const list = applyNavOrder(navOrder).map((i) => i.href);
    const from = list.indexOf(href);
    const to = from + step;
    if (from < 0 || to < 0 || to >= list.length) return;
    [list[from], list[to]] = [list[to], list[from]];
    saveNavOrder(list);
  };
  const moveNavToTop = (href: string) => {
    saveNavOrder([href, ...applyNavOrder(navOrder).map((i) => i.href).filter((h) => h !== href)]);
  };
  const resetNavOrder = () => {
    setNavOrder([]);
    try { localStorage.removeItem(NAV_ORDER_KEY); } catch { /* storage unavailable */ }
  };

  useEffect(() => {
    if (pathname === '/admin/login') { setLoading(false); return; }
    const checkAuth = async () => {
      try {
        const response = await fetch('/api/admin/stats');
        if (response.ok) setIsAuthenticated(true);
        else router.push('/admin/login');
      } catch { router.push('/admin/login'); }
      finally { setLoading(false); }
    };
    checkAuth();
  }, [pathname, router]);

  useEffect(() => { setMobileMenuOpen(false); }, [pathname]);

  useEffect(() => {
    if (!isAuthenticated) return;
    const registerAdminPush = async () => {
      try {
        const sub = await ensurePushSubscription();
        if (!sub) return;
        const json = sub.toJSON();
        await fetch('/api/admin/push/subscribe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ endpoint: sub.endpoint, keys: json.keys }),
        });
      } catch { /* ignore */ }
    };
    registerAdminPush();
  }, [isAuthenticated]);

  if (pathname === '/admin/login') return <>{children}</>;

  if (loading) return (
    <div className="min-h-screen flex items-center justify-center"
      style={{ background: 'linear-gradient(135deg, #0f0c29 0%, #302b63 50%, #24243e 100%)' }}>
      <div className="text-center">
        <div className="w-12 h-12 border-2 border-t-transparent rounded-full animate-spin mx-auto mb-4"
          style={{ borderColor: '#e63946', borderTopColor: 'transparent' }} />
        <p className="text-white/60 text-sm">Loading admin panel...</p>
      </div>
    </div>
  );

  if (!isAuthenticated) return null;

  const handleLogout = async () => {
    await fetch('/api/admin/logout', { method: 'POST' });
    try { localStorage.removeItem('ccn_admin_token'); } catch { /* storage unavailable */ }
    router.push('/admin/login');
  };

  const navItems = applyNavOrder(navOrder);

  // Sort mode: each menu item gets "to top / up / down" buttons instead of being a link.
  const sortControls = (
    <div className="flex items-center gap-2 px-1 pb-2">
      {sorting ? (
        <>
          <button onClick={() => setSorting(false)}
            className="flex-1 px-3 py-2 rounded-lg text-xs font-bold text-white"
            style={{ background: 'linear-gradient(135deg, #e63946, #f77f00)' }}>
            ✓ Done
          </button>
          <button onClick={resetNavOrder}
            className="px-3 py-2 rounded-lg text-xs font-semibold text-gray-300 hover:text-white"
            style={{ border: '1px solid rgba(255,255,255,0.15)' }}>
            Reset
          </button>
        </>
      ) : (
        <button onClick={() => setSorting(true)}
          className="w-full px-3 py-2 rounded-lg text-xs font-semibold text-gray-400 hover:text-white hover:bg-white/5 text-left"
          style={{ border: '1px dashed rgba(255,255,255,0.12)' }}>
          ⇅ Sort menu
        </button>
      )}
    </div>
  );

  const sortRow = (item: NavItem, index: number) => {
    const btn = 'w-8 h-8 flex-shrink-0 rounded-lg text-sm font-bold text-white disabled:opacity-25 hover:bg-white/10';
    const btnStyle = { border: '1px solid rgba(255,255,255,0.15)' };
    const last = index === navItems.length - 1;
    return (
      <div key={item.href} className="flex items-center gap-1.5 px-3 py-2 rounded-xl"
        style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.08)' }}>
        <span className="text-lg">{item.icon}</span>
        <span className="flex-1 min-w-0 truncate text-sm font-semibold text-gray-200">{item.label}</span>
        <button onClick={() => moveNavToTop(item.href)} disabled={index === 0} className={btn} style={btnStyle} title="Move to top" aria-label={`Move ${item.label} to top`}>⤒</button>
        <button onClick={() => moveNav(item.href, -1)} disabled={index === 0} className={btn} style={btnStyle} title="Move up" aria-label={`Move ${item.label} up`}>↑</button>
        <button onClick={() => moveNav(item.href, 1)} disabled={last} className={btn} style={btnStyle} title="Move down" aria-label={`Move ${item.label} down`}>↓</button>
      </div>
    );
  };

  const sidebarBg = 'linear-gradient(180deg, #0f0c29 0%, #1a1040 40%, #0f0c29 100%)';

  return (
    <div className="min-h-screen" style={{
      background: 'linear-gradient(135deg, #0d0d1a 0%, #12102a 50%, #0d0d1a 100%)',
      backgroundImage: `
        linear-gradient(135deg, #0d0d1a 0%, #12102a 50%, #0d0d1a 100%),
        linear-gradient(rgba(99,102,241,0.06) 1px, transparent 1px),
        linear-gradient(90deg, rgba(99,102,241,0.06) 1px, transparent 1px)
      `,
      backgroundSize: '100% 100%, 40px 40px, 40px 40px',
    }}>

      {/* Mobile Header */}
      <header className="lg:hidden sticky top-0 z-50 shadow-2xl"
        style={{ background: sidebarBg, borderBottom: '1px solid rgba(99,102,241,0.2)' }}>
        <div className="flex items-center justify-between px-4 h-16">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg flex items-center justify-center"
              style={{ background: 'linear-gradient(135deg, #e63946, #f77f00)' }}>
              <span className="text-white text-sm font-bold">C</span>
            </div>
            <span className="font-display text-lg font-bold text-white">{branding.name} Admin</span>
          </div>
          <button onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            className="p-2 rounded-lg text-white hover:bg-white/10 transition-colors">
            <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              {mobileMenuOpen
                ? <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                : <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />}
            </svg>
          </button>
        </div>
        {mobileMenuOpen && (
          <div className="border-t animate-fadeIn" style={{ borderColor: 'rgba(99,102,241,0.2)' }}>
            <nav className="py-2 max-h-[calc(100vh-4rem)] overflow-y-auto">
              <div className="px-3 pt-1">{sortControls}</div>
              {sorting ? (
                <div className="px-3 pb-2 space-y-2">{navItems.map(sortRow)}</div>
              ) : navItems.map((item) => (
                <Link key={item.href} href={item.href}
                  className={`flex items-center gap-3 px-4 py-3 transition-all ${
                    pathname === item.href
                      ? 'text-white'
                      : 'text-gray-400 hover:text-white hover:bg-white/5'
                  }`}
                  style={pathname === item.href ? {
                    background: 'linear-gradient(90deg, rgba(230,57,70,0.2), transparent)',
                    borderLeft: '3px solid #e63946'
                  } : {}}>
                  <span className="text-xl">{item.icon}</span>
                  <span className="font-medium">{item.label}</span>
                </Link>
              ))}
              <button onClick={handleLogout}
                className="flex items-center gap-3 px-4 py-3 w-full text-left text-gray-400 hover:text-red-400 hover:bg-white/5 transition-all">
                <span className="text-xl">🚪</span>
                <span className="font-medium">Logout</span>
              </button>
            </nav>
          </div>
        )}
      </header>

      <div className="lg:flex">
        {/* Desktop Sidebar */}
        <aside className="hidden lg:flex flex-col w-64 fixed h-full"
          style={{ background: sidebarBg, borderRight: '1px solid rgba(99,102,241,0.15)' }}>

          {/* Logo */}
          <div className="p-6 pb-4" style={{ borderBottom: '1px solid rgba(255,255,255,0.06)' }}>
            <div className="flex items-center gap-3 mb-1">
              <div className="w-10 h-10 rounded-xl flex items-center justify-center shadow-lg"
                style={{ background: 'linear-gradient(135deg, #e63946, #f77f00)' }}>
                <span className="text-white font-bold text-lg">C</span>
              </div>
              <div>
                <h1 className="font-display text-xl font-bold text-white leading-tight">{branding.name} Admin</h1>
                <p className="text-[10px] text-purple-400 uppercase tracking-widest">Control Panel</p>
              </div>
            </div>
          </div>

          {/* Nav */}
          <nav className="flex-1 p-4 space-y-1 overflow-y-auto">
            {sortControls}
            {sorting ? navItems.map(sortRow) : navItems.map((item) => {
              const isActive = pathname === item.href;
              return (
                <Link key={item.href} href={item.href}
                  className={`flex items-center gap-3 px-4 py-3 rounded-xl transition-all duration-200 group ${
                    isActive ? 'text-white shadow-lg' : 'text-gray-400 hover:text-white hover:bg-white/5'
                  }`}
                  style={isActive ? {
                    background: 'linear-gradient(135deg, rgba(230,57,70,0.25), rgba(247,127,0,0.15))',
                    border: '1px solid rgba(230,57,70,0.3)',
                  } : {}}>
                  <span className="text-xl">{item.icon}</span>
                  <div className="flex-1 min-w-0">
                    <p className={`text-sm font-semibold ${isActive ? 'text-white' : 'text-gray-300 group-hover:text-white'}`}>
                      {item.label}
                    </p>
                    <p className="text-[10px] text-gray-500">{item.desc}</p>
                  </div>
                  {isActive && (
                    <div className="w-1.5 h-1.5 rounded-full bg-orange-400 animate-pulse" />
                  )}
                </Link>
              );
            })}
          </nav>

          {/* Bottom */}
          <div className="p-4" style={{ borderTop: '1px solid rgba(255,255,255,0.06)' }}>
            <button onClick={handleLogout}
              className="flex items-center gap-3 w-full px-4 py-3 rounded-xl text-gray-400 hover:text-red-400 hover:bg-red-500/10 transition-all duration-200 group">
              <span className="text-xl">🚪</span>
              <span className="text-sm font-medium">Logout</span>
            </button>
          </div>
        </aside>

        {/* Main Content */}
        <main className="w-full lg:ml-64 p-4 sm:p-6 lg:p-8 min-h-screen">
          {children}
        </main>
      </div>
    </div>
  );
}
