import { lazy, Suspense, Component, type ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { ShieldAlert, ServerCrash } from 'lucide-react';
import { AuthProvider, useAuth } from './lib/auth';
import { RealtimeProvider } from './lib/realtime';
import type { Permission } from './lib/types';
import Layout, { FullPageMessage } from './components/Layout';
import { Button, Card, EmptyState, Loading } from './components/ui';

const LoginPage = lazy(() => import('./pages/LoginPage'));
const DashboardPage = lazy(() => import('./pages/DashboardPage'));
const PublicHomePage = lazy(() => import('./pages/PublicHomePage'));
const MapPage = lazy(() => import('./pages/MapPage'));
const WeatherPage = lazy(() => import('./pages/WeatherPage'));
const AssessmentsPage = lazy(() => import('./pages/AssessmentsPage'));
const VictimsPage = lazy(() => import('./pages/VictimsPage'));
const InventoryPage = lazy(() => import('./pages/InventoryPage'));
const TrackingPage = lazy(() => import('./pages/TrackingPage'));
const BlockchainPage = lazy(() => import('./pages/BlockchainPage'));
const NotificationsPage = lazy(() => import('./pages/NotificationsPage'));
const ReportsPage = lazy(() => import('./pages/ReportsPage'));
const UsersPage = lazy(() => import('./pages/UsersPage'));
const SettingsPage = lazy(() => import('./pages/SettingsPage'));
const PublicTrackPage = lazy(() => import('./pages/PublicTrackPage'));
const RecipientConfirmPage = lazy(() => import('./pages/RecipientConfirmPage'));
const TwinPage = lazy(() => import('./pages/TwinPage'));

class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error) {
    console.error('UI error:', error);
  }
  render() {
    if (this.state.error) {
      return (
        <Card className="mx-auto mt-10 max-w-lg">
          <EmptyState
            icon={<ServerCrash size={22} />}
            title="This page hit an unexpected error"
            message={this.state.error.message}
            action={<Button onClick={() => { this.setState({ error: null }); window.location.reload(); }}>Reload page</Button>}
          />
        </Card>
      );
    }
    return this.props.children;
  }
}

function Protected({ children }: { children: ReactNode }) {
  const { user, loading, configError, retryConfig } = useAuth();
  const location = useLocation();
  if (loading) return <FullPageMessage title="Starting ReliefChain…"><Loading label="Connecting to the server" className="py-4" /></FullPageMessage>;
  if (configError && !user) {
    return (
      <FullPageMessage title="Cannot reach the backend" icon={<ServerCrash />}>
        <p>{configError}</p>
        <p className="mt-2 text-xs text-slate-500">Start it with <code className="rounded bg-slate-100 px-1">npm run dev</code> from the project folder.</p>
        <Button className="mt-4" onClick={retryConfig}>Try again</Button>
      </FullPageMessage>
    );
  }
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  return <RealtimeProvider>{children}</RealtimeProvider>;
}

function RequirePermission({ permission, children }: { permission?: Permission; children: ReactNode }) {
  const { can } = useAuth();
  if (permission && !can(permission)) {
    return (
      <Card className="mx-auto mt-10 max-w-lg">
        <EmptyState icon={<ShieldAlert size={22} />} title="Access restricted" message="Your role does not have permission to open this page. Contact an administrator if you need access." />
      </Card>
    );
  }
  return <>{children}</>;
}

function Home() {
  const { user } = useAuth();
  return user?.role === 'public' ? <PublicHomePage /> : <DashboardPage />;
}

const page = (el: ReactNode, permission?: Permission) => (
  <ErrorBoundary>
    <RequirePermission permission={permission}>
      <Suspense fallback={<Loading />}>{el}</Suspense>
    </RequirePermission>
  </ErrorBoundary>
);

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Suspense fallback={<FullPageMessage title="Loading…"><Loading className="py-4" /></FullPageMessage>}>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/track" element={<PublicTrackPage />} />
            <Route path="/confirm-delivery" element={<RecipientConfirmPage />} />
            <Route element={<Protected><Layout /></Protected>}>
              <Route index element={page(<Home />)} />
              <Route path="map" element={page(<MapPage />)} />
              <Route path="weather" element={page(<WeatherPage />)} />
              <Route path="ai" element={page(<AssessmentsPage />, 'viewAssessments')} />
              <Route path="victims" element={page(<VictimsPage />, 'viewVictims')} />
              <Route path="inventory" element={page(<InventoryPage />, 'viewInventory')} />
              <Route path="tracking" element={page(<TrackingPage />, 'viewTracking')} />
              <Route path="twin" element={page(<TwinPage />, 'viewTwin')} />
              <Route path="blockchain" element={page(<BlockchainPage />)} />
              <Route path="notifications" element={page(<NotificationsPage />)} />
              <Route path="reports" element={page(<ReportsPage />, 'viewReports')} />
              <Route path="users" element={page(<UsersPage />, 'manageUsers')} />
              <Route path="settings" element={page(<SettingsPage />)} />
              <Route path="*" element={<Card className="mx-auto mt-10 max-w-lg"><EmptyState title="Page not found" message="The page you are looking for does not exist." /></Card>} />
            </Route>
          </Routes>
        </Suspense>
      </AuthProvider>
    </BrowserRouter>
  );
}
