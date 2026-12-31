import { Provider } from 'react-redux';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { ToastProvider } from '../components/ui/Toast';
import { apiClient, sessionBus } from '../lib/apiClient';
import { HOME_PATH } from '../lib/basePath';
import { AuthProvider } from './AuthProvider';
import { ErrorBoundary } from './ErrorBoundary';
import { AppRoutes } from './routes';
import { store } from './store';

/**
 * The provider stack, outermost first.
 *
 * The order is not arbitrary. The error boundary is outside everything, so a failure while
 * mounting a provider still renders something. The router is outside the auth provider
 * because the provider's guards navigate. The store is outside both so that a feature can
 * read it from anywhere.
 *
 * THE SESSION IS NOT IN THE STORE. `AuthProvider` owns it and the access token stays inside
 * the API client's closure (D-002). Copying the signed-in user into a slice would add a
 * second place the session can be wrong, and would put exactly the data that must stay out
 * of a dev-tools snapshot into one.
 *
 * A DATA ROUTER WITH ONE ROUTE (2026-12-29). The route table stays in `routes.tsx`; what the
 * data router adds is `useBlocker`, which is how a half-finished form asks before it is lost,
 * including to the browser's own Back button. The toasts sit outside it, so a confirmation
 * outlasts the screen it was raised on.
 */

const router = createBrowserRouter(
  [
    {
      path: '*',
      element: (
        <AuthProvider client={apiClient} sessionLost={sessionBus.subscribe}>
          <AppRoutes />
        </AuthProvider>
      ),
    },
  ],
  { basename: HOME_PATH },
);

export const App = () => (
  <ErrorBoundary>
    <Provider store={store}>
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </Provider>
  </ErrorBoundary>
);
