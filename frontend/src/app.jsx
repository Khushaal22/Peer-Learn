import { lazy, Suspense, useEffect, useState } from "react";
import AuthPage from "./components/AuthPage.jsx";
import "./app.css";
import "./solo.css";
import { requestRoom } from "./lib/rooms.js";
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

// A shared room, or an invite to one. Both need an account, so the link is
// kept while the visitor signs in or signs up.
const groupPattern = /^room\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const joinPattern = /^join\/([a-f0-9]{20})$/i;
const afterSignInKey = "studyroom:after-sign-in";

function keepForAfterSignIn(hash) {
  try {
    window.sessionStorage.setItem(afterSignInKey, hash);
  } catch { /* without storage the visitor lands in their own room and can open the link again */ }
}

function hasInvite() {
  try {
    return joinPattern.test(window.sessionStorage.getItem(afterSignInKey)?.slice(1) ?? "");
  } catch {
    return false;
  }
}

function takeAfterSignIn() {
  try {
    const hash = window.sessionStorage.getItem(afterSignInKey);
    window.sessionStorage.removeItem(afterSignInKey);
    const page = hash?.slice(1) ?? "";
    return groupPattern.test(page) || joinPattern.test(page) ? hash : null;
  } catch {
    return null;
  }
}

function JoinRoom({ session, code, onJoined }) {
  const [problem, setProblem] = useState("");
  useEffect(() => {
    let stopped = false;
    requestRoom(session, "/join", { method: "POST", body: { code } })
      .then((answer) => {
        if (!stopped) onJoined(answer.room_id);
      })
      .catch((error) => {
        if (!stopped) setProblem(error.status === 404 || error.status === 409 ? error.message : "The room could not be reached. Check your connection and try the link again.");
      });
    return () => {
      stopped = true;
    };
  }, [code]);

  return (
    <main className="au">
      <div className="au-wait" role={problem ? "alert" : "status"}>
        <p>{problem || "Joining the room…"}</p>
        {problem && <p className="au-help"><a href="#home">Go to your own room</a></p>}
      </div>
    </main>
  );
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
  const groupId = groupPattern.exec(route.page ?? "")?.[1].toLowerCase() ?? null;
  const joinCode = joinPattern.exec(route.page ?? "")?.[1].toLowerCase() ?? null;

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
    } else if ((groupId || joinCode) && !session) {
      keepForAfterSignIn(window.location.hash);
      setRoute(replaceRoute(authRoute("sign-in")));
    } else if (inAuth && session) {
      setRoute(replaceRoute(route.returnToSolo ? soloRoute : takeAfterSignIn() ?? homeRoute));
    }
  }, [ready, signingOut, inSolo, inAuth, session, route.returnToSolo, groupId, joinCode]);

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
        invited={hasInvite()}
        signingUp={signingUp}
        alternateHref={authRoute(signingUp ? "sign-in" : "sign-up", route.returnToSolo)}
      />
    );
  }

  if (joinCode) {
    if (!session) return <main className="au" role="status"><p className="au-wait">Checking your session…</p></main>;
    return <JoinRoom key={joinCode} session={session} code={joinCode} onJoined={(id) => setRoute(replaceRoute(`#room/${id}`))} />;
  }

  // Everything else, including old links such as #guest-room, opens the room.
  return (
    <>
      {signOutError && <p className="rm-alert" role="alert">{signOutError}</p>}
      <Suspense fallback={<main className="rm" data-status="loading"><div className="rm-sky" /></main>}>
        <Room
          session={session}
          ready={ready}
          groupId={session ? groupId : null}
          accountName={session ? getAccountName(session.user) : ""}
          signingOut={signingOut}
          onSignOut={signOut}
        />
      </Suspense>
    </>
  );
}
