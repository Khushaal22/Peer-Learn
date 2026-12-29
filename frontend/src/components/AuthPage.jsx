import { useEffect, useRef, useState } from "react";
import { supabase } from "../lib/supabase.js";
import { readStorage } from "../lib/storage.js";
import { Mark } from "./SiteChrome.jsx";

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

export default function AuthPage({ signingUp, alternateHref, waiting = false, invited = false }) {
  const title = useRef(null);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [statusMessage, setStatusMessage] = useState("");

  // Match the lighting the person left the room in.
  const [night] = useState(() => readStorage("studyroom:room:state", {})?.night === true);

  useEffect(() => {
    if (!waiting) title.current?.focus();
  }, [waiting]);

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
    <main className="au" data-night={night}>
      <a className="au-brand" href="#home">
        <Mark />
        StudyRoom
      </a>

      <div className="au-body">
        <img
          className="au-art"
          src={night ? "/art/room-night.jpg" : "/art/room-day.jpg"}
          alt=""
          width="1200"
          height="900"
        />

        {waiting ? (
          <p className="au-wait" role="status">Checking your session…</p>
        ) : (
          <section className="au-card" aria-labelledby="auth-title">
            <h1 id="auth-title" ref={title} tabIndex={-1}>
              {signingUp ? "Create your account" : "Welcome back"}
            </h1>
            <p className="au-lead">
              {invited
                ? `You were invited to a study room. ${signingUp ? "Create an account" : "Sign in"} and you go straight in.`
                : signingUp
                  ? "Your tasks, streak and room settings follow you to any browser."
                  : "Sign in to pick up your tasks and streak where you left them."}
            </p>

            <form className="au-form" onSubmit={submit} noValidate={false}>
              {signingUp && (
                <label>
                  Name
                  <input name="name" autoComplete="name" maxLength={maxNameLength} required />
                </label>
              )}

              <label>
                Email
                <input name="email" type="email" autoComplete="username" spellCheck={false} required />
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
                <p id="password-help" className="au-help">
                  Use at least {minimumPasswordLength} characters.
                </p>
              )}

              {errorMessage && <p className="au-error" role="alert">{errorMessage}</p>}
              {statusMessage && <p className="au-help" role="status">{statusMessage}</p>}

              <button className="au-submit" type="submit" disabled={busy}>
                {signingUp
                  ? (busy ? "Creating account…" : "Create account")
                  : (busy ? "Signing in…" : "Sign in")}
              </button>
            </form>

            <p className="au-help">
              {signingUp ? "Already have an account? " : "New to StudyRoom? "}
              <a href={alternateHref}>{signingUp ? "Sign in" : "Create an account"}</a>
            </p>
            <p className="au-help">
              <a href="#home">Back to the room</a>. You can study without an account.
            </p>
          </section>
        )}
      </div>
    </main>
  );
}
