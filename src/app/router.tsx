import { createBrowserRouter } from 'react-router-dom';
import { AppLayout } from '@/app/layouts/AppLayout';
import { LoginPage } from '@/pages/LoginPage';
import { NotFoundPage } from '@/pages/NotFoundPage';

/**
 * ASCPT 2.0 Application Route Definitions
 *
 * Minimal routes for Phase 2 foundation proof:
 * - / : Root application shell placeholder
 * - /login : Minimal login page
 * - /* : Minimal not found page
 */
export const routes = [
  {
    path: '/',
    element: <AppLayout />,
    children: [
      {
        index: true,
        element: (
          <div className="py-8">
            <h1 className="text-2xl font-bold text-gray-900 mb-2">
              لوحة التحكم — الهيكل الأساسي (Foundation Skeleton)
            </h1>
            <p className="text-gray-600 mb-4">
              تم إعداد الهيكل الأساسي لتطبيق ASCPT 2.0 بنجاح. سيتم بناء ميزات العيادة في المرحلة الثالثة.
            </p>
            <div className="p-4 bg-blue-50 border border-blue-200 rounded-lg text-blue-900 text-sm">
              <p className="font-medium mb-1">حالة البنية التحتية الأساسية:</p>
              <ul className="list-disc list-inside space-y-1 text-xs">
                <li>React 18 + TypeScript Strict</li>
                <li>Vite Bundler & Dev Server</li>
                <li>TanStack Query v5 Server-State Layer</li>
                <li>Zustand UI State Store</li>
                <li>Firebase Modular SDK DAL & Realtime Adapters</li>
                <li>React Router v6 Navigation</li>
              </ul>
            </div>
          </div>
        ),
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

