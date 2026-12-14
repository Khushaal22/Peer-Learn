import { lazy, Suspense, useEffect, useRef, useState } from "react";
import AuthPage from "./components/AuthPage.jsx";
import FocusTimer from "./components/FocusTimer.jsx";
import { defaultPreferences } from "./lib/preferences.js";
import { readStorage } from "./lib/storage.js";
import "./app.css";
import "./solo.css";
import { supabase } from "./lib/supabase.js";
import "./dashboard.css";
import "./auth.css";

const SoloRoom = lazy(() => import("./components/SoloRoom.jsx"));

const homeRoute = "#home";
const guestRoute = "#guest-room";
const soloRoute = "#solo-room";

function authRoute(mode, returnToSolo = false) {
  return `#${mode}${returnToSolo ? "?next=solo-room" : ""}`;
}

function readRoute() {
  const [page, query] = window.location.hash.slice(1).split("?", 2);
  const returnToSolo = new URLSearchParams(query).get("next") === "solo-room";
  return { page, returnToSolo, workspace: new URLSearchParams(query).get("view") };
}

function replaceRoute(hash) {
  window.history.replaceState(window.history.state, "", hash);
  return readRoute();
}

function getAccountName(user) {
  const name = user.user_metadata?.display_name;
  return typeof name === "string" && name.trim() ? name.trim() : "";
}

function Header({ session, ready, signingOut, onSignOut }) {
  const name = session ? getAccountName(session.user) : "";

  return (
    <header className="sr-header">
      <div className="sr-shell sr-nav sr-nav-auth">
        <a className="sr-brand" href={homeRoute}>
          <span className="sr-brand-mark" aria-hidden="true">
            <span />
            <span />
          </span>
          StudyRoom
        </a>

        {session ? (
          <div className="sr-account-controls">
            {name ? (
              <span className="sr-account sr-account-name" title={name}>
                {name}
              </span>
            ) : (
              <span className="sr-account-icon" role="img" aria-label="Your account">
                {(session.user.email?.trim().charAt(0) || "U").toUpperCase()}
              </span>
            )}

            <button
              className="sr-button sr-button-outline"
              type="button"
              onClick={onSignOut}
              disabled={signingOut}
            >
              {signingOut ? "Signing out…" : "Sign Out"}
            </button>
          </div>
        ) : ready ? (
          <a className="sr-button sr-button-outline" href={authRoute("sign-in")}>
            Sign In
          </a>
        ) : (
          <span className="sr-nav-placeholder" aria-hidden="true" />
        )}
      </div>
    </header>
  );
}

function BookIllustration({ room = false }) {
  return (
    <div className={room ? "sr-art sr-room-art" : "sr-art"} aria-hidden="true">
      <div className="sr-art-glow" />
      <div className="sr-orbit sr-orbit-outer" />
      <div className="sr-orbit sr-orbit-inner" />
      <div className="sr-book">
        <span className="sr-book-page" />
        <span className="sr-book-page" />
      </div>
    </div>
  );
}

function Dashboard({ onSoloRoom }) {
  return (
    <main id="home" className="sr-shell sr-dashboard">
      <section className="sr-hero" aria-labelledby="welcome-title">
        <div className="sr-hero-content">
          <h1 id="welcome-title">
            A quiet place
            <br />
            to <em>focus.</em>
          </h1>
          <p>
            Make room for deep work, one study session at a time.
            Settle in and give your attention to what matters.
          </p>

          <div className="sr-actions">
            <button className="sr-button sr-button-primary" type="button" onClick={onSoloRoom}>
              Solo Room <span aria-hidden="true">↗</span>
            </button>
            <a className="sr-button sr-button-secondary" href="#guest-room">
              Start Study <span aria-hidden="true">→</span>
            </a>
          </div>

          <p className="sr-hero-note">Start Study opens a guest room instantly.</p>
        </div>

        <BookIllustration />
      </section>

      <section id="about" className="sr-about" aria-labelledby="about-title">
        <h2 id="about-title">About StudyRoom</h2>
        <p>
          StudyRoom is a distraction-free space for individual study. Open a room,
          settle into your work, and build a more focused study routine at your own pace.
        </p>
      </section>
    </main>
  );
}

function GuestStudySpace() {
  const title = useRef(null);
  const [preferences] = useState(() => ({
    ...defaultPreferences,
    ...readStorage("studyroom:guest:preferences", {}),
  }));

  useEffect(() => {
    title.current?.focus();
  }, []);

  return (
    <main className="sr-shell sr-dashboard">
      <section className="sr-hero sr-room sr-guest-room" aria-labelledby="room-title">
        <div className="sr-hero-content">
          <h1 id="room-title" ref={title} tabIndex={-1}>Guest study room</h1>
          <div className="desk sr-guest-desk" data-theme={preferences.theme}>
            <FocusTimer
              preferences={preferences}
              storageKey="studyroom:guest:timer"
              session={null}
              startImmediately
              collapseStudy
            />
          </div>
          <a className="sr-button sr-button-secondary" href={homeRoute}>
            <span aria-hidden="true">←</span> Back to Home
          </a>
        </div>

        <BookIllustration room />
      </section>
    </main>
  );
}

export default function App() {
  const [route, setRoute] = useState(readRoute);
  const [session, setSession] = useState(null);
  const [ready, setReady] = useState(!supabase);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState("");
  const inSolo = route.page === "solo-room";
  const inGuest = route.page === "guest-room";
  const inAuth = route.page === "sign-in" || route.page === "sign-up";

  useEffect(() => {
    function handleNavigation() {
      setRoute(readRoute());
    }

    window.addEventListener("hashchange", handleNavigation);
    return () => window.removeEventListener("hashchange", handleNavigation);
  }, []);

  useEffect(() => {
    if (!supabase) return;

    const { data } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      setReady(true);
    });

    return () => data.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!ready || signingOut) return;

    if (inSolo && !session) {
      setRoute(replaceRoute(authRoute("sign-in", true)));
    } else if (inAuth && session) {
      setRoute(replaceRoute(route.returnToSolo ? soloRoute : homeRoute));
    }
  }, [ready, signingOut, inSolo, inAuth, session, route.returnToSolo]);

  useEffect(() => {
    if (route.page === "about") {
      document.getElementById("about")?.scrollIntoView();
    } else {
      window.scrollTo(0, 0);
    }
  }, [route.page]);

  function openSoloRoom() {
    window.location.hash = soloRoute;
  }

  async function signOut() {
    if (!supabase || signingOut) return;

    setSigningOut(true);
    setSignOutError("");

    try {
      const { error } = await supabase.auth.signOut({ scope: "local" });
      if (error) throw error;

      setRoute(replaceRoute(homeRoute));
      setSession(null);
    } catch {
      setSignOutError("Could not sign out. Try again.");
    } finally {
      setSigningOut(false);
    }
  }

  let content = <Dashboard onSoloRoom={openSoloRoom} />;

  if (inGuest) {
    content = <GuestStudySpace />;
  } else if (inSolo && session) {
    return (
      <Suspense fallback={<main className="sr-shell" role="status">Loading Solo Room…</main>}>
        <SoloRoom
          key={session.user.id}
          view={route.workspace}
          session={session}
          accountName={getAccountName(session.user)}
          signingOut={signingOut}
          signOutError={signOutError}
          onSignOut={signOut}
        />
      </Suspense>
    );
  } else if (inAuth && ready && !session) {
    const signingUp = route.page === "sign-up";

    content = (
      <AuthPage
        key={route.page}
        signingUp={signingUp}
        alternateHref={authRoute(
          signingUp ? "sign-in" : "sign-up",
          route.returnToSolo,
        )}
      />
    );
  } else if (inSolo || inAuth) {
    content = (
      <main className="sr-shell sr-dashboard">
        <p role="status">Checking your session…</p>
      </main>
    );
  }

  return (
    <div className="sr-app">
      <Header
        session={session}
        ready={ready}
        signingOut={signingOut}
        onSignOut={signOut}
      />

      {signOutError && (
        <p className="sr-shell sr-auth-error" role="alert">{signOutError}</p>
      )}

      {content}
    </div>
  );
}
