import { Link, NavLink, Outlet } from "react-router";

import { useAuth } from "../auth/authContext.js";

import "../styles/brand.css";
import "../styles/workspace.css";

export default function WorkspaceLayout() {
  const { user, logout } = useAuth();

  return (
    <div className="ff-workspace">
      <aside className="ff-sidebar">
        <Link to="/" className="ff-workspace-wordmark">
          FlowForge<span>.</span>
        </Link>

        <div className="ff-sidebar-content">
          <p className="ff-sidebar-label">Workspace</p>

          <nav className="ff-sidebar-nav" aria-label="Workspace navigation">
            <NavLink
              to="/workflows"
              className={({ isActive }) =>
                `ff-sidebar-link${isActive ? " is-active" : ""}`
              }
            >
              Workflows
            </NavLink>

            <Link to="/" className="ff-sidebar-link">
              Product home
            </Link>
          </nav>
        </div>

        <div className="ff-sidebar-account">
          <div className="ff-account-avatar" aria-hidden="true">
            {user?.email?.charAt(0).toUpperCase() || "U"}
          </div>

          <div className="ff-account-details">
            <span title={user?.email}>{user?.email}</span>

            <button type="button" onClick={logout}>
              Sign out
            </button>
          </div>
        </div>
      </aside>

      <div className="ff-workspace-main">
        <Outlet />
      </div>
    </div>
  );
}
