const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || "/api").replace(
  /\/+$/,
  "",
);

let recoverAccessToken = null;
let getSessionVersion = () => 0;

export class ApiError extends Error {
  constructor(message, status, code) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

export function configureAuthRecovery(recover, getVersion) {
  recoverAccessToken = recover;
  getSessionVersion = getVersion;
}

async function requestOnce(path, { method = "GET", body, token, signal } = {}) {
  const headers = {
    Accept: "application/json",
  };

  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  if (path.startsWith("/auth/")) {
    headers["X-FlowForge-Session"] = "1";
  }

  const response = await fetch(`${API_BASE_URL}${path}`, {
    method,
    headers,
    credentials: "same-origin",
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
  });

  const data = await response.json().catch(() => null);

  if (!response.ok) {
    throw new ApiError(
      data?.error?.message || "Request failed",
      response.status,
      data?.error?.code,
    );
  }

  return data;
}

export async function apiRequest(path, options = {}) {
  const sessionVersion = getSessionVersion();

  try {
    return await requestOnce(path, options);
  } catch (error) {
    if (
      error.status !== 401 ||
      !options.token ||
      !recoverAccessToken ||
      path.startsWith("/auth/")
    ) {
      throw error;
    }

    if (getSessionVersion() !== sessionVersion) {
      throw new DOMException("Session changed", "AbortError");
    }

    const newToken = await recoverAccessToken(options.token);

    if (getSessionVersion() !== sessionVersion && newToken) {
      throw new DOMException("Session changed", "AbortError");
    }

    if (!newToken) {
      throw error;
    }

    return requestOnce(path, {
      ...options,
      token: newToken,
    });
  }
}
