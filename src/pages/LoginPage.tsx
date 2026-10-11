import { Navigate } from 'react-router-dom';
import { useAuth } from '@/features/auth/hooks/useAuth';
import { LoginForm } from '@/features/auth/components/LoginForm';
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '@/shared/components/ui/Card';
import { PageContainer } from '@/shared/components/layout/PageContainer';

/**
 * Clean structural login page composing the feature LoginForm.
 * Authenticated users are automatically redirected to the root dashboard.
 */
export function LoginPage() {
  const { isAuthenticated, isLoading } = useAuth();

  if (!isLoading && isAuthenticated) {
    return <Navigate to="/" replace />;
  }

  return (
    <PageContainer maxWidth="sm" className="min-h-[85vh] flex items-center justify-center">
      <Card className="w-full shadow-md border-slate-200">
        <CardHeader className="text-center pb-4">
          <div className="mx-auto w-12 h-12 rounded-xl bg-primary-100 flex items-center justify-center text-primary-600 font-extrabold text-xl mb-2">
            A
          </div>
          <CardTitle className="text-xl">تسجيل الدخول</CardTitle>
          <CardDescription>
            نظام إدارة المركز التخصصي للعلاج الطبيعي (ASCPT 2.0)
          </CardDescription>
        </CardHeader>

        <CardContent>
          <LoginForm />
        </CardContent>
      </Card>
    </PageContainer>
  );
}
