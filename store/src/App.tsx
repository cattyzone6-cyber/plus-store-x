import { useEffect, type ReactNode } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Layout } from './components/Layout';
import { NotFoundBox } from './components/ui';
import { useBoot } from './lib/boot';
import { Home } from './pages/Home';
import { CategoryPage } from './pages/Category';
import { GroupPage, ProductPage } from './pages/Product';
import { SearchPage } from './pages/Search';
import { AuthCallbackPage, LoginPage, RegionPage } from './pages/Login';
import { PolicyPage } from './pages/Policy';
import { AccountPage } from './pages/Account';
import { OrderPage } from './pages/Order';
import { TopUpPage } from './pages/TopUp';
import { DepositPage } from './pages/Deposit';

function ScrollTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}

/** Pages of a signed-in customer: others go to sign-in and come back. */
function Private({ children }: { children: ReactNode }) {
  const { boot } = useBoot();
  const loc = useLocation();
  if (!boot.user) return <Navigate to={`/login?next=${encodeURIComponent(loc.pathname + loc.search)}`} replace />;
  return <>{children}</>;
}

export function App() {
  return (
    <Layout>
      <ScrollTop />
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/c/:id" element={<CategoryPage />} />
        <Route path="/g/:id" element={<GroupPage />} />
        <Route path="/p/:id" element={<ProductPage />} />
        <Route path="/search" element={<SearchPage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/welcome" element={<RegionPage />} />
        <Route path="/auth/callback" element={<AuthCallbackPage />} />
        <Route path="/terms" element={<PolicyPage key="terms" slug="terms" />} />
        <Route path="/privacy" element={<PolicyPage key="privacy" slug="privacy" />} />
        <Route path="/refund" element={<PolicyPage key="refund" slug="refund" />} />
        <Route path="/account" element={<Private><AccountPage /></Private>} />
        <Route path="/orders/:code" element={<Private><OrderPage /></Private>} />
        <Route path="/topup" element={<Private><TopUpPage /></Private>} />
        <Route path="/topup/:id" element={<Private><DepositPage /></Private>} />
        <Route path="*" element={<NotFoundBox />} />
      </Routes>
    </Layout>
  );
}
