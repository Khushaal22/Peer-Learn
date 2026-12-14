import { useState } from "react";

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
            {showTheme && <label>
              Theme
              <select
                value={draft.theme}
                onChange={(event) => setField("theme", event.target.value)}
              >
                <option value="system">System</option>
                <option value="light">Light</option>
                <option value="dark">Dark</option>
              </select>
            </label>}
          </div>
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
