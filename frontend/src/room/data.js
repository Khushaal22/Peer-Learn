// Shapes and saved state for the 3D room. useRoomData decides whether they live in the browser or the account.
import { readStorage, writeStorage } from "../lib/storage.js";

export const roomKey = "studyroom:room:state";
export const logKey = "studyroom:room:log";
export const tasksKey = "studyroom:room:tasks";
export const soundsKey = "studyroom:room:sounds";

export const phases = {
  focus_minutes: "Focus",
  short_break_minutes: "Short break",
  long_break_minutes: "Long break",
};
export const phaseOrder = Object.keys(phases);

export const weathers = { clear: "Clear sky", rain: "Rain", snow: "Snow" };
export const fairyModes = { off: "Fairy lights off", on: "Fairy lights on", party: "Fairy lights: colours" };
// tint multiplies the baked colours; sky sets the page behind the island
export const themes = {
  lilac: { name: "Lilac", tint: [1, 1, 1] },
  peach: { name: "Peach", tint: [1.07, 0.97, 0.9] },
  mint: { name: "Mint", tint: [0.93, 1.04, 0.96] },
  sky: { name: "Sky", tint: [0.92, 0.99, 1.08] },
};

// Live lofi streams on YouTube. The player only loads once a station is chosen.
export const stations = [
  { id: "jfKfPfyJRdk", name: "Lofi Girl", note: "beats to relax and study to" },
  { id: "5yx6BWlEVcY", name: "Chillhop Radio", note: "jazzy lofi hip hop" },
  { id: "7NOSDKb0HlU", name: "Chillhop Study", note: "beats to study to" },
  { id: "4xDzrJKXOOY", name: "Synthwave Radio", note: "beats to chill to" },
];

export const defaultRoom = {
  night: false, weather: "clear", fairy: "off", theme: "lilac", labels: true, calm: false, volume: 0.6, station: 0,
};

// Whatever was saved, by an older version or by hand, comes out as a room that works.
export function cleanRoom(saved) {
  const room = { ...defaultRoom };
  const from = saved && typeof saved === "object" ? saved : {};
  for (const key of ["night", "labels", "calm"]) if (typeof from[key] === "boolean") room[key] = from[key];
  if (Object.hasOwn(weathers, from.weather)) room.weather = from.weather;
  if (Object.hasOwn(fairyModes, from.fairy)) room.fairy = from.fairy;
  if (Object.hasOwn(themes, from.theme)) room.theme = from.theme;
  if (Number.isInteger(from.station) && stations[from.station]) room.station = from.station;
  const volume = Number(from.volume);
  if (typeof from.volume !== "boolean" && from.volume !== null && Number.isFinite(volume)) {
    room.volume = Math.min(1, Math.max(0, volume));
  }
  return room;
}

export function loadRoom() {
  return cleanRoom(readStorage(roomKey, {}));
}

export function next(keys, current) {
  return keys[(keys.indexOf(current) + 1) % keys.length];
}

// ----- finished focus sessions -----
export function loadLog() {
  const log = readStorage(logKey, []);
  return Array.isArray(log) ? log : [];
}

export function addToLog(entry) {
  const log = [entry, ...loadLog()].slice(0, 400);
  writeStorage(logKey, log);
  return log;
}

function dayKey(time) {
  const d = new Date(time);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

export function studyStats(log, now = Date.now()) {
  const days = new Set(log.map((entry) => dayKey(entry.at)));
  const day = 86_400_000;
  let streak = 0;
  // a streak survives until the end of the day after the last session
  let cursor = days.has(dayKey(now)) ? now : now - day;
  while (days.has(dayKey(cursor))) {
    streak += 1;
    cursor -= day;
  }
  const today = dayKey(now);
  const weekAgo = now - 7 * day;
  const minutes = (list) => list.reduce((sum, entry) => sum + entry.minutes, 0);
  return {
    streak,
    days,
    sessions: log.length,
    todayMinutes: minutes(log.filter((entry) => dayKey(entry.at) === today)),
    weekMinutes: minutes(log.filter((entry) => entry.at > weekAgo)),
    totalMinutes: minutes(log),
  };
}

export function monthGrid(days, now = Date.now()) {
  const date = new Date(now);
  const year = date.getFullYear();
  const month = date.getMonth();
  const lead = (new Date(year, month, 1).getDay() + 6) % 7; // weeks start on Monday
  const count = new Date(year, month + 1, 0).getDate();
  const cells = Array.from({ length: lead }, () => null);
  for (let d = 1; d <= count; d++) {
    cells.push({ day: d, studied: days.has(`${year}-${month + 1}-${d}`), today: d === date.getDate() });
  }
  return { title: date.toLocaleDateString(undefined, { month: "long", year: "numeric" }), cells };
}

export function minutesText(minutes) {
  const whole = Math.round(minutes);
  if (whole < 60) return `${whole} min`;
  return `${Math.floor(whole / 60)} h ${whole % 60} min`;
}

// ----- tasks and notes -----
export function loadTasks() {
  const saved = readStorage(tasksKey, null);
  return {
    items: Array.isArray(saved?.items) ? saved.items : [],
    notes: Array.isArray(saved?.notes) ? saved.notes : [],
    current: saved?.current ?? null,
  };
}
