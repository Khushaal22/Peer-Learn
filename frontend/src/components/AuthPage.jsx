import { useEffect, useRef, useState } from "react";
import { supabase } from "../lib/supabase.js";

const minimumPasswordLength = 8;
const maxNameLength = 80;

function describeAuthError(error) {
  switch (error.code) {
    case "invalid_credentials":
      return "The email or password is incorrect.";
    case "email_not_confirmed":
      return "Confirm your email address before signing in.";
    case "user_already_exists":
    case "email_exists":
      return "An account already uses this email. Try signing in.";
    case "weak_password":
      return "Choose a stronger password and try again.";
    case "over_email_send_rate_limit":
    case "over_request_rate_limit":
      return "Too many attempts. Wait a moment before trying again.";
    default:
      return "Authentication is temporarily unavailable. Try again.";
  }
}

export default function AuthPage({ signingUp, alternateHref }) {
  const title = useRef(null);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [statusMessage, setStatusMessage] = useState("");

  useEffect(() => {
    title.current?.focus();
  }, []);

  async function submit(event) {
    event.preventDefault();
    if (busy) return;

    setErrorMessage("");
    setStatusMessage("");

    if (!supabase) {
      setErrorMessage("Sign-in is unavailable. Check the local Supabase configuration.");
      return;
    }

    const fields = new FormData(event.currentTarget);
    const email = String(fields.get("email") ?? "").trim();
    const password = String(fields.get("password") ?? "");
    const name = String(fields.get("name") ?? "").trim();

    if (signingUp && (!name || name.length > maxNameLength)) {
      setErrorMessage(`Enter a name between 1 and ${maxNameLength} characters.`);
      return;
    }

    if (signingUp && password.length < minimumPasswordLength) {
      setErrorMessage(`Use at least ${minimumPasswordLength} characters for your password.`);
      return;
    }

    setBusy(true);

    try {
      const { data, error } = signingUp
        ? await supabase.auth.signUp({
            email,
            password,
            options: { data: { display_name: name } },
          })
        : await supabase.auth.signInWithPassword({ email, password });

      if (error) {
        setErrorMessage(describeAuthError(error));
        return;
      }

      if (signingUp && !data.session) {
        setStatusMessage("Check your email to confirm your account, then return here to sign in.");
      }
    } catch {
      setErrorMessage("Could not reach Supabase. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="sr-shell sr-dashboard">
      <section className="sr-auth-card" aria-labelledby="auth-title">
        <h1 id="auth-title" ref={title} tabIndex={-1}>
          {signingUp ? "Sign Up" : "Sign In"}
        </h1>

        <form className="sr-form" onSubmit={submit}>
          {signingUp && (
            <label>
              Name
              <input name="name" autoComplete="name" maxLength={maxNameLength} required />
            </label>
          )}

          <label>
            Email
            <input name="email" type="email" autoComplete="username" required />
          </label>

          <label>
            Password
            <input
              name="password"
              type="password"
              autoComplete={signingUp ? "new-password" : "current-password"}
              minLength={signingUp ? minimumPasswordLength : undefined}
              aria-describedby={signingUp ? "password-help" : undefined}
              required
            />
          </label>

          {signingUp && (
            <p id="password-help" className="sr-auth-help">
              Use at least {minimumPasswordLength} characters.
            </p>
          )}

          {errorMessage && <p className="sr-form-message" role="alert">{errorMessage}</p>}
          {statusMessage && <p className="sr-auth-help" role="status">{statusMessage}</p>}

          <button className="sr-button sr-button-primary" type="submit" disabled={busy}>
            {signingUp
              ? (busy ? "Creating account…" : "Create account")
              : (busy ? "Signing in…" : "Sign In")}
          </button>
        </form>

        <p className="sr-auth-help">
          {signingUp ? "Already have an account? " : "New to StudyRoom? "}
          <a href={alternateHref}>{signingUp ? "Sign In" : "Sign Up"}</a>
        </p>
      </section>
    </main>
  );
}