import { createRoot } from 'react-dom/client';
import { lazy, Suspense } from 'react';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { InPageDialogHost } from './components/InPageDialogHost';
import { appBasePath } from './utils/appPaths';
import './styles/globals.css';
import { initializeTheme } from './utils/theme';

initializeTheme();

const Home = lazy(() => import('./pages/index'));
const Login = lazy(() => import('./pages/login'));
const Logout = lazy(() => import('./pages/logout'));
const Diagrams = lazy(() => import('./pages/diagrams/index'));
const AuthDiagram = lazy(() => import('./pages/diagrams/auth-workflow'));
const EncryptionDiagram = lazy(
  () => import('./pages/diagrams/encryption-workflow'),
);
const DatabaseDiagram = lazy(() => import('./pages/diagrams/database'));

const root = document.getElementById('root');
if (!root) throw new Error('Application root is missing');

createRoot(root).render(
  <BrowserRouter basename={appBasePath || '/'}>
    <Suspense fallback={<div role="status">Loading...</div>}>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/login" element={<Login />} />
        <Route path="/logout" element={<Logout />} />
        <Route path="/diagrams" element={<Diagrams />} />
        <Route path="/diagrams/auth-workflow" element={<AuthDiagram />} />
        <Route
          path="/diagrams/encryption-workflow"
          element={<EncryptionDiagram />}
        />
        <Route path="/diagrams/database" element={<DatabaseDiagram />} />
        <Route
          path="*"
          element={
            <main>
              <h1>Page not found</h1>
            </main>
          }
        />
      </Routes>
    </Suspense>
    <InPageDialogHost />
  </BrowserRouter>,
);
