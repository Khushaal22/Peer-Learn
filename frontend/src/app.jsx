import { useEffect, useState } from "react";
import FocusTimer from "./components/FocusTimer.jsx";
import PreferencesForm from "./components/PreferencesForm.jsx";
import RoomsPanel from "./components/RoomsPanel.jsx";
import { defaultPreferences, requestPreferences } from "./lib/preferences.js";
import { readStorage, writeStorage } from "./lib/storage.js";
import { supabase } from "./lib/supabase.js";
import "./app.css";

const guestPreferencesKey = "studyroom:guest:preferences";

function SignIn() {
  const [message, setMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function signIn(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setSubmitting(true);
    setMessage("");

    try {
      const { error } = await supabase.auth.signInWithPassword({
        email: String(fields.get("email")).trim(),
        password: String(fields.get("password")),
      });

      if (error) {
        setMessage(error.message);
      }
    } catch {
      setMessage("Could not reach Supabase. Try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <details className="panel">
      <summary>Sign in to sync your study data</summary>

      <form className="sign-in" onSubmit={signIn}>
        <label>
          Email
          <input
            name="email"
            type="email"
            autoComplete="username"
            required
          />
        </label>

        <label>
          Password
          <input
            name="password"
            type="password"
            autoComplete="current-password"
            required
          />
        </label>

        <button className="primary" type="submit" disabled={submitting}>
          {submitting ? "Signing in…" : "Sign in"}
        </button>

        {message && <p role="alert">{message}</p>}
      </form>
    </details>
  );
}

function SoloDesk({ session, authReady, signOutMessage, onSignOut }) {
  const [preferences, setPreferences] = useState(() =>
    session
      ? defaultPreferences
      : readStorage(guestPreferencesKey, defaultPreferences),
  );
  const [loading, setLoading] = useState(Boolean(session));
  const [loadError, setLoadError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const userKey = session?.user.id ?? "guest";

  useEffect(() => {
    if (!session) return;

    const controller = new AbortController();

    async function loadPreferences() {
      try {
        const data = await requestPreferences(
          session,
          undefined,
          controller.signal,
        );

        if (!controller.signal.aborted) {
          setPreferences(data);
          setLoadError("");
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          setLoadError(error.message);
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    }

    loadPreferences();
    return () => controller.abort();
  }, [session, attempt]);

  async function savePreferences(nextPreferences) {
    if (session) {
      const saved = await requestPreferences(session, nextPreferences);
      setPreferences(saved);
      return;
    }

    if (!writeStorage(guestPreferencesKey, nextPreferences)) {
      throw new Error("This browser could not save your preferences.");
    }

    setPreferences(nextPreferences);
  }

  function retryLoad() {
    setLoadError("");
    setLoading(true);
    setAttempt((current) => current + 1);
  }

  return (
    <main className="desk" data-theme={preferences.theme}>
      <div className="desk-content">
        <header className="topbar">
          <a className="brand" href="/" aria-label="StudyRoom home">
            <span className="brand-mark" aria-hidden="true">SR</span>
            StudyRoom
          </a>

          {session && (
            <div className="account">
              <span>{session.user.email}</span>
              <button type="button" onClick={onSignOut}>
                Sign out
              </button>
            </div>
          )}
        </header>

        {signOutMessage && <p role="alert">{signOutMessage}</p>}

        <div className="desk-grid">
          <FocusTimer
            preferences={preferences}
            storageKey={`studyroom:${userKey}:timer`}
            session={session}
          />

          <aside className="settings-column" aria-label="Desk settings">
            {loading ? (
              <p className="panel" role="status">
                Loading your preferences…
              </p>
            ) : loadError ? (
              <section className="panel">
                <p role="alert">{loadError}</p>
                <button type="button" onClick={retryLoad}>Retry</button>
              </section>
            ) : (
              <PreferencesForm
                preferences={preferences}
                onSave={savePreferences}
              />
            )}

            {session && <RoomsPanel session={session} />}
            {authReady && !session && supabase && <SignIn />}
          </aside>
        </div>
      </div>
    </main>
  );
}

export default function App() {
  const [session, setSession] = useState(null);
  const [authReady, setAuthReady] = useState(false);
  const [signOutMessage, setSignOutMessage] = useState("");

  useEffect(() => {
    if (!supabase) return;

    const { data } = supabase.auth.onAuthStateChange((event, nextSession) => {
      setSession(nextSession);
      if (event === "INITIAL_SESSION") {
        setAuthReady(true);
      }
    });

    return () => data.subscription.unsubscribe();
  }, []);

  async function signOut() {
    setSignOutMessage("");

    try {
      const { error } = await supabase.auth.signOut();
      if (error) setSignOutMessage(error.message);
    } catch {
      setSignOutMessage("Could not sign out. Try again.");
    }
  }

  return (
    <SoloDesk
      key={session?.user.id ?? "guest"}
      session={session}
      authReady={authReady}
      signOutMessage={signOutMessage}
      onSignOut={signOut}
    />
  );
}