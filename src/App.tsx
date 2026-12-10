import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './lib/authContext';
import { PublicLayout } from './components/PublicLayout';
import { HomePage } from './pages/HomePage';
import { AboutPage, CoachesPage, ContactPage, PoliciesPage, ProgramsPage } from './pages/PublicSubpages';
import { RegisterPage } from './pages/RegisterPage';
import { LoginPage } from './pages/LoginPage';
import { AdminPortalPage } from './pages/AdminPortalPage';

export function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route
            path="/"
            element={
              <PublicLayout>
                <HomePage />
              </PublicLayout>
            }
          />
          <Route
            path="/about"
            element={
              <PublicLayout>
                <AboutPage />
              </PublicLayout>
            }
          />
          <Route
            path="/coaches"
            element={
              <PublicLayout>
                <CoachesPage />
              </PublicLayout>
            }
          />
          <Route
            path="/programs"
            element={
              <PublicLayout>
                <ProgramsPage />
              </PublicLayout>
            }
          />
          <Route
            path="/policies"
            element={
              <PublicLayout>
                <PoliciesPage />
              </PublicLayout>
            }
          />
          <Route
            path="/contact"
            element={
              <PublicLayout>
                <ContactPage />
              </PublicLayout>
            }
          />
          <Route
            path="/register"
            element={
              <PublicLayout>
                <RegisterPage />
              </PublicLayout>
            }
          />
          <Route
            path="/login"
            element={
              <PublicLayout>
                <LoginPage />
              </PublicLayout>
            }
          />
          <Route path="/admin" element={<AdminPortalPage />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
