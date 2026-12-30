import { apiRequest, configureAuthRecovery } from "../api/apiClient.js";

let snapshot = {
  status: "checking",
  user: null,
  accessToken: null,
  updatedAt: null,
  error: "",
};

let sessionVersion = 0;
let refreshPromise = null;
let logoutPromise = null;

const listeners = new Set();

export function getSessionSnapshot() {
  return snapshot;
}

export function subscribeSession(listener) {
  listeners.add(listener);

  return () => listeners.delete(listener);
}

function publishSession(nextSnapshot) {
  snapshot = nextSnapshot;

  for (const listener of listeners) {
    listener();
  }
}

function setAuthenticated(session) {
  if (!session?.user || !session?.accessToken) {
    throw new Error("Invalid authentication response");
  }

  publishSession({
    status: "authenticated",
    user: session.user,
    accessToken: session.accessToken,
    updatedAt: Date.now(),
    error: "",
  });
}

function clearSession() {
  sessionVersion++;

  publishSession({
    status: "anonymous",
    user: null,
    accessToken: null,
    updatedAt: null,
    error: "",
  });
}

export function refreshSession() {
  if (logoutPromise) {
    return Promise.resolve(null);
  }

  if (refreshPromise) {
    return refreshPromise;
  }

  if (snapshot.status === "unavailable") {
    publishSession({
      ...snapshot,
      status: "checking",
      error: "",
    });
  }

  const version = sessionVersion;

  refreshPromise = (async () => {
    try {
      const result = await apiRequest("/auth/refresh", {
        method: "POST",
      });

      if (version !== sessionVersion) {
        return null;
      }

      setAuthenticated(result);

      return result.accessToken;
    } catch (error) {
      if (version !== sessionVersion) {
        return null;
      }

      if (error.status === 401) {
        clearSession();

        return null;
      }

      if (!snapshot.accessToken) {
        publishSession({
          ...snapshot,
          status: "unavailable",
          error: "Unable to connect to FlowForge. Please try again.",
        });
      }

      throw error;
    } finally {
      refreshPromise = null;
    }
  })();

  return refreshPromise;
}

export async function authenticateSession(mode, credentials) {
  const version = ++sessionVersion;

  const result = await apiRequest(`/auth/${mode}`, {
    method: "POST",
    body: credentials,
  });

  if (version !== sessionVersion) {
    throw new Error("Authentication request was cancelled");
  }

  setAuthenticated(result);

  return result;
}

export function logoutSession() {
  if (logoutPromise) {
    return logoutPromise;
  }

  if (!snapshot.accessToken) {
    return Promise.resolve(true);
  }

  sessionVersion++;

  const pendingRefresh = refreshPromise;

  logoutPromise = (async () => {
    try {
      if (pendingRefresh) {
        await pendingRefresh.catch(() => null);
      }

      await apiRequest("/auth/logout", {
        method: "POST",
      });

      clearSession();

      return true;
    } catch {
      publishSession({
        ...snapshot,
        error: "Unable to sign out. Please try again.",
      });

      return false;
    } finally {
      logoutPromise = null;
    }
  })();

  return logoutPromise;
}

async function recoverToken(rejectedToken) {
  if (!snapshot.accessToken || logoutPromise) {
    return null;
  }

  if (snapshot.accessToken !== rejectedToken) {
    return snapshot.accessToken;
  }

  return refreshSession();
}

configureAuthRecovery(recoverToken, () => sessionVersion);
