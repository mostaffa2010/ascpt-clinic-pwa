import { describe, it, expect } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import { AuthProvider, useAuthContext } from '@/app/providers/AuthProvider';
import { QueryProvider } from '@/app/providers/QueryProvider';
import type { AuthUser } from '@/features/auth/types/authTypes';

const testUser: AuthUser = {
  uid: 'u-1',
  email: 'doctor@clinic.com',
  displayName: 'د. خالد سليم',
  role: 'doctor',
  clinicId: 'clinic-1',
  permissions: ['patients:read', 'clinical:read', 'clinical:write'],
  profile: {
    uid: 'u-1',
    name: 'د. خالد سليم',
    email: 'doctor@clinic.com',
    role: 'doctor',
    active: true,
    clinicId: 'clinic-1',
    customPermissions: [],
    permissions: ['patients:read', 'clinical:read', 'clinical:write'],
  },
};

function TestConsumer() {
  const { user, isAuthenticated, isLoading, logout, loginWithEmail, status } = useAuthContext();

  return (
    <div>
      <div data-testid="status">{status}</div>
      <div data-testid="is-auth">{isAuthenticated ? 'YES' : 'NO'}</div>
      <div data-testid="is-loading">{isLoading ? 'LOADING' : 'READY'}</div>
      <div data-testid="user-email">{user?.email ?? 'NONE'}</div>
      <div data-testid="user-role">{user?.role ?? 'NONE'}</div>
      <button onClick={() => logout()} data-testid="btn-logout">
        Logout
      </button>
      <button
        onClick={() =>
          loginWithEmail('test@fail.com', 'wrongpassword').catch(() => {})
        }
        data-testid="btn-fail-login"
      >
        Fail Login
      </button>
    </div>
  );
}

describe('Authentication Provider & Hook', () => {
  it('correctly initializes in unauthenticated state', () => {
    render(
      <QueryProvider>
        <AuthProvider initialUser={null}>
          <TestConsumer />
        </AuthProvider>
      </QueryProvider>
    );

    expect(screen.getByTestId('status').textContent).toBe('unauthenticated');
    expect(screen.getByTestId('is-auth').textContent).toBe('NO');
    expect(screen.getByTestId('is-loading').textContent).toBe('READY');
    expect(screen.getByTestId('user-email').textContent).toBe('NONE');
  });

  it('correctly initializes in authenticated state with resolved user', () => {
    render(
      <QueryProvider>
        <AuthProvider initialUser={testUser}>
          <TestConsumer />
        </AuthProvider>
      </QueryProvider>
    );

    expect(screen.getByTestId('status').textContent).toBe('authenticated');
    expect(screen.getByTestId('is-auth').textContent).toBe('YES');
    expect(screen.getByTestId('user-email').textContent).toBe('doctor@clinic.com');
    expect(screen.getByTestId('user-role').textContent).toBe('doctor');
  });

  it('clears session and returns to unauthenticated state upon logout', async () => {
    render(
      <QueryProvider>
        <AuthProvider initialUser={testUser}>
          <TestConsumer />
        </AuthProvider>
      </QueryProvider>
    );

    expect(screen.getByTestId('is-auth').textContent).toBe('YES');

    await act(async () => {
      screen.getByTestId('btn-logout').click();
    });

    expect(screen.getByTestId('is-auth').textContent).toBe('NO');
    expect(screen.getByTestId('user-email').textContent).toBe('NONE');
  });

  it('handles login failure gracefully without silent admin backdoor', async () => {
    render(
      <QueryProvider>
        <AuthProvider initialUser={null}>
          <TestConsumer />
        </AuthProvider>
      </QueryProvider>
    );

    await act(async () => {
      screen.getByTestId('btn-fail-login').click();
    });

    // Must remain unauthenticated; no silent admin promotion
    expect(screen.getByTestId('is-auth').textContent).toBe('NO');
  });
});
