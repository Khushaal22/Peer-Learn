import { readStorage, writeStorage } from "./storage.js";

const guestKey = "studyroom:guest:study";
const emptyStudy = { tasks: [], sessions: [] };
const pageSize = 100;

async function requestStudy(session, path, { method = "GET", body, signal } = {}) {
    const response = await fetch(`/api${path}`, {
        method,
        headers: {
            Authorization: `Bearer ${session.access_token}`,
            ...(body ? { "Content-Type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        signal,
    });

    if (!response.ok) {
        const data = await response.json().catch(() => null);
        const error = new Error(
            data?.error ?? `Study request failed (${response.status}).`,
        );
        error.status = response.status;
        throw error;
    }

    return response.json();
}

async function loadAll(session, path, signal) {
    const rows = [];

    for (let offset = 0; ; offset += pageSize) {
        const page = await requestStudy(
            session,
            `${path}?limit=${pageSize}&offset=${offset}`,
            { signal },
        );
        rows.push(...page);

        if (page.length < pageSize) return rows;
    }
}

export async function loadStudy(session, signal) {
    if (!session) return readStorage(guestKey, emptyStudy);

    const [tasks, sessions] = await Promise.all([
        loadAll(session, "/tasks", signal),
        loadAll(session, "/sessions", signal),
    ]);

    return { tasks, sessions };
}

function saveGuestStudy(study) {
    if (!writeStorage(guestKey, study)) {
        throw new Error("This browser could not save your study data.");
    }
}

export function loadSubjects(session, monday, signal) {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return requestStudy(session, "/sessions/subjects?" + new URLSearchParams({ monday, zone }), { signal });
}

export async function createTask(session, title, subject) {
    if (session) {
        return requestStudy(session, "/tasks", {
            method: "POST",
            body: { title, subject },
        });
    }

    const current = readStorage(guestKey, emptyStudy);
    saveGuestStudy({
        ...current,
        tasks: [
            {
                id: crypto.randomUUID(),
                title,
                is_done: false,
                resume_note: null,
                created_at: new Date().toISOString(),
            },
            ...current.tasks,
        ],
    });
}

export async function renameTask(session, taskId, title, subject) {
    if (session) {
        return requestStudy(session, `/tasks/${taskId}`, {
            method: "PATCH",
            body: { title, subject },
        });
    }

    const current = readStorage(guestKey, emptyStudy);
    saveGuestStudy({
        ...current,
        tasks: current.tasks.map((task) =>
            task.id === taskId ? { ...task, title } : task,
        ),
    });
}

export async function finishSession(session, payload) {
    if (session) {
        return requestStudy(session, "/sessions/finish", {
            method: "POST",
            body: payload,
        });
    }

    const current = readStorage(guestKey, emptyStudy);
    const saved = current.sessions.find((row) => row.id === payload.session_id);
    if (saved) return saved;

    const task = current.tasks.find((row) => row.id === payload.task_id);
    if (!task || task.is_done) {
        const error = new Error(task ? "Task is already done." : "Task not found.");
        error.status = task ? 409 : 404;
        throw error;
    }

    const { session_id, ...details } = payload;
    const row = {
        id: session_id,
        ...details,
        finished_at: new Date().toISOString(),
    };

    saveGuestStudy({
        tasks: current.tasks.map((entry) =>
            entry.id === task.id
                ? {
                    ...entry,
                    is_done: row.outcome === "done",
                    resume_note: row.resume_note,
                }
                : entry,
        ),
        sessions: [row, ...current.sessions],
    });

    return row;
}
