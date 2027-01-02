// Brand mark and account controls shared by the homepage and the guest room.
export function Mark() {
  return (
    <svg className="hp-mark" width="26" height="26" viewBox="0 0 26 26" aria-hidden="true">
      <rect x="2" y="3" width="22" height="20" rx="3" fill="none" stroke="currentColor" strokeWidth="2" />
      <path d="M13 3v20M2 13h22" stroke="currentColor" strokeWidth="2" />
      <rect x="4" y="5" width="7" height="6" fill="#a8c69f" />
    </svg>
  );
}

export function Account({ session, ready, name, signingOut, onSignOut }) {
  if (session) {
    return (
      <>
        <span className="hp-name" title={name || session.user.email}>{name || session.user.email}</span>
        <button className="hp-link" type="button" onClick={onSignOut} disabled={signingOut}>
          {signingOut ? "Signing out…" : "Sign out"}
        </button>
      </>
    );
  }
  if (!ready) return <span className="hp-link-placeholder" aria-hidden="true" />;
  return <a className="hp-link" href="#sign-in">Sign in</a>;
}
