import { useRef, useState } from "react";
import { Monitor, Moon, Sun } from "lucide-react";
import { animate } from "../lib/gsap.js";

const themes = [["system", "System", Monitor], ["light", "Day", Sun], ["dark", "Night", Moon]];

function ThemePicker({ value, change }) {
  const track = useRef(null);
  return (
    <div>
      <span>Theme</span>
      <div className="theme-track" ref={track} role="group" aria-label="Theme"
        style={{ "--slot": themes.findIndex(([id]) => id === value) }}>
        <span className="theme-pill" aria-hidden="true" />
        {themes.map(([id, label, Icon], index) => (
          <button key={id} type="button" aria-pressed={value === id}
            onClick={(event) => {
              const offset = (themes.findIndex(([key]) => key === value) - index) * 100;
              if (!offset) return;
              change(id);
              animate(track.current.firstElementChild, { xPercent: offset }, { xPercent: 0, duration: 0.35 });
              animate(event.currentTarget.querySelector("svg"), { rotation: -65, scale: 0.5 },
                { rotation: 0, scale: 1, duration: 0.45, ease: "back.out(2)" });
            }}>
            <Icon size={16} aria-hidden="true" />{label}
          </button>
        ))}
      </div>
    </div>
  );
}

const durationFields = [
  { name: "focus_minutes", label: "Focus minutes", max: 180 },
  { name: "short_break_minutes", label: "Short break minutes", max: 60 },
  { name: "long_break_minutes", label: "Long break minutes", max: 60 },
];

export default function PreferencesForm({ preferences, onSave, showTheme = true, disabled = false }) {
  const [draft, setDraft] = useState(preferences);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");

  function setField(name, value) {
    setDraft((current) => ({ ...current, [name]: value }));
    setMessage("");
  }

  async function save(event) {
    event.preventDefault();
    setSaving(true);
    setMessage("");

    try {
      await onSave(draft);
      setMessage("Preferences saved.");
    } catch (error) {
      setMessage(error.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="panel">
      <h2>Timer preferences</h2>
      <form onSubmit={save}>
        <fieldset disabled={saving || disabled}>
          <div className="fields">
            {durationFields.map(({ name, label, max }) => (
              <label key={name}>
                {label}
                <input
                  required
                  type="number"
                  min="1"
                  max={max}
                  step="1"
                  value={draft[name]}
                  onChange={(event) => {
                    const value = event.target.value;
                    setField(name, value === "" ? "" : Number(value));
                  }}
                />
              </label>
            ))}
          </div>
          {showTheme && <ThemePicker value={draft.theme} change={(theme) => setField("theme", theme)} />}
          <label className="checkbox">
            <input
              type="checkbox"
              checked={draft.sound_enabled}
              onChange={(event) => setField("sound_enabled", event.target.checked)}
            />
            Play timer chime
          </label>
          <button className="primary" type="submit">
            {saving ? "Saving…" : "Save preferences"}
          </button>
        </fieldset>
        {message && <p role="status">{message}</p>}
      </form>
    </section>
  );
}
