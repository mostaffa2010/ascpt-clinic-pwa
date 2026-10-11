import { createBrowserRouter } from 'react-router-dom';
import { AppLayout } from '@/app/layouts/AppLayout';
import { LoginPage } from '@/pages/LoginPage';
import { NotFoundPage } from '@/pages/NotFoundPage';
import { DashboardPage } from '@/pages/DashboardPage';
import { ProtectedRoute } from '@/features/auth/components/ProtectedRoute';

/**
 * ASCPT 2.0 Route Configuration
 *
 * Implements route protection via ProtectedRoute:
 * - / : Protected root shell and dashboard
 * - /login : Authentication screen (auto-redirects if already authenticated)
 * - /* : Wildcard 404 handler
 */
export const routes = [
  {
    path: '/',
    element: <AppLayout />,
    children: [
      {
        element: <ProtectedRoute />,
        children: [
          {
            index: true,
            element: <DashboardPage />,
          },
        ],
      },
      {
        path: '*',
        element: <NotFoundPage />,
      },
    ],
  },
  {
    path: '/login',
    element: <LoginPage />,
  },
];

export const router = createBrowserRouter(routes);
