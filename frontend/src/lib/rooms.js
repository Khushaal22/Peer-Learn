const pageSize = 100;

export async function requestRoom(session, path = "", options = {}) {
  const { method = "GET", body, signal } = options;
  const response = await fetch(`/api/rooms${path}`, {
    method,
    signal,
    headers: {
      Authorization: `Bearer ${session.access_token}`,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  if (response.status === 204) return;

  const data = await response.json().catch(() => null);
  if (!response.ok || data === null) {
    const error = new Error(data?.error ?? `Room request failed (${response.status}).`);
    error.status = response.status;
    throw error;
  }

  return data;
}

export async function listRoomRows(session, path, signal) {
  const rows = [];

  for (let offset = 0; ; offset += pageSize) {
    const page = await requestRoom(
      session,
      `${path}?limit=${pageSize}&offset=${offset}`,
      { signal },
    );
    rows.push(...page);

    if (page.length < pageSize) return rows;
  }
}