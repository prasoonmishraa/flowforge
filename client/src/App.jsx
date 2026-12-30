import { Navigate, Route, Routes } from "react-router";
import { useAuth } from "./auth/authContext";
import AuthPage from "./pages/AuthPage";
import WorkflowsPage from "./pages/WorkflowsPage";
import WorkflowDetailPage from "./pages/WorkflowDetailPage";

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
      <Route
        path="/workflows/:id"
        element={
          <ProtectedRoute>
            <WorkflowDetailPage />
          </ProtectedRoute>
        }
      />
      <Route path="/" element={<Navigate to="/workflows" replace />} />

      <Route path="/login" element={<AuthPage key="login" mode="login" />} />

      <Route
        path="/register"
        element={<AuthPage key="register" mode="register" />}
      />

      <Route
        path="/workflows"
        element={
          <ProtectedRoute>
            <WorkflowsPage />
          </ProtectedRoute>
        }
      />

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
