export const defaultPreferences = {
  focus_minutes: 25,
  short_break_minutes: 5,
  long_break_minutes: 15,
  theme: "system",
  sound_enabled: true,
};

export async function requestPreferences(session, preferences, signal) {
  const response = await fetch("/api/preferences", {
    method: preferences ? "PUT" : "GET",
    headers: {
      Authorization: `Bearer ${session.access_token}`,
      ...(preferences ? { "Content-Type": "application/json" } : {}),
    },
    body: preferences ? JSON.stringify(preferences) : undefined,
    signal,
  });

  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(body?.error ?? `Preferences request failed (${response.status}).`);
  }

  return response.json();
}