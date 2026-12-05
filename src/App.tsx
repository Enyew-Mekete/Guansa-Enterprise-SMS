import React from 'react';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {BrowserRouter, Navigate, Route, Routes} from 'react-router-dom';
import {ShieldAlert} from 'lucide-react';
import {ThemeProvider} from './context/ThemeContext.tsx';
import {ToastProvider} from './context/ToastContext.tsx';
import {AuthProvider, useAuth} from './context/AuthContext.tsx';
import {AppLayout} from './components/layout/AppLayout.tsx';
import {LoginPage} from './pages/LoginPage.tsx';
import {DashboardPage} from './pages/DashboardPage.tsx';
import {ProductsPage} from './pages/ProductsPage.tsx';
import {CategoriesPage} from './pages/CategoriesPage.tsx';
import {InventoryPage} from './pages/InventoryPage.tsx';
import {StockRequestsPage} from './pages/StockRequestsPage.tsx';
import {RecipesPage} from './pages/RecipesPage.tsx';
import {PurchasesPage} from './pages/PurchasesPage.tsx';
import {SalesPage} from './pages/SalesPage.tsx';
import {ReportsPage} from './pages/ReportsPage.tsx';
import {AlertsPage} from './pages/AlertsPage.tsx';
import {RolesPage} from './pages/RolesPage.tsx';
import {UsersPage} from './pages/UsersPage.tsx';
import {AuditLogsPage} from './pages/AuditLogsPage.tsx';
import {SettingsPage} from './pages/SettingsPage.tsx';
import type {ModuleKey} from './types/index.ts';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

const DEFAULT_ROUTE_ORDER: Array<{module: ModuleKey; path: string}> = [
  {module: 'sales', path: '/sales'},
  {module: 'products', path: '/products'},
  {module: 'inventory', path: '/inventory'},
  {module: 'purchases', path: '/purchases'},
  {module: 'requisitions', path: '/raw-materials'},
  {module: 'recipes', path: '/recipes'},
  {module: 'categories', path: '/categories'},
  {module: 'reports', path: '/reports'},
  {module: 'alerts', path: '/alerts'},
  {module: 'roles', path: '/roles'},
  {module: 'users', path: '/users'},
  {module: 'auditLogs', path: '/audit-logs'},
  {module: 'settings', path: '/settings'},
];

const ModuleGuard: React.FC<{
  module: ModuleKey;
  children: React.ReactNode;
}> = ({module, children}) => {
  const {can} = useAuth();

  if (!can(module, 'view')) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-[var(--brand-primary)] rounded-xl p-10 text-center max-w-lg mx-auto mt-10">
        <div className="w-12 h-12 rounded-xl bg-red-50 dark:bg-red-950/50 text-red-600 dark:text-red-400 flex items-center justify-center mx-auto mb-3">
          <ShieldAlert className="w-6 h-6" />
        </div>
        <h2
          className="text-lg font-bold"
          style={{color: 'var(--brand-primary)'}}
        >
          Access Restricted
        </h2>
        <p className="text-sm text-black dark:text-white mt-1">
          Your assigned role does not include permission to view this module. Contact your Super Admin if you require access.
        </p>
      </div>
    );
  }

  return <>{children}</>;
};

const DefaultHomeRoute: React.FC = () => {
  const {can} = useAuth();
  if (can('dashboard', 'view')) {
    return <DashboardPage />;
  }
  const fallback = DEFAULT_ROUTE_ORDER.find((r) => can(r.module, 'view'));
  if (fallback) {
    return <Navigate to={fallback.path} replace />;
  }
  return (
    <ModuleGuard module="dashboard">
      <DashboardPage />
    </ModuleGuard>
  );
};

const AppRoutes: React.FC = () => {
  const {token, user, isLoading} = useAuth();

  if (!token || !user) {
    return (
      <Routes>
        <Route path="*" element={<LoginPage />} />
      </Routes>
    );
  }

  if (isLoading) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-white dark:bg-slate-950 text-black dark:text-white gap-3">
        <img
          src="/logo.png"
          alt="Guansa Ma'ed"
          className="w-12 h-12 rounded-xl object-contain animate-pulse"
        />
        <p className="text-sm font-medium">Loading Guansa Ma'ed workspace...</p>
      </div>
    );
  }

  return (
    <Routes>
      <Route element={<AppLayout />}>
        <Route
          path="/"
          element={<DefaultHomeRoute />}
        />
        <Route
          path="/products"
          element={
            <ModuleGuard module="products">
              <ProductsPage />
            </ModuleGuard>
          }
        />
        <Route
          path="/categories"
          element={
            <ModuleGuard module="categories">
              <CategoriesPage />
            </ModuleGuard>
          }
        />
        <Route
          path="/inventory"
          element={
            <ModuleGuard module="inventory">
              <InventoryPage />
            </ModuleGuard>
          }
        />
        <Route
          path="/raw-materials"
          element={
            <ModuleGuard module="requisitions">
              <StockRequestsPage />
            </ModuleGuard>
          }
        />
        <Route
          path="/stock-requests"
          element={
            <ModuleGuard module="requisitions">
              <StockRequestsPage />
            </ModuleGuard>
          }
        />
        <Route
          path="/recipes"
          element={
            <ModuleGuard module="recipes">
              <RecipesPage />
            </ModuleGuard>
          }
        />
        <Route
          path="/purchases"
          element={
            <ModuleGuard module="purchases">
              <PurchasesPage />
            </ModuleGuard>
          }
        />
        <Route
          path="/sales"
          element={
            <ModuleGuard module="sales">
              <SalesPage />
            </ModuleGuard>
          }
        />
        <Route
          path="/reports"
          element={
            <ModuleGuard module="reports">
              <ReportsPage />
            </ModuleGuard>
          }
        />
        <Route
          path="/alerts"
          element={
            <ModuleGuard module="alerts">
              <AlertsPage />
            </ModuleGuard>
          }
        />
        <Route
          path="/roles"
          element={
            <ModuleGuard module="roles">
              <RolesPage />
            </ModuleGuard>
          }
        />
        <Route
          path="/users"
          element={
            <ModuleGuard module="users">
              <UsersPage />
            </ModuleGuard>
          }
        />
        <Route
          path="/audit-logs"
          element={
            <ModuleGuard module="auditLogs">
              <AuditLogsPage />
            </ModuleGuard>
          }
        />
        <Route
          path="/settings"
          element={
            <ModuleGuard module="settings">
              <SettingsPage />
            </ModuleGuard>
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
};

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <ToastProvider>
          <AuthProvider>
            <BrowserRouter>
              <AppRoutes />
            </BrowserRouter>
          </AuthProvider>
        </ToastProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}
