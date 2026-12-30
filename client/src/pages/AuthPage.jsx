import { useState } from "react";
import { Link, Navigate } from "react-router";

import { useAuth } from "../auth/authContext.js";

import "../styles/brand.css";
import "../styles/auth.css";

export default function AuthPage({ mode }) {
  const { authenticate, accessToken } = useAuth();

  const isRegister = mode === "register";

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  if (accessToken) {
    return <Navigate to="/workflows" replace />;
  }

  async function handleSubmit(event) {
    event.preventDefault();

    if (submitting) {
      return;
    }

    setSubmitting(true);
    setError("");

    try {
      await authenticate(mode, {
        email: email.trim(),
        password,
      });
    } catch (error) {
      setError(error.message || "Authentication failed.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="ff-auth">
      <div className="ff-auth-art">
        <img src="/orchestration-hero.png" alt="" fetchPriority="high" />
      </div>

      <section className="ff-auth-panel">
        <header className="ff-auth-header">
          <Link to="/" className="ff-auth-wordmark">
            FlowForge<span>.</span>
          </Link>

          <Link to="/" className="ff-auth-home-link">
            Back to home
          </Link>
        </header>

        <div className="ff-auth-content">
          <div className="ff-auth-heading">
            <h1>{isRegister ? "Create your workspace." : "Welcome back."}</h1>

            <p>
              {isRegister
                ? "Start building and orchestrating your workflows."
                : "Sign in to continue to your workspace."}
            </p>
          </div>

          <form className="ff-auth-form" onSubmit={handleSubmit}>
            <div className="ff-auth-field">
              <label htmlFor="email">Email address</label>

              <input
                id="email"
                name="email"
                type="email"
                autoComplete="email"
                placeholder="you@example.com"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
                disabled={submitting}
              />
            </div>

            <div className="ff-auth-field">
              <label htmlFor="password">Password</label>

              <div className="ff-auth-password">
                <input
                  id="password"
                  name="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete={
                    isRegister ? "new-password" : "current-password"
                  }
                  placeholder="Enter your password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  required
                  disabled={submitting}
                />

                <button
                  type="button"
                  className="ff-auth-password-toggle"
                  onClick={() => setShowPassword((value) => !value)}
                >
                  {showPassword ? "Hide" : "Show"}
                </button>
              </div>
            </div>

            {error && (
              <div className="ff-auth-error" role="alert">
                {error}
              </div>
            )}

            <button
              type="submit"
              className="ff-auth-submit"
              disabled={submitting}
            >
              {submitting
                ? isRegister
                  ? "Creating account..."
                  : "Signing in..."
                : isRegister
                  ? "Create account"
                  : "Sign in"}
            </button>
          </form>

          <div className="ff-auth-switch">
            {isRegister ? (
              <p>
                Already have an account? <Link to="/login">Sign in</Link>
              </p>
            ) : (
              <p>
                New to FlowForge? <Link to="/register">Create an account</Link>
              </p>
            )}
          </div>
        </div>
      </section>
    </main>
  );
}
