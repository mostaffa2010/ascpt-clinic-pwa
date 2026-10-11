import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { App } from '@/app/App';

describe('Root Application Component (Smoke Test)', () => {
  it('renders root application skeleton and layout without errors', () => {
    render(<App />);

    // Checks header brand
    expect(screen.getByText('ASCPT 2.0')).toBeInTheDocument();
    expect(screen.getByText('Foundation Skeleton')).toBeInTheDocument();

    // Checks default index route content
    expect(
      screen.getByText(/لوحة التحكم — الهيكل الأساسي/i)
    ).toBeInTheDocument();
  });
});
