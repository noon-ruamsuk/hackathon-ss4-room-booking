// App: providers + route matching + shells. Layout and wiring only.
import { Suspense, useEffect, useMemo, type ReactNode } from 'react';
import { ToastProvider } from '../ui/index.ts';
import { isMockMode } from './api-client/index.ts';
import { STAFF_FEATURES } from './features/index.ts';
import { ParamsContext, focusPageTitle, matchPath, navigate, useDocumentTitle, useLocation, type Params } from './router.tsx';
import { NOT_FOUND_ROUTE, ROUTES, type RouteDef } from './routes.tsx';
import { CustomerShell } from './shell/CustomerShell.tsx';
import { StaffShell } from './shell/StaffShell.tsx';
import { SessionProvider } from './state/session.tsx';

function allRoutes(): RouteDef[] {
  const featureRoutes: RouteDef[] = STAFF_FEATURES.flatMap((f) =>
    (f.routes ?? []).map((r) => ({ pattern: r.pattern, title: r.title, area: 'staff' as const, component: r.component, featureId: f.id })),
  );
  return [...ROUTES, ...featureRoutes];
}

function useMatch(pathname: string): { route: RouteDef; params: Params } {
  const routes = useMemo(allRoutes, []);
  for (const r of routes) {
    const params = matchPath(r.pattern, pathname);
    if (params) return { route: r, params };
  }
  return { route: NOT_FOUND_ROUTE, params: {} };
}

/** Mounted once per navigation; after the page renders, focus its h1 (not on first load). */
function RouteFrame({ title, navigation, children }: { title: string; navigation: number; children: ReactNode }) {
  useDocumentTitle(title);
  useEffect(() => {
    if (navigation > 0) focusPageTitle();
  }, [navigation]);
  return <>{children}</>;
}

function PageFallback() {
  return <div className="ui-page" aria-busy="true" />;
}

export function App() {
  const loc = useLocation();
  useEffect(() => {
    if (loc.pathname === '/' || loc.pathname === '') navigate('/book', { replace: true });
  }, [loc.pathname]);
  const { route, params } = useMatch(loc.pathname);
  const Page = route.component;
  const page = (
    <ParamsContext.Provider value={params}>
      <Suspense fallback={<PageFallback />}>
        <RouteFrame key={`${route.pattern}#${loc.navigation}`} title={route.title} navigation={loc.navigation}>
          <Page />
        </RouteFrame>
      </Suspense>
    </ParamsContext.Provider>
  );
  return (
    <SessionProvider>
      <ToastProvider>
        {isMockMode() ? <p className="ui-dev-flag" data-testid="mock-flag">โหมดจำลอง API (dev เท่านั้น) · ข้อมูลไม่ใช่ของจริง</p> : null}
        {route.area === 'staff' ? <StaffShell route={route}>{page}</StaffShell> : <CustomerShell>{page}</CustomerShell>}
      </ToastProvider>
    </SessionProvider>
  );
}
