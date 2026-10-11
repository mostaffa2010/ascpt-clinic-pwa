export type ErrorCategory =
  | 'network'
  | 'permission'
  | 'validation'
  | 'not-found'
  | 'conflict'
  | 'unknown';

export interface AppErrorOptions {
  category: ErrorCategory;
  message: string;
  code?: string;
  originalError?: unknown;
}

export class AppError extends Error {
  public readonly category: ErrorCategory;
  public readonly code?: string;
  public readonly originalError?: unknown;

  constructor(options: AppErrorOptions) {
    super(options.message);
    this.name = 'AppError';
    this.category = options.category;
    this.code = options.code;
    this.originalError = options.originalError;
    Object.setPrototypeOf(this, AppError.prototype);
  }
}

/**
 * Normalizes any caught error (Firebase, network, runtime, Zod) into an application-safe AppError.
 * Raw infrastructure errors are never exposed directly to UI components.
 */
export function normalizeError(error: unknown): AppError {
  if (error instanceof AppError) {
    return error;
  }

  // Handle Firebase error code patterns safely
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const fbError = error as { code: string; message?: string };
    const code = fbError.code;

    switch (code) {
      case 'permission-denied':
        return new AppError({
          category: 'permission',
          code,
          message: 'ليس لديك صلاحية لتنفيذ هذا الإجراء.',
          originalError: error,
        });
      case 'not-found':
        return new AppError({
          category: 'not-found',
          code,
          message: 'المستند أو السجل المطلوب غير موجود.',
          originalError: error,
        });
      case 'already-exists':
        return new AppError({
          category: 'conflict',
          code,
          message: 'السجل موجود بالفعل.',
          originalError: error,
        });
      case 'unavailable':
      case 'deadline-exceeded':
        return new AppError({
          category: 'network',
          code,
          message: 'تعذر الاتصال بالخادم، يرجى التحقق من اتصال الإنترنت.',
          originalError: error,
        });
      case 'auth/user-not-found':
      case 'auth/wrong-password':
      case 'auth/invalid-credential':
        return new AppError({
          category: 'permission',
          code,
          message: 'البريد الإلكتروني أو كلمة المرور غير صحيحة.',
          originalError: error,
        });
      default:
        return new AppError({
          category: 'unknown',
          code,
          message: fbError.message || 'حدث خطأ غير متوقع في النظام.',
          originalError: error,
        });
    }
  }

  if (error instanceof Error) {
    return new AppError({
      category: 'unknown',
      message: error.message,
      originalError: error,
    });
  }

  return new AppError({
    category: 'unknown',
    message: 'حدث خطأ غير معروف.',
    originalError: error,
  });
}
