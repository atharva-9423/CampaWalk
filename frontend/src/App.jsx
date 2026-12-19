import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './contexts/AuthContext';
import { ProtectedRoute } from './components/ProtectedRoute';
import { StudentLayout } from './layouts/StudentLayout';
import { InstituteLayout } from './layouts/InstituteLayout';

import { LoginSelectionPage } from './features/authentication/LoginSelectionPage';
import { StudentAuthPage } from './features/authentication/StudentAuthPage';
import { InstituteLoginPage } from './features/authentication/InstituteLoginPage';

import { StudentHomePage } from './features/student/StudentHomePage';
import { ExploreRoutesPage } from './features/student/ExploreRoutesPage';
import { ReportHazardPage } from './features/student/ReportHazardPage';
import { MyReportsPage } from './features/student/MyReportsPage';
import { StudentProfilePage } from './features/student/StudentProfilePage';
import { Campus360Page } from './features/student/Campus360Page';

import { InstituteOverviewPage } from './features/institute/InstituteOverviewPage';
import { SafetyMapPage } from './features/institute/SafetyMapPage';
import { Campus360AdminPage } from './features/institute/Campus360AdminPage';
import { Campus360EditorPage } from './features/institute/Campus360EditorPage';
import { HazardReportsPage } from './features/institute/HazardReportsPage';
import { RiskAnalyticsPage } from './features/institute/RiskAnalyticsPage';
import { IssueManagementPage } from './features/institute/IssueManagementPage';
import { UserManagementPage } from './features/institute/UserManagementPage';
import { InstituteSettingsPage } from './features/institute/InstituteSettingsPage';

export function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          {/* Exactly two login entry points */}
          <Route path="/login" element={<LoginSelectionPage />} />
          <Route path="/login/student" element={<StudentAuthPage />} />
          <Route path="/login/institute" element={<InstituteLoginPage />} />

          {/* Student Portal */}
          <Route
            path="/student"
            element={
              <ProtectedRoute role="student">
                <StudentLayout />
              </ProtectedRoute>
            }
          >
            <Route index element={<StudentHomePage />} />
            <Route path="explore" element={<ExploreRoutesPage />} />
            <Route path="360" element={<Campus360Page />} />
            <Route path="reports" element={<MyReportsPage />} />
            <Route path="reports/new" element={<ReportHazardPage />} />
            <Route path="profile" element={<StudentProfilePage />} />
          </Route>

          {/* Institute Portal */}
          <Route
            path="/institute"
            element={
              <ProtectedRoute role="institute_admin">
                <InstituteLayout />
              </ProtectedRoute>
            }
          >
            <Route index element={<InstituteOverviewPage />} />
            <Route path="map" element={<SafetyMapPage />} />
            <Route path="360" element={<Campus360AdminPage />} />
            <Route path="360/editor" element={<Campus360EditorPage />} />
            <Route path="360/editor/:panoId" element={<Campus360EditorPage />} />
            <Route path="reports" element={<HazardReportsPage />} />
            <Route path="analytics" element={<RiskAnalyticsPage />} />
            <Route path="issues" element={<IssueManagementPage />} />
            <Route path="users" element={<UserManagementPage />} />
            <Route path="settings" element={<InstituteSettingsPage />} />
          </Route>

          {/* Default redirects */}
          <Route path="/" element={<Navigate to="/login" replace />} />
          <Route path="*" element={<Navigate to="/login" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}

export default App;
