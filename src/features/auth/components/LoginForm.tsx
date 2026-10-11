import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useNavigate } from 'react-router-dom';
import { Lock, Mail } from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import {
  loginCredentialsSchema,
  type LoginCredentials,
} from '../schemas/authSchemas';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Alert } from '@/shared/components/ui/Alert';

export interface LoginFormProps {
  onSuccess?: () => void;
  className?: string;
}

/**
 * Mobile-first accessible authentication form.
 * Composed using shared UI primitives, React Hook Form, and Zod.
 */
export function LoginForm({ onSuccess, className }: LoginFormProps) {
  const { loginWithEmail } = useAuth();
  const navigate = useNavigate();
  const [authError, setAuthError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginCredentials>({
    resolver: zodResolver(loginCredentialsSchema),
    defaultValues: {
      email: '',
      password: '',
    },
  });

  const onSubmit = async (values: LoginCredentials) => {
    setAuthError(null);
    try {
      await loginWithEmail(values.email, values.password);
      if (onSuccess) {
        onSuccess();
      } else {
        navigate('/', { replace: true });
      }
    } catch (error: unknown) {
      if (error instanceof Error) {
        setAuthError(error.message);
      } else {
        setAuthError('تعذر تسجيل الدخول، يرجى المحاولة مرة أخرى.');
      }
    }
  };

  return (
    <div className={className}>
      {authError && (
        <Alert
          variant="error"
          title="خطأ في تسجيل الدخول"
          className="mb-6"
          onClose={() => setAuthError(null)}
        >
          {authError}
        </Alert>
      )}

      <form onSubmit={handleSubmit(onSubmit)} className="space-y-5" noValidate>
        <Input
          type="email"
          label="البريد الإلكتروني"
          placeholder="name@clinic.com"
          autoComplete="email"
          leftIcon={<Mail className="w-4 h-4" />}
          error={errors.email?.message}
          {...register('email')}
        />

        <Input
          type="password"
          label="كلمة المرور"
          placeholder="••••••••"
          autoComplete="current-password"
          leftIcon={<Lock className="w-4 h-4" />}
          error={errors.password?.message}
          {...register('password')}
        />

        <Button
          type="submit"
          variant="primary"
          size="md"
          isLoading={isSubmitting}
          className="w-full mt-2"
        >
          تسجيل الدخول
        </Button>
      </form>
    </div>
  );
}
