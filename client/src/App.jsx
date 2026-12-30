import { Navigate, Route, Routes } from "react-router";

import { useAuth } from "./auth/authContext.js";

import LandingPage from "./pages/LandingPage.jsx";
import AuthPage from "./pages/AuthPage.jsx";
import WorkflowsPage from "./pages/WorkflowsPage.jsx";
import WorkflowDetailPage from "./pages/WorkflowDetailPage.jsx";

import WorkspaceLayout from "./layouts/WorkspaceLayout.jsx";
import ExecutionDetailPage from "./pages/ExecutionDetailPage.jsx";

function ProtectedRoute({ children }) {
  const { accessToken } = useAuth();

  if (!accessToken) {
    return <Navigate to="/login" replace />;
  }

  return children;
}

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<LandingPage />} />

      <Route path="/login" element={<AuthPage key="login" mode="login" />} />

      <Route
        path="/register"
        element={<AuthPage key="register" mode="register" />}
      />

      <Route
        element={
          <ProtectedRoute>
            <WorkspaceLayout />
          </ProtectedRoute>
        }
      >
        <Route path="/workflows" element={<WorkflowsPage />} />

        <Route path="/workflows/:id" element={<WorkflowDetailPage />} />
        <Route
          path="/workflows/:id/executions/:executionId"
          element={<ExecutionDetailPage />}
        />
      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
