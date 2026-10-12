import { Outlet, Link } from 'react-router-dom';
import { useAuth } from '@/features/auth/hooks/useAuth';
import { Button } from '@/shared/components/ui/Button';

/**
 * ASCPT 2.0 Structural Shell Layout
 *
 * Provides a minimal, unopinionated structural layout for future features.
 * Aligned with Phase 3 design tokens and component primitives.
 */
export function AppLayout() {
  const { user, logout } = useAuth();

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Header */}
      <header className="bg-white border-b border-slate-200 px-6 py-3.5 flex items-center justify-between shadow-xs">
        <div className="flex items-center gap-3">
          <Link to="/" className="font-bold text-xl text-primary-600 hover:text-primary-700 transition-colors">
            ASCPT 2.0
          </Link>
          <span className="text-xs bg-primary-50 text-primary-700 px-2.5 py-0.5 rounded-full font-semibold border border-primary-200">
            Phase 10
          </span>
        </div>

        <div className="flex items-center gap-4 text-sm">
          {user ? (
            <>
              <span className="text-slate-600 font-medium">
                {user.displayName || user.email || 'مستخدم مسجل'}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => logout()}
                className="text-danger-700 hover:bg-danger-50 hover:text-danger-800"
              >
                تسجيل الخروج
              </Button>
            </>
          ) : (
            <Link
              to="/login"
              className="text-primary-600 hover:text-primary-700 font-medium text-sm"
            >
              تسجيل الدخول
            </Link>
          )}
        </div>
      </header>

      {/* Navigation */}
      <nav className="bg-slate-100/80 border-b border-slate-200 px-6 py-2 text-xs text-slate-600 flex gap-4">
        <Link to="/" className="hover:text-primary-600 font-medium transition-colors">
          الرئيسية
        </Link>
        <Link to="/appointments" className="hover:text-primary-600 font-medium transition-colors">
          جدول المواعيد
        </Link>
        <Link to="/sessions" className="hover:text-primary-600 font-medium transition-colors">
          سجل الجلسات اليومية
        </Link>
        <Link to="/patients" className="hover:text-primary-600 font-medium transition-colors">
          سجل المرضى
        </Link>
        {user && (
          <Link to="/finance" className="hover:text-primary-600 font-medium transition-colors text-emerald-700 font-semibold">
            الحسابات والمالية
          </Link>
        )}
        {user && (
          <Link to="/insurance" className="hover:text-primary-600 font-medium transition-colors text-blue-700 font-semibold">
            التأمين والمطالبات
          </Link>
        )}
        {user?.role === 'admin' && (
          <Link to="/administration" className="hover:text-primary-600 font-medium transition-colors text-primary-700 font-semibold">
            الإدارة والتهيئة
          </Link>
        )}
        <Link to="/login" className="hover:text-primary-600 font-medium transition-colors">
          شاشة الدخول
        </Link>
      </nav>

      {/* Main Content Outlet */}
      <main className="flex-1 p-4 sm:p-6 max-w-7xl w-full mx-auto">
        <Outlet />
      </main>

      {/* Footer */}
      <footer className="bg-white border-t border-slate-200 px-6 py-3 text-center text-xs text-slate-500">
        نظام إدارة المركز التخصصي للعلاج الطبيعي — ASCPT 2.0
      </footer>
    </div>
  );
}
