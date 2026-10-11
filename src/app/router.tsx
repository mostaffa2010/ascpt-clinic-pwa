import { createBrowserRouter } from 'react-router-dom';
import { AppLayout } from '@/app/layouts/AppLayout';
import { LoginPage } from '@/pages/LoginPage';
import { NotFoundPage } from '@/pages/NotFoundPage';
import { DashboardPage } from '@/pages/DashboardPage';
import { PatientDirectoryPage } from '@/pages/patients/PatientDirectoryPage';
import { PatientCreatePage } from '@/pages/patients/PatientCreatePage';
import { PatientDetailPage } from '@/pages/patients/PatientDetailPage';
import { PatientEditPage } from '@/pages/patients/PatientEditPage';
import { AppointmentDirectoryPage } from '@/pages/appointments/AppointmentDirectoryPage';
import { AppointmentCreatePage } from '@/pages/appointments/AppointmentCreatePage';
import { ProtectedRoute } from '@/features/auth/components/ProtectedRoute';

/**
 * ASCPT 2.0 Route Configuration
 *
 * Implements route protection via ProtectedRoute:
 * - / : Protected root shell and dashboard
 * - /patients : Patient directory (requires patients:read)
 * - /patients/new : New patient registration (requires patients:write)
 * - /patients/:id : Patient profile shell (requires patients:read)
 * - /patients/:id/edit : Patient profile editing (requires patients:write)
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
          {
            path: 'patients',
            element: <ProtectedRoute requiredPermission="patients:read" />,
            children: [
              {
                index: true,
                element: <PatientDirectoryPage />,
              },
              {
                path: 'new',
                element: <ProtectedRoute requiredPermission="patients:write" />,
                children: [
                  {
                    index: true,
                    element: <PatientCreatePage />,
                  },
                ],
              },
              {
                path: ':id',
                children: [
                  {
                    index: true,
                    element: <PatientDetailPage />,
                  },
                  {
                    path: 'edit',
                    element: <ProtectedRoute requiredPermission="patients:write" />,
                    children: [
                      {
                        index: true,
                        element: <PatientEditPage />,
                      },
                    ],
                  },
                ],
              },
            ],
          },
          {
            path: 'appointments',
            element: <ProtectedRoute requiredPermission="appointments:read" />,
            children: [
              {
                index: true,
                element: <AppointmentDirectoryPage />,
              },
              {
                path: 'new',
                element: <ProtectedRoute requiredPermission="appointments:write" />,
                children: [
                  {
                    index: true,
                    element: <AppointmentCreatePage />,
                  },
                ],
              },
            ],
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
