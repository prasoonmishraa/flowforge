import { useEffect, useSyncExternalStore } from "react";

import { AuthContext } from "./authContext.js";

import {
  getSessionSnapshot,
  subscribeSession,
  refreshSession,
  authenticateSession,
  logoutSession,
} from "./sessionStore.js";

const REFRESH_AFTER_MS = 12 * 60 * 1000;

export default function AuthProvider({ children }) {
  const session = useSyncExternalStore(subscribeSession, getSessionSnapshot);

  useEffect(() => {
    if (getSessionSnapshot().status === "checking") {
      refreshSession().catch(() => {});
    }
  }, []);

  useEffect(() => {
    if (session.status !== "authenticated") {
      return;
    }

    function refreshIfNeeded() {
      const currentSession = getSessionSnapshot();

      if (
        currentSession.status === "authenticated" &&
        Date.now() - currentSession.updatedAt >= REFRESH_AFTER_MS
      ) {
        refreshSession().catch(() => {});
      }
    }

    const interval = setInterval(refreshIfNeeded, 60000);

    window.addEventListener("focus", refreshIfNeeded);

    return () => {
      clearInterval(interval);

      window.removeEventListener("focus", refreshIfNeeded);
    };
  }, [session.status]);

  const value = {
    user: session.user,
    accessToken: session.accessToken,
    authenticate: authenticateSession,
    logout: logoutSession,
  };

  return (
    <AuthContext.Provider value={value}>
      {session.status === "checking" ? (
        <main className="session-screen" role="status">
          <h1>FlowForge.</h1>
          <p>Restoring your session...</p>
        </main>
      ) : session.status === "unavailable" ? (
        <main className="session-screen">
          <h1>Unable to connect</h1>

          <p>{session.error}</p>

          <button
            type="button"
            onClick={() => refreshSession().catch(() => {})}
          >
            Try again
          </button>
        </main>
      ) : (
        <>
          {session.error && (
            <div className="session-notice" role="alert">
              {session.error}
            </div>
          )}

          {children}
        </>
      )}
    </AuthContext.Provider>
  );
}
