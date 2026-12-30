import { useCallback, useState } from "react";
import { apiRequest } from "../api/apiClient";
import { AuthContext } from "./authContext";

export default function AuthProvider({ children }) {
  const [session, setSession] = useState(null);

  async function authenticate(mode, credentials) {
    const result = await apiRequest(`/auth/${mode}`, {
      method: "POST",
      body: credentials,
    });

    if (!result?.user || !result?.accessToken) {
      throw new Error("Invalid authentication response");
    }

    setSession(result);
  }

  const logout = useCallback(() => {
    setSession(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user: session?.user ?? null,
        accessToken: session?.accessToken ?? null,
        authenticate,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}
