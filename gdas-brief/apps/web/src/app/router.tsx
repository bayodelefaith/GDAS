import { createBrowserRouter, createMemoryRouter, Navigate, type RouteObject } from 'react-router';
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
import { AdvisoryLayout } from '@/features/advisory/shared';
import { AdvisoryHomePage, ReviewQueuePage } from '@/features/advisory/OverviewPages';
import {
  ConsultationPage,
  ConsultationsPage,
  NewConsultationPage,
} from '@/features/advisory/ConsultationPages';
import { FollowUpsPage } from '@/features/advisory/FollowUpPages';
import {
  CropsAnimalsPage,
  IngredientsPage,
  SymptomsPage,
} from '@/features/advisory/KbReferencePages';
import { PrescriptionPage, PrescriptionsPage } from '@/features/advisory/PrescriptionPages';
import { NewProblemPage, ProblemPage, ProblemsPage } from '@/features/advisory/ProblemPages';
import { NewProtocolPage, ProtocolPage, ProtocolsPage } from '@/features/advisory/ProtocolPages';
import { MorePage, NotFoundPage, RouteErrorPage } from '@/features/common/pages';
import { SearchPage } from '@/features/common/SearchPage';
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
import { CustomerPage, CustomersPage, NewCustomerPage } from '@/features/customers/CustomerPages';
import { ReceivablesPage, StatementPage } from '@/features/customers/ReceivablesPages';
import { RemindersPage } from '@/features/customers/RemindersPage';
import { ReportsPage } from '@/features/reports/ReportsPage';
import {
  NotificationPreferencesPage,
  NotificationsPage,
} from '@/features/notifications/NotificationPages';
import { ShiftsPage } from '@/features/sales/ShiftsPage';
import { PosPage } from '@/features/sales/PosPage';
import { SaleDetailPage, SalesHistoryPage } from '@/features/sales/SalesPages';
import {
  CategoriesPage,
  FavouritesSettingsPage,
  LoginHistoryPage,
  TemplatesPage,
} from '@/features/settings/AdminExtras';
import { ImportsPage } from '@/features/settings/ImportsPage';
import {
  AuditLogPage,
  DelegationsPage,
  LocationsPage,
  SequencesPage,
  SettingsHubPage,
  SystemSettingsPage,
  UsersPage,
} from '@/features/settings/SettingsPages';
import { JobsPage } from '@/features/settings/JobsPage';
import { BackupsPage } from '@/features/settings/BackupsPage';
import { SmsSettingsPage } from '@/features/settings/SmsSettingsPage';
import { SettingsLayout } from '@/features/settings/SettingsLayout';
import { MessageDetailPage, MessageLogPage } from '@/features/settings/MessageLogPages';
import {
  InvoiceDetailPage,
  InvoicesPage,
  NewInvoicePage,
} from '@/features/purchasing/InvoicePages';
import {
  AmendOrderPage,
  EditOrderPage,
  NewOrderPage,
  OrderDetailPage,
  OrdersPage,
} from '@/features/purchasing/OrderPages';
import { PurchasingOverviewPage } from '@/features/purchasing/OverviewPage';
import {
  AgingPage,
  NewPaymentPage,
  PaymentDetailPage,
  PaymentsPage,
} from '@/features/purchasing/PaymentPages';
import {
  GrnDetailPage,
  ReceiveGoodsPage,
  ReceivingPage,
} from '@/features/purchasing/ReceivingPages';
import { ReorderPage } from '@/features/purchasing/ReorderPage';
import { NewReturnPage, ReturnDetailPage, ReturnsPage } from '@/features/purchasing/ReturnPages';
import { SendOrderPage } from '@/features/purchasing/SendOrderPage';
import { PurchasingLayout } from '@/features/purchasing/shared';
import { VendorStatementPage } from '@/features/purchasing/StatementPage';
import { NewVendorPage, VendorPage, VendorsPage } from '@/features/purchasing/VendorPages';
import { ExpenseDetailPage, ExpensesPage, NewExpensePage } from '@/features/finance/ExpensePages';
import { CashPage, MonthClosePage, PnlPage, RevenuePage } from '@/features/finance/FinancePages';
import { FinanceOverviewPage } from '@/features/finance/OverviewPage';
import { PiggeryPage } from '@/features/finance/PiggeryPage';
import { SummariesPage } from '@/features/finance/SummariesPage';
import { RecurringPage } from '@/features/finance/RecurringPage';
import { FinanceLayout } from '@/features/finance/shared';
import { EmployeeDetailPage, EmployeesPage } from '@/features/payroll/EmployeePages';
import {
  AdvancesPage,
  AttendancePage,
  RemittancesPage,
  TaxRulesPage,
} from '@/features/payroll/OtherPages';
import { RunDetailPage, RunsPage } from '@/features/payroll/RunPages';
import { PayrollLayout } from '@/features/payroll/shared';
import { KpiSettingsPage } from '@/features/kpi/KpiSettingsPage';
import { ScorecardDetailPage } from '@/features/kpi/ScorecardDetailPage';
import { ScorecardsPage } from '@/features/kpi/ScorecardsPage';
import { CycleDetailPage, CyclesPage, NewCyclePage } from '@/features/farms/CyclePages';
import { EquipmentDetailPage, EquipmentPage } from '@/features/farms/EquipmentPages';
import { FarmAttendancePage } from '@/features/farms/AttendancePage';
import { HarvestDetailPage, HarvestsPage } from '@/features/farms/HarvestPages';
import { FarmsOverviewPage } from '@/features/farms/OverviewPage';
import { NurseryPage, PlotsPage, SeedLotsPage, SoilPage } from '@/features/farms/RecordPages';
import { WaterPage } from '@/features/farms/WaterPage';
import { FarmSalesPage } from '@/features/farms/SalesPages';
import { FarmsLayout } from '@/features/farms/shared';
import { CalendarPage, TasksPage } from '@/features/farms/TaskPages';
import {
  NewPiggeryIssuePage,
  PiggeryIssueDetailPage,
  PiggeryIssuesPage,
} from '@/features/inventory/PiggeryPages';
import {
  NewRequisitionPage,
  RequisitionDetailPage,
  RequisitionsPage,
} from '@/features/inventory/RequisitionPages';
import {
  NewOrderPage as NewSupplyOrderPage,
  OrderDetailPage as SupplyOrderDetailPage,
  OrdersPage as SupplyOrdersPage,
} from '@/features/supply/OrderPages';
import { SupplyLayout } from '@/features/supply/shared';
import { PayingSourcesPage, SourcesPage } from '@/features/supply/SourcePages';
import { NewTripPage, TripDetailPage, TripsPage } from '@/features/supply/TripPages';
import { CounterPage } from '@/features/counter/CounterPage';
import { AppLayout } from './AppLayout';
import { CounterLayout } from './CounterLayout';
import { RequireAbility, RequireAuth, RequireRole } from './guards';
import { MoneyFlowPage } from '@/features/finance/MoneyFlowPage';
import { FieldEntriesPage } from '@/features/notifications/FieldEntriesPage';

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
          {
            // The counter home and the till sit inside the app shell too, so the side navigation is on every screen;
            // a slim strip above them shows the store and the till.
            element: <RequireAbility action="create" subject="Sale" />,
            children: [
              {
                element: <CounterLayout />,
                children: [
                  { path: 'counter', element: <CounterPage /> },
                  { path: 'sales', element: <PosPage /> },
                ],
              },
            ],
          },
          { index: true, element: <DashboardPage /> },
          { path: 'more', element: <MorePage /> },
          { path: 'search', element: <SearchPage /> },
          { path: 'profile', element: <ProfilePage /> },
          { path: 'profile/history', element: <LoginHistoryPage own /> },
          { path: 'notifications', element: <NotificationsPage /> },
          { path: 'notifications/preferences', element: <NotificationPreferencesPage /> },
          { path: 'field-entries', element: <FieldEntriesPage /> },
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
              {
                element: <RequireAbility action="read" subject="Transfer" />,
                children: [
                  { path: 'transfers', element: <TransfersPage /> },
                  { path: 'transfers/new', element: <NewTransferPage /> },
                  { path: 'transfers/:id', element: <TransferDetailPage /> },
                ],
              },
              {
                element: <RequireAbility action="read" subject="StockCount" />,
                children: [
                  { path: 'counts', element: <CountsPage /> },
                  { path: 'counts/new', element: <NewCountPage /> },
                  { path: 'counts/:id', element: <CountDetailPage /> },
                ],
              },
              {
                element: <RequireAbility action="read" subject="StockAdjustment" />,
                children: [
                  { path: 'adjustments', element: <AdjustmentsPage /> },
                  { path: 'adjustments/new', element: <NewAdjustmentPage /> },
                  { path: 'adjustments/:id', element: <AdjustmentDetailPage /> },
                ],
              },
              {
                element: <RequireAbility action="read" subject="Batch" />,
                children: [{ path: 'batches', element: <BatchesPage /> }],
              },
              { path: 'valuation', element: <ValuationPage /> },
              {
                element: <RequireAbility action="read" subject="Requisition" />,
                children: [
                  { path: 'requisitions', element: <RequisitionsPage /> },
                  { path: 'requisitions/new', element: <NewRequisitionPage /> },
                  { path: 'requisitions/:id', element: <RequisitionDetailPage /> },
                ],
              },
              {
                element: <RequireAbility action="read" subject="PiggeryIssue" />,
                children: [
                  { path: 'piggery', element: <PiggeryIssuesPage /> },
                  { path: 'piggery/new', element: <NewPiggeryIssuePage /> },
                  { path: 'piggery/:id', element: <PiggeryIssueDetailPage /> },
                ],
              },
            ],
          },
          {
            path: 'farms',
            element: <RequireAbility action="read" subject="Farm" />,
            children: [
              {
                element: <FarmsLayout />,
                children: [
                  { index: true, element: <FarmsOverviewPage /> },
                  { path: 'cycles', element: <CyclesPage /> },
                  { path: 'cycles/new', element: <NewCyclePage /> },
                  { path: 'cycles/:id', element: <CycleDetailPage /> },
                  { path: 'tasks', element: <TasksPage /> },
                  { path: 'calendar', element: <CalendarPage /> },
                  { path: 'harvests', element: <HarvestsPage /> },
                  { path: 'harvests/:id', element: <HarvestDetailPage /> },
                  { path: 'sales', element: <FarmSalesPage /> },
                  { path: 'plots', element: <PlotsPage /> },
                  { path: 'nursery', element: <NurseryPage /> },
                  { path: 'soil', element: <SoilPage /> },
                  { path: 'water', element: <WaterPage /> },
                  { path: 'seed-lots', element: <SeedLotsPage /> },
                  { path: 'equipment', element: <EquipmentPage /> },
                  { path: 'equipment/:id', element: <EquipmentDetailPage /> },
                  { path: 'attendance', element: <FarmAttendancePage /> },
                ],
              },
            ],
          },
          {
            path: 'supply',
            element: <RequireAbility action="read" subject="SupplyOrder" />,
            children: [
              {
                element: <SupplyLayout />,
                children: [
                  { index: true, element: <SupplyOrdersPage /> },
                  { path: 'orders/new', element: <NewSupplyOrderPage /> },
                  { path: 'orders/:id', element: <SupplyOrderDetailPage /> },
                  { path: 'trips', element: <TripsPage /> },
                  { path: 'trips/new', element: <NewTripPage /> },
                  { path: 'trips/:id', element: <TripDetailPage /> },
                  { path: 'sources', element: <SourcesPage /> },
                  { path: 'payments', element: <PayingSourcesPage /> },
                ],
              },
            ],
          },
          {
            path: 'finance/expenses',
            element: <RequireAbility action="read" subject="Expense" />,
            children: [
              { index: true, element: <ExpensesPage /> },
              { path: 'new', element: <NewExpensePage /> },
              { path: ':id', element: <ExpenseDetailPage /> },
            ],
          },
          {
            element: <RequireAbility action="update" subject="Product" />,
            children: [
              { path: 'catalogue', element: <ProductsPage /> },
              { path: 'catalogue/new', element: <NewProductPage /> },
              {
                element: <RequireRole roles={['ADMIN', 'OPS_MANAGER']} />,
                children: [{ path: 'catalogue/produce-prices', element: <ProducePricesPage /> }],
              },
              { path: 'catalogue/:id', element: <ProductPage /> },
            ],
          },
          {
            path: 'advisory',
            element: <AdvisoryLayout />,
            children: [
              { index: true, element: <AdvisoryHomePage /> },
              {
                element: <RequireAbility action="read" subject="Consultation" />,
                children: [
                  { path: 'consultations', element: <ConsultationsPage /> },
                  { path: 'consultations/new', element: <NewConsultationPage /> },
                  { path: 'consultations/:id', element: <ConsultationPage /> },
                  { path: 'prescriptions', element: <PrescriptionsPage /> },
                  { path: 'prescriptions/:id', element: <PrescriptionPage /> },
                  { path: 'follow-ups', element: <FollowUpsPage /> },
                ],
              },
              {
                element: <RequireAbility action="read" subject="KnowledgeBase" />,
                children: [
                  { path: 'protocols', element: <ProtocolsPage /> },
                  { path: 'protocols/:id', element: <ProtocolPage /> },
                  { path: 'problems', element: <ProblemsPage /> },
                  { path: 'problems/:id', element: <ProblemPage /> },
                  { path: 'symptoms', element: <SymptomsPage /> },
                  { path: 'crops-animals', element: <CropsAnimalsPage /> },
                  { path: 'ingredients', element: <IngredientsPage /> },
                ],
              },
              {
                element: <RequireAbility action="create" subject="KnowledgeBase" />,
                children: [
                  { path: 'protocols/new', element: <NewProtocolPage /> },
                  { path: 'problems/new', element: <NewProblemPage /> },
                  { path: 'review', element: <ReviewQueuePage /> },
                ],
              },
              {
                element: <RequireAbility action="create" subject="Import" />,
                children: [{ path: 'import', element: <ImportsPage scope="knowledge-base" /> }],
              },
            ],
          },
          {
            path: 'purchasing',
            element: <PurchasingLayout />,
            children: [
              {
                element: <RequireAbility action="read" subject="PurchaseOrder" />,
                children: [{ index: true, element: <PurchasingOverviewPage /> }],
              },
              {
                element: <RequireAbility action="read" subject="PurchaseOrder" />,
                children: [
                  { path: 'orders', element: <OrdersPage /> },
                  { path: 'orders/:id', element: <OrderDetailPage /> },
                  { path: 'orders/:id/edit', element: <EditOrderPage /> },
                ],
              },
              {
                element: <RequireAbility action="create" subject="PurchaseOrder" />,
                children: [{ path: 'reorder', element: <ReorderPage /> }],
              },
              {
                element: <RequireAbility action="read" subject="GoodsReceipt" />,
                children: [
                  { path: 'receiving', element: <ReceivingPage /> },
                  { path: 'receiving/:id', element: <GrnDetailPage /> },
                ],
              },
              {
                element: <RequireAbility action="create" subject="GoodsReceipt" />,
                children: [{ path: 'receiving/new', element: <ReceiveGoodsPage /> }],
              },
              {
                element: <RequireAbility action="read" subject="Vendor" />,
                children: [
                  { path: 'orders/new', element: <NewOrderPage /> },
                  { path: 'orders/:id/send', element: <SendOrderPage /> },
                  { path: 'orders/:id/amend', element: <AmendOrderPage /> },
                  { path: 'vendors', element: <VendorsPage /> },
                  { path: 'vendors/new', element: <NewVendorPage /> },
                  { path: 'vendors/:id', element: <VendorPage /> },
                  {
                    // Vendor bills, payments, returns and balances: Admin and Operations Manager only (D41, D42).
                    element: <RequireRole roles={['ADMIN', 'OPS_MANAGER']} />,
                    children: [
                      { path: 'vendors/:id/statement', element: <VendorStatementPage /> },
                      { path: 'returns', element: <ReturnsPage /> },
                      { path: 'returns/new', element: <NewReturnPage /> },
                      { path: 'returns/:id', element: <ReturnDetailPage /> },
                      { path: 'invoices', element: <InvoicesPage /> },
                      { path: 'invoices/new', element: <NewInvoicePage /> },
                      { path: 'invoices/:id', element: <InvoiceDetailPage /> },
                      { path: 'payments', element: <PaymentsPage /> },
                      { path: 'payments/new', element: <NewPaymentPage /> },
                      { path: 'payments/:id', element: <PaymentDetailPage /> },
                      { path: 'payables', element: <AgingPage /> },
                    ],
                  },
                ],
              },
            ],
          },
          {
            element: <RequireAbility action="read" subject="Sale" />,
            children: [
              { path: 'sales/history', element: <SalesHistoryPage /> },
              { path: 'sales/shifts', element: <ShiftsPage /> },
              { path: 'sales/:id', element: <SaleDetailPage /> },
            ],
          },
          {
            element: <RequireAbility action="read" subject="Customer" />,
            children: [
              { path: 'customers', element: <CustomersPage /> },
              { path: 'customers/new', element: <NewCustomerPage /> },
              { path: 'customers/receivables', element: <ReceivablesPage /> },
              { path: 'customers/reminders', element: <RemindersPage /> },
              { path: 'customers/:id', element: <CustomerPage /> },
              { path: 'customers/:id/statement', element: <StatementPage /> },
            ],
          },
          {
            element: <RequireAbility action="read" subject="Report" />,
            children: [{ path: 'reports', element: <ReportsPage /> }],
          },
          {
            element: <RequireAbility action="read" subject="AuditLog" />,
            children: [
              {
                element: <SettingsLayout />,
                children: [
                  // Settings opens on your own account, as in templates/settings.html; the list of areas is the overview.
                  { path: 'settings', element: <Navigate to="/settings/account" replace /> },
                  { path: 'settings/overview', element: <SettingsHubPage /> },
                  { path: 'settings/account', element: <ProfilePage /> },
                  { path: 'settings/users', element: <UsersPage /> },
                  { path: 'settings/users/:id/history', element: <LoginHistoryPage /> },
                  { path: 'settings/categories', element: <CategoriesPage /> },
                  { path: 'settings/templates', element: <TemplatesPage /> },
                  { path: 'settings/favourites', element: <FavouritesSettingsPage /> },
                  { path: 'settings/delegations', element: <DelegationsPage /> },
                  { path: 'settings/system', element: <SystemSettingsPage /> },
                  { path: 'settings/locations', element: <LocationsPage /> },
                  { path: 'settings/sequences', element: <SequencesPage /> },
                  { path: 'settings/audit', element: <AuditLogPage /> },
                  { path: 'settings/imports', element: <ImportsPage /> },
                  { path: 'settings/sms', element: <SmsSettingsPage /> },
                  { path: 'settings/messages', element: <MessageLogPage /> },
                  { path: 'settings/messages/:id', element: <MessageDetailPage /> },
                  { path: 'settings/jobs', element: <JobsPage /> },
                  { path: 'settings/backups', element: <BackupsPage /> },
                ],
              },
            ],
          },
          {
            path: 'finance',
            element: <RequireAbility action="read" subject="Finance" />,
            children: [
              {
                element: <FinanceLayout />,
                children: [
                  { index: true, element: <FinanceOverviewPage /> },
                  { path: 'revenue', element: <RevenuePage /> },
                  { path: 'pnl', element: <PnlPage /> },
                  { path: 'cash', element: <CashPage /> },
                  { path: 'flow', element: <MoneyFlowPage /> },
                  { path: 'recurring', element: <RecurringPage /> },
                  { path: 'months', element: <MonthClosePage /> },
                  { path: 'summaries', element: <SummariesPage /> },
                  { path: 'piggery', element: <PiggeryPage /> },
                ],
              },
            ],
          },
          {
            path: 'payroll',
            element: <RequireAbility action="read" subject="PayrollRun" />,
            children: [
              {
                element: <PayrollLayout />,
                children: [
                  { index: true, element: <RunsPage /> },
                  { path: 'runs/:id', element: <RunDetailPage /> },
                  { path: 'employees', element: <EmployeesPage /> },
                  { path: 'employees/:id', element: <EmployeeDetailPage /> },
                  { path: 'attendance', element: <AttendancePage /> },
                  { path: 'advances', element: <AdvancesPage /> },
                  { path: 'remittances', element: <RemittancesPage /> },
                  { path: 'tax-rules', element: <TaxRulesPage /> },
                ],
              },
            ],
          },
          {
            // D43: everyone may open these; the API decides whose scorecards each person sees.
            path: 'scorecards',
            element: <RequireAbility action="read" subject="Scorecard" />,
            children: [
              { index: true, element: <ScorecardsPage /> },
              { path: 'settings', element: <KpiSettingsPage /> },
              { path: ':id', element: <ScorecardDetailPage /> },
            ],
          },
          // The KPI dashboard is also reachable as /kpi.
          { path: 'kpi', element: <Navigate to="/scorecards" replace /> },
          { path: '*', element: <NotFoundPage /> },
        ],
      },
    ],
  },
];

export const createAppRouter = () => createBrowserRouter(routes);
export const createTestRouter = (initialEntries: string[]) =>
  createMemoryRouter(routes, { initialEntries });
