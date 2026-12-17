import Loading from "./Loading.jsx";
import VantaBackground from "./VantaBackground.jsx";
import { useEffect, useState } from "react";
import { animate } from "../lib/gsap.js";
import { supabase } from "../lib/supabase.js";
import { defaults, sounds } from "../lib/workspace.js";

export const catalog = {
  mountains: "Mountain Sunset",
  anime: "Mount Fuji at Dusk",
  city: "Anime Study Vibe",
  cozy: "Forest Workspace",
  rainy: "Lakeside Study",
  library: "Kashi",
  nature: "Twilight Drive",
};
const sceneId = (id) => Object.hasOwn(catalog, id) ? id : defaults.background;
const formats = {
  "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp",
  "video/mp4": "mp4", "video/webm": "webm",
};
const videoPath = /\.(mp4|webm)$/;
const builtIn = (id, thumbnail = false) => `${import.meta.env.BASE_URL}scenes/${thumbnail ? "thumb-" : ""}${id}.jpg`;
const bucket = () => supabase.storage.from("study-backgrounds");

export function WorkspaceBackground({ value, onError, showClouds }) {
  return (
    <div className="ws-background" aria-hidden="true"
      style={{ "--brightness": value.brightness, "--blur": `${value.blur}px`, "--overlay": value.overlay,
        "--scene-scale": 1 + value.blur * 0.004 }}>
      {showClouds ? (
        <div className="ws-scene visible ws-clouds">
          <VantaBackground scene="soloClouds" className="ws-clouds-canvas" />
        </div>
      ) : <MediaScene value={value} onError={onError} />}
    </div>
  );
}

function MediaScene({ value, onError }) {
  const [past, setPast] = useState(null);
  const [scene, setScene] = useState(null);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [systemReduced, setSystemReduced] = useState(() =>
    window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  const reduced = value.reducedMotion || systemReduced;

  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const changed = () => setSystemReduced(query.matches);
    query.addEventListener("change", changed);
    return () => query.removeEventListener("change", changed);
  }, []);

  useEffect(() => {
    let live = true;
    let refresh;
    function stage(url, video = false) {
      if (live) setScene({ url, video });
    }

    async function resolve() {
      setLoaded(false);
      setFailed(false);
      if (!value.background.startsWith("custom:")) {
        stage(builtIn(sceneId(value.background)));
        return;
      }

      const path = value.background.slice(7);
      if (reduced && videoPath.test(path)) {
        stage(builtIn("mountains"));
        return;
      }
      try {
        const { data, error } = await bucket().createSignedUrl(path, 3600);
        if (!live) return;
        if (error) throw error;
        stage(data.signedUrl, videoPath.test(path));
        refresh = setTimeout(resolve, 3_300_000);
      } catch {
        if (!live) return;
        onError("Your custom background could not be loaded. Showing the default scene.");
        stage(builtIn("mountains"));
      }
    }
    void resolve();
    return () => { live = false; clearTimeout(refresh); };
  }, [value.background, reduced, onError]);

  useEffect(() => {
    if (!loaded || scene?.video || failed) return;
    const hold = setTimeout(() => setPast(scene.url), 720);
    return () => clearTimeout(hold);
  }, [loaded, scene, failed]);

  const fallback = failed || !past ? builtIn("mountains") : past;
  return (
    <>
      <img className="ws-scene visible" src={fallback} alt="" />
      {scene && !failed && (
        scene.video
          ? <video key={scene.url} className={`ws-scene ${loaded ? "visible" : ""}`} src={scene.url}
              autoPlay muted loop playsInline poster={builtIn("mountains")} preload="metadata"
              onPlaying={() => setLoaded(true)} onError={() => setFailed(true)} />
          : <img key={scene.url} className={`ws-scene ${loaded ? "visible" : ""}`} src={scene.url}
              alt="" onLoad={() => setLoaded(true)} onError={() => setFailed(true)} />
      )}
    </>
  );
}

export function Range({ label, min = 0, max = 1, step = 0.01, value, onChange }) {
  const textValue = max <= 1.4 ? `${Math.round(value * 100)}%` : `${value}px`;
  return (
    <label className="ws-range" style={{ "--progress": ((value - min) / (max - min)) * 100 + "%" }}>
      <span>{label} <output>{textValue}</output></span>
      <div className="range-track">
        <input type="range" min={min} max={max} step={step} value={value} aria-label={label}
          onFocus={(event) => animate(event.target.nextElementSibling, { scale: 0.55, y: 8 },
            { scale: 1, y: 0, duration: 0.32, ease: "back.out(2)" })}
          aria-valuetext={textValue} onChange={(event) => onChange(Number(event.target.value))} />
        <b aria-hidden="true">{textValue}</b>
      </div>
    </label>
  );
}

export function BackgroundSettings({ value, update, userId, showClouds, setShowClouds }) {
  const [files, setFiles] = useState([]);
  const [error, setError] = useState("");
  const [working, setWorking] = useState(false);
  const [loading, setLoading] = useState(true);
  function choose(background) {
    setShowClouds?.(false);
    update(() => ({ background }));
  }

  useEffect(() => {
    let live = true;
    async function load() {
      try {
        const { data, error } = await bucket().list(userId, { limit: 100 });
        if (error) throw error;
        const paths = data.filter((file) => file.id).map((file) => `${userId}/${file.name}`);
        const previews = paths.filter((path) => !videoPath.test(path));
        const signed = previews.length ? await bucket().createSignedUrls(previews, 3600) : null;
        const urls = new Map(signed?.data?.filter((file) => file.signedUrl).map((file) => [file.path, file.signedUrl]));
        if (live) setFiles(paths.map((path) => ({ path, url: urls.get(path) })));
      } catch {
        if (live) setError("Could not load uploaded backgrounds.");
      } finally {
        if (live) setLoading(false);
      }
    }
    void load();
    return () => { live = false; };
  }, [userId]);

  async function upload(event) {
    const file = event.target.files[0];
    event.target.value = "";
    if (!file) return;
    const suffix = file.name.split(".").at(-1)?.toLowerCase();
    const contentType = file.type || Object.keys(formats).find((type) =>
      formats[type] === (suffix === "jpeg" ? "jpg" : suffix),
    );
    const extension = formats[contentType];
    if (!extension || file.size > 25 * 1024 * 1024) {
      setError("Choose a JPEG, PNG, WebP, MP4, or WebM file under 25 MB.");
      return;
    }
    const path = `${userId}/${crypto.randomUUID()}.${extension}`;
    setWorking(true);
    setError("");
    try {
      const { error } = await bucket().upload(path, file, { contentType });
      if (error) throw error;
      const preview = videoPath.test(path) ? null : await bucket().createSignedUrl(path, 3600);
      setFiles((current) => [...current, { path, url: preview?.data?.signedUrl }]);
      choose(`custom:${path}`);
    } catch (failure) {
      setError(failure.message === "Bucket not found"
        ? "The private background bucket is missing. Apply the local Supabase migrations and retry."
        : `Could not upload that background. ${failure.message}`);
    } finally {
      setWorking(false);
    }
  }

  async function remove(path) {
    setWorking(true);
    setError("");
    try {
      const { error } = await bucket().remove([path]);
      if (error) throw error;
      setFiles((current) => current.filter((item) => item.path !== path));
      if (value.background === `custom:${path}`) {
        setShowClouds?.(true);
        update(() => ({ background: defaults.background }));
      }
    } catch {
      setError("Could not remove that background.");
    } finally {
      setWorking(false);
    }
  }

  return (
    <div className="ws-form">
      <div className="ws-gallery">
        {Object.entries(catalog).map(([id, label]) => (
          <button key={id} type="button"
            aria-pressed={!showClouds && !value.background.startsWith("custom:") && sceneId(value.background) === id}
            onClick={() => choose(id)}>
            <img loading="lazy" src={builtIn(id, true)} alt="" />
            {label}
          </button>
        ))}
      </div>
      <label>Upload a private image or video
        <input type="file" accept={Object.keys(formats).join(",")} disabled={working} onChange={upload} />
      </label>
      {loading && <Loading>Loading uploads…</Loading>}
      {error && <p role="alert">{error}</p>}
      {files.length > 0 && <div className="ws-gallery">
        {files.map(({ path, url }, index) => (
          <div key={path}>
            <button type="button" disabled={working} aria-pressed={!showClouds && value.background === `custom:${path}`}
              onClick={() => choose(`custom:${path}`)}>
              <img loading="lazy" src={url ?? builtIn("mountains", true)} alt="" />
              {videoPath.test(path) ? "Video" : "Image"} {index + 1}
            </button>
            <button type="button" disabled={working} onClick={() => remove(path)}
              aria-label={`Remove upload ${index + 1}`}>Remove</button>
          </div>
        ))}
      </div>}
      <Range label="Brightness" min={0.4} max={1.4} value={value.brightness}
        onChange={(brightness) => update(() => ({ brightness }))} />
      <Range label="Overlay" max={0.75} value={value.overlay} onChange={(overlay) => update(() => ({ overlay }))} />
      <Range label="Blur" max={16} step={1} value={value.blur} onChange={(blur) => update(() => ({ blur }))} />
      <button type="button" onClick={() => {
        setShowClouds?.(true);
        update(() => ({
          background: defaults.background, brightness: defaults.brightness, overlay: defaults.overlay, blur: defaults.blur,
        }));
      }}>Reset background</button>
    </div>
  );
}

export function AudioSettings({ value, update, audio }) {
  const anyEnabled = Object.values(value.sounds).some((sound) => sound.enabled);
  function changeSound(id, patch) {
    update((current) => ({
      sounds: { ...current.sounds, [id]: { ...current.sounds[id], ...patch } },
    }));
  }

  function toggleMix() {
    if (audio.playing) {
      void audio.pause();
    } else {
      if (!anyEnabled) changeSound("lofi", { enabled: true });
      void audio.play();
    }
  }

  function toggleSound(id, enabled) {
    changeSound(id, { enabled });
    // Resume Web Audio from the checkbox gesture so autoplay restrictions do not block it.
    if (enabled) void audio.play();
    else if (!Object.entries(value.sounds).some(([key, sound]) => key !== id && sound.enabled)) {
      void audio.pause();
    }
  }
  return (
    <div className="ws-form">
      <div className="study-actions">
        <button type="button" onClick={toggleMix}>
          {audio.playing ? "Pause mix" : "Play mix"}
        </button>
        <button type="button" onClick={audio.stop}>Stop all</button>
        <button type="button" aria-pressed={value.muted} onClick={() => update((current) => ({ muted: !current.muted }))}>
          {value.muted ? "Unmute all" : "Mute all"}
        </button>
      </div>
      {audio.error && <p role="alert">{audio.error}</p>}
      <Range label="Master volume" value={value.master} onChange={(master) => update(() => ({ master }))} />
      {Object.entries(sounds).map(([id, label]) => (
        <div key={id} className="ws-sound">
          <label className="ws-check">
            <input type="checkbox" checked={value.sounds[id].enabled}
              onChange={(event) => toggleSound(id, event.target.checked)} />
            {label}
          </label>
          <Range label={`${label} volume`} value={value.sounds[id].volume}
            onChange={(volume) => changeSound(id, { volume })} />
        </div>
      ))}
    </div>
  );
}
