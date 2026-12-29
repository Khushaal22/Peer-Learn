import { lazy, Suspense, useEffect, useState } from "react";
import AuthPage from "./components/AuthPage.jsx";
import "./app.css";
import "./solo.css";
import { supabase } from "./lib/supabase.js";
import "./dashboard.css";
import "./auth.css";
import "./room.css";

const SoloRoom = lazy(() => import("./components/SoloRoom.jsx"));
const Room = lazy(() => import("./components/Room.jsx"));

const homeRoute = "#home";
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

export default function App() {
  const [route, setRoute] = useState(readRoute);
  const [session, setSession] = useState(null);
  const [ready, setReady] = useState(!supabase);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState("");
  const inSolo = route.page === "solo-room";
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

  if (inSolo && session) {
    return (
      <Suspense fallback={<main className="au" role="status"><p className="au-wait">Loading Solo Room…</p></main>}>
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
  }

  if (inSolo || inAuth) {
    const signingUp = route.page === "sign-up";
    return (
      <AuthPage
        key={route.page}
        waiting={!ready || Boolean(session) || inSolo}
        signingUp={signingUp}
        alternateHref={authRoute(signingUp ? "sign-in" : "sign-up", route.returnToSolo)}
      />
    );
  }

  // Everything else, including old links such as #guest-room, opens the room.
  return (
    <>
      {signOutError && <p className="rm-alert" role="alert">{signOutError}</p>}
      <Suspense fallback={<main className="rm" data-status="loading"><div className="rm-sky" /></main>}>
        <Room
          session={session}
          ready={ready}
          accountName={session ? getAccountName(session.user) : ""}
          signingOut={signingOut}
          onSignOut={signOut}
        />
      </Suspense>
    </>
  );
}
