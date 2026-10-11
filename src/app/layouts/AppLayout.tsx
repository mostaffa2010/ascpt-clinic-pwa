import { Outlet, Link } from 'react-router-dom';
import { useAuth } from '@/app/providers/AuthProvider';

/**
 * ASCPT 2.0 Structural Shell Layout
 *
 * Provides a minimal, unopinionated structural layout for future features.
 * Does NOT reproduce legacy ASCPT navigation or layout styles.
 */
export function AppLayout() {
  const { user, logout } = useAuth();

  return (
    <div className="min-h-screen flex flex-col bg-gray-50 text-gray-900">
      {/* Header Placeholder */}
      <header className="bg-white border-b border-gray-200 px-6 py-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <span className="font-bold text-xl text-blue-600">ASCPT 2.0</span>
          <span className="text-xs bg-blue-100 text-blue-800 px-2 py-0.5 rounded font-medium">
            Foundation Skeleton
          </span>
        </div>

        <div className="flex items-center gap-4 text-sm">
          {user ? (
            <>
              <span className="text-gray-600">{user.email || user.displayName || 'مستخدم مسجل'}</span>
              <button
                type="button"
                onClick={() => logout()}
                className="text-red-600 hover:text-red-800 font-medium transition-colors"
              >
                تسجيل الخروج
              </button>
            </>
          ) : (
            <Link to="/login" className="text-blue-600 hover:text-blue-800 font-medium">
              تسجيل الدخول
            </Link>
          )}
        </div>
      </header>

      {/* Navigation Placeholder */}
      <nav className="bg-gray-100 border-b border-gray-200 px-6 py-2 text-xs text-gray-600 flex gap-4">
        <Link to="/" className="hover:text-blue-600">الرئيسية</Link>
        <Link to="/login" className="hover:text-blue-600">شاشة الدخول</Link>
      </nav>

      {/* Main Content Outlet */}
      <main className="flex-1 p-6 max-w-7xl w-full mx-auto">
        <Outlet />
      </main>

      {/* Footer Placeholder */}
      <footer className="bg-white border-t border-gray-200 px-6 py-3 text-center text-xs text-gray-500">
        نظام إدارة المركز التخصصي للعلاج الطبيعي — ASCPT 2.0
      </footer>
    </div>
  );
}
