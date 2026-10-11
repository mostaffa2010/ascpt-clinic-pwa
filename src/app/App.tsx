import { RouterProvider } from 'react-router-dom';
import { AppProviders } from './providers/AppProviders';
import { router } from './router';

/**
 * ASCPT 2.0 Root Application Component
 *
 * Mounts the top-level provider hierarchy (QueryProvider, AuthProvider)
 * and connects the application router.
 */
export function App() {
  return (
    <AppProviders>
      <RouterProvider router={router} />
    </AppProviders>
  );
}

export default App;
