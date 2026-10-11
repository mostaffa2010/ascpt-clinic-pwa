import { describe, it, expect } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { AppProviders } from '@/app/providers/AppProviders';
import { routes } from '@/app/router';
import type { AuthUser } from '@/features/auth/types/authTypes';

const mockAuthenticatedUser: AuthUser = {
  uid: 'usr-admin-1',
  email: 'admin@clinic.com',
  displayName: 'د. حسني الجويلي',
  role: 'admin',
  clinicId: 'clinic-ascpt-main',
  permissions: [
    'patients:read',
    'patients:write',
    'appointments:read',
    'appointments:write',
    'clinical:read',
    'clinical:write',
    'finance:read',
    'finance:write',
    'users:manage',
    'settings:manage',
  ],
  profile: {
    uid: 'usr-admin-1',
    name: 'د. حسني الجويلي',
    email: 'admin@clinic.com',
    role: 'admin',
    active: true,
    clinicId: 'clinic-ascpt-main',
    customPermissions: [],
    permissions: [
      'patients:read',
      'patients:write',
      'appointments:read',
      'appointments:write',
      'clinical:read',
      'clinical:write',
      'finance:read',
      'finance:write',
      'users:manage',
      'settings:manage',
    ],
  },
};

describe('Application Router & Route Guards', () => {
  it('redirects unauthenticated user visiting "/" to "/login"', () => {
    const memoryRouter = createMemoryRouter(routes, {
      initialEntries: ['/'],
    });

    render(
      <AppProviders initialUser={null}>
        <RouterProvider router={memoryRouter} />
      </AppProviders>
    );

    expect(screen.getByRole('heading', { name: /تسجيل الدخول/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /تسجيل الدخول/i })).toBeInTheDocument();
  });

  it('allows authenticated user to access protected "/" and renders dashboard', () => {
    const memoryRouter = createMemoryRouter(routes, {
      initialEntries: ['/'],
    });

    render(
      <AppProviders initialUser={mockAuthenticatedUser}>
        <RouterProvider router={memoryRouter} />
      </AppProviders>
    );

    expect(
      screen.getByRole('heading', { name: /لوحة التحكم — الهيكل الأساسي/i })
    ).toBeInTheDocument();
    expect(screen.getAllByText('د. حسني الجويلي').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('admin')).toBeInTheDocument();
    expect(screen.getByText('clinic-ascpt-main')).toBeInTheDocument();
  });

  it('redirects authenticated user visiting "/login" to "/"', async () => {
    const memoryRouter = createMemoryRouter(routes, {
      initialEntries: ['/login'],
    });

    render(
      <AppProviders initialUser={mockAuthenticatedUser}>
        <RouterProvider router={memoryRouter} />
      </AppProviders>
    );

    // Should redirect to protected dashboard
    await waitFor(() => {
      expect(
        screen.getByRole('heading', { name: /لوحة التحكم — الهيكل الأساسي/i })
      ).toBeInTheDocument();
    });
  });

  it('renders 404 page on unknown route', () => {
    const memoryRouter = createMemoryRouter(routes, {
      initialEntries: ['/unknown-path-does-not-exist'],
    });

    render(
      <AppProviders initialUser={mockAuthenticatedUser}>
        <RouterProvider router={memoryRouter} />
      </AppProviders>
    );

    expect(screen.getByText('404')).toBeInTheDocument();
    expect(screen.getByText(/الصفحة المطلوبة غير موجودة/i)).toBeInTheDocument();
  });
});
