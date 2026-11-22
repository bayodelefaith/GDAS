import { createBrowserRouter, createMemoryRouter, type RouteObject } from 'react-router';
import {
  AdjustmentDetailPage,
  AdjustmentsPage,
  NewAdjustmentPage,
} from '@/features/inventory/AdjustmentPages';
import { ApprovalsPage } from '@/features/approvals/ApprovalsPage';
import { AuthLayout } from '@/features/auth/AuthLayout';
import { ForgotPasswordPage, ResetPasswordPage } from '@/features/auth/ForgotPasswordPage';
import { LoginPage } from '@/features/auth/LoginPage';
import { ProfilePage } from '@/features/auth/ProfilePage';
import {
  NewProductPage,
  ProducePricesPage,
  ProductPage,
  ProductsPage,
} from '@/features/catalogue/CataloguePages';
import { ComingSoonPage, MorePage, NotFoundPage, RouteErrorPage } from '@/features/common/pages';
import { DashboardPage } from '@/features/dashboard/DashboardPage';
import { CountDetailPage, CountsPage, NewCountPage } from '@/features/inventory/CountPages';
import { InventoryLayout } from '@/features/inventory/shared';
import {
  BatchesPage,
  ProductStockCardPage,
  StockPage,
  ValuationPage,
} from '@/features/inventory/StockPages';
import {
  NewTransferPage,
  TransferDetailPage,
  TransfersPage,
} from '@/features/inventory/TransferPages';
import { ImportsPage } from '@/features/settings/ImportsPage';
import {
  AuditLogPage,
  DelegationsPage,
  JobsPage,
  LocationsPage,
  SequencesPage,
  SettingsHubPage,
  SystemSettingsPage,
  UsersPage,
} from '@/features/settings/SettingsPages';
import { AppLayout } from './AppLayout';
import { RequireAbility, RequireAuth } from './guards';

// Destinations that later phases build (docs/10-delivery-plan.md).
const PLACEHOLDERS: { path: string; title: string; phase: string }[] = [
  { path: 'sales', title: 'Sales', phase: 'Phase 2' },
  { path: 'advisory', title: 'Advisory', phase: 'Phase 4' },
  { path: 'purchasing', title: 'Purchasing', phase: 'Phase 3' },
  { path: 'supply', title: 'Supply', phase: 'Phase 5' },
  { path: 'farms', title: 'Farms', phase: 'Phase 5' },
  { path: 'finance', title: 'Finance', phase: 'Phase 6' },
  { path: 'payroll', title: 'Payroll', phase: 'Phase 6' },
  { path: 'customers', title: 'Customers', phase: 'Phase 2' },
  { path: 'reports', title: 'Reports', phase: 'Phase 6' },
];

export const routes: RouteObject[] = [
  {
    element: <AuthLayout />,
    errorElement: <RouteErrorPage />,
    children: [
      { path: 'login', element: <LoginPage /> },
      { path: 'forgot-password', element: <ForgotPasswordPage /> },
      { path: 'reset-password', element: <ResetPasswordPage /> },
    ],
  },
  {
    element: <RequireAuth />,
    errorElement: <RouteErrorPage />,
    children: [
      {
        element: <AppLayout />,
        children: [
          { index: true, element: <DashboardPage /> },
          { path: 'more', element: <MorePage /> },
          { path: 'profile', element: <ProfilePage /> },
          {
            element: <RequireAbility action="approve" subject="Approval" />,
            children: [{ path: 'approvals', element: <ApprovalsPage /> }],
          },
          {
            path: 'inventory',
            element: <InventoryLayout />,
            children: [
              { index: true, element: <StockPage /> },
              { path: 'products/:productId', element: <ProductStockCardPage /> },
              { path: 'transfers', element: <TransfersPage /> },
              { path: 'transfers/new', element: <NewTransferPage /> },
              { path: 'transfers/:id', element: <TransferDetailPage /> },
              { path: 'counts', element: <CountsPage /> },
              { path: 'counts/new', element: <NewCountPage /> },
              { path: 'counts/:id', element: <CountDetailPage /> },
              { path: 'adjustments', element: <AdjustmentsPage /> },
              { path: 'adjustments/new', element: <NewAdjustmentPage /> },
              { path: 'adjustments/:id', element: <AdjustmentDetailPage /> },
              { path: 'batches', element: <BatchesPage /> },
              { path: 'valuation', element: <ValuationPage /> },
            ],
          },
          {
            element: <RequireAbility action="update" subject="Product" />,
            children: [
              { path: 'catalogue', element: <ProductsPage /> },
              { path: 'catalogue/new', element: <NewProductPage /> },
              { path: 'catalogue/produce-prices', element: <ProducePricesPage /> },
              { path: 'catalogue/:id', element: <ProductPage /> },
            ],
          },
          {
            element: <RequireAbility action="read" subject="AuditLog" />,
            children: [
              { path: 'settings', element: <SettingsHubPage /> },
              { path: 'settings/users', element: <UsersPage /> },
              { path: 'settings/delegations', element: <DelegationsPage /> },
              { path: 'settings/system', element: <SystemSettingsPage /> },
              { path: 'settings/locations', element: <LocationsPage /> },
              { path: 'settings/sequences', element: <SequencesPage /> },
              { path: 'settings/audit', element: <AuditLogPage /> },
              { path: 'settings/imports', element: <ImportsPage /> },
              { path: 'settings/jobs', element: <JobsPage /> },
            ],
          },
          ...PLACEHOLDERS.map(({ path, title, phase }) => ({
            path,
            element: <ComingSoonPage title={title} phase={phase} />,
          })),
          { path: '*', element: <NotFoundPage /> },
        ],
      },
    ],
  },
];

export const createAppRouter = () => createBrowserRouter(routes);
export const createTestRouter = (initialEntries: string[]) =>
  createMemoryRouter(routes, { initialEntries });
