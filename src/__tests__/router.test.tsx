import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { AppProviders } from '@/app/providers/AppProviders';
import { routes } from '@/app/router';

describe('Application Router Smoke Tests', () => {
  it('renders index route at "/"', () => {
    const memoryRouter = createMemoryRouter(routes, {
      initialEntries: ['/'],
    });

    render(
      <AppProviders>
        <RouterProvider router={memoryRouter} />
      </AppProviders>
    );

    expect(screen.getByText(/لوحة التحكم — الهيكل الأساسي/i)).toBeInTheDocument();
  });

  it('renders login route at "/login"', () => {
    const memoryRouter = createMemoryRouter(routes, {
      initialEntries: ['/login'],
    });

    render(
      <AppProviders>
        <RouterProvider router={memoryRouter} />
      </AppProviders>
    );

    expect(screen.getByText(/تسجيل الدخول — ASCPT 2.0/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /دخول/i })).toBeInTheDocument();
  });

  it('renders 404 page on unknown route', () => {
    const memoryRouter = createMemoryRouter(routes, {
      initialEntries: ['/unknown-path-does-not-exist'],
    });

    render(
      <AppProviders>
        <RouterProvider router={memoryRouter} />
      </AppProviders>
    );

    expect(screen.getByText('404')).toBeInTheDocument();
    expect(screen.getByText(/الصفحة المطلوبة غير موجودة/i)).toBeInTheDocument();
  });
});
