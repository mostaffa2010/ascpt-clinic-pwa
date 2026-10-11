import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { App } from '@/app/App';

describe('Root Application Component (Smoke Test)', () => {
  it('renders root application and directs unauthenticated session to login', () => {
    render(<App />);

    // Unauthenticated user is protected and routed to login
    expect(screen.getByRole('heading', { name: /تسجيل الدخول/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /تسجيل الدخول/i })).toBeInTheDocument();
  });
});
