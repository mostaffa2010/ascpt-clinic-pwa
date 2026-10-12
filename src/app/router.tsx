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
import { PatientClinicalPage } from '@/pages/clinical/PatientClinicalPage';
import { NewSessionPage } from '@/pages/clinical/NewSessionPage';
import { ClinicalQueuePage } from '@/pages/clinical/ClinicalQueuePage';
import { SessionDetailsPage } from '@/pages/clinical/SessionDetailsPage';
import { AdministrationDashboardPage } from '@/pages/administration/AdministrationDashboardPage';
import { StaffManagementPage } from '@/pages/administration/StaffManagementPage';
import { DoctorsManagementPage } from '@/pages/administration/DoctorsManagementPage';
import { DoctorConfigPage } from '@/pages/administration/DoctorConfigPage';
import { ClinicSettingsPage } from '@/pages/administration/ClinicSettingsPage';
import { AuditLogPage } from '@/pages/administration/AuditLogPage';
import { ProgramsManagementPage } from '@/pages/administration/ProgramsManagementPage';
import { FinanceOverviewPage } from '@/pages/finance/FinanceOverviewPage';
import { InsuranceOverviewPage } from '@/pages/insurance/InsuranceOverviewPage';
import { ClaimDetailPage } from '@/pages/insurance/ClaimDetailPage';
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
 * - /patients/:id/clinical : Patient clinical sheet & sessions (requires clinical:read)
 * - /patients/:id/clinical/new : New session record (requires clinical:write)
 * - /appointments : Appointments calendar & directory (requires appointments:read)
 * - /appointments/new : New appointment booking (requires appointments:write)
 * - /sessions : Daily clinical session queue (requires clinical:read)
 * - /sessions/:sessionId : Single session details (requires clinical:read)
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
                  {
                    path: 'clinical',
                    element: <ProtectedRoute requiredPermission="clinical:read" />,
                    children: [
                      {
                        index: true,
                        element: <PatientClinicalPage />,
                      },
                      {
                        path: 'new',
                        element: <ProtectedRoute requiredPermission="clinical:write" />,
                        children: [
                          {
                            index: true,
                            element: <NewSessionPage />,
                          },
                        ],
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
          {
            path: 'sessions',
            element: <ProtectedRoute requiredPermission="clinical:read" />,
            children: [
              {
                index: true,
                element: <ClinicalQueuePage />,
              },
              {
                path: ':sessionId',
                element: <SessionDetailsPage />,
              },
            ],
          },
          {
            path: 'finance',
            element: <ProtectedRoute requiredRole={['admin', 'receptionist', 'doctor']} />,
            children: [
              {
                index: true,
                element: <FinanceOverviewPage />,
              },
            ],
          },
          {
            path: 'insurance',
            element: <ProtectedRoute requiredRole={['admin', 'receptionist', 'doctor']} />,
            children: [
              {
                index: true,
                element: <InsuranceOverviewPage />,
              },
              {
                path: 'claims/:claimId',
                element: <ClaimDetailPage />,
              },
            ],
          },
          {
            path: 'administration',
            element: <ProtectedRoute requiredRole="admin" />,
            children: [
              {
                index: true,
                element: <AdministrationDashboardPage />,
              },
              {
                path: 'users',
                element: <StaffManagementPage />,
              },
              {
                path: 'doctors',
                children: [
                  {
                    index: true,
                    element: <DoctorsManagementPage />,
                  },
                  {
                    path: ':doctorId',
                    element: <DoctorConfigPage />,
                  },
                ],
              },
              {
                path: 'programs',
                element: <ProgramsManagementPage />,
              },
              {
                path: 'settings',
                element: <ClinicSettingsPage />,
              },
              {
                path: 'audit-log',
                element: <AuditLogPage />,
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
