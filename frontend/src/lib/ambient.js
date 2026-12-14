import { useEffect, useRef, useState } from "react";

import { createAmbientLayer } from "./ambientLayers.js";

function makeLofi(context) {
  const beat = 0.33;
  const seconds = beat * 32;
  const buffer = context.createBuffer(1, Math.round(context.sampleRate * seconds), context.sampleRate);
  const data = buffer.getChannelData(0);
  const chords = [[48, 55, 59, 64], [45, 52, 55, 60], [41, 48, 52, 57], [43, 50, 53, 59]];
  for (let step = 0; step < 32; step++) {
    const note = chords[Math.floor(step / 8)][[0, 2, 1, 3, 2, 1, 3, 1][step % 8]];
    const frequency = 440 * 2 ** ((note - 69) / 12);
    const start = Math.floor(step * beat * context.sampleRate);
    const count = Math.min(data.length - start, Math.floor(beat * 1.8 * context.sampleRate));
    for (let index = 0; index < count; index++) {
      const t = index / context.sampleRate;
      const tone = Math.sin(2 * Math.PI * frequency * t) + 0.22 * Math.sin(4 * Math.PI * frequency * t);
      const gain = Math.min(t / 0.02, 1) * Math.exp(-9 * t);
      data[start + index] += 0.22 * tone * gain;
    }
  }
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.loop = true;
  return { source, output: source };
}

export function useAmbient(preferences) {
  const { muted, master: masterVolume, sounds } = preferences;
  const engine = useRef(null);
  const wantsPlayback = useRef(false);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState("");

  function stop() {
    wantsPlayback.current = false;
    if (!engine.current) return;
    const { context } = engine.current;
    engine.current = null;
    context.close().catch(() => {});
  }

  useEffect(() => stop, []);

  useEffect(() => {
    if (!engine.current) return;
    const { context, master, tracks } = engine.current;
    master.gain.setTargetAtTime(muted ? 0 : masterVolume * 0.65, context.currentTime, 0.03);

    for (const [id, { enabled, volume }] of Object.entries(sounds)) {
      const track = tracks.get(id);
      if (!enabled) {
        if (track) {
          track.source.stop();
          track.source.disconnect();
          if (track.output !== track.source) track.output.disconnect();
          track.gain.disconnect();
          tracks.delete(id);
        }
      } else if (track) {
        track.gain.gain.setTargetAtTime(volume, context.currentTime, 0.03);
      } else if (playing) {
        const next = id === "lofi" ? makeLofi(context) : createAmbientLayer(context, id);
        next.gain = context.createGain();
        next.gain.gain.value = volume;
        next.output.connect(next.gain).connect(master);
        next.source.start();
        tracks.set(id, next);
      }
    }
  }, [playing, muted, masterVolume, sounds]);

  async function setPlayback(shouldPlay) {
    wantsPlayback.current = shouldPlay;
    setError("");
    try {
      if (!engine.current) {
        if (!shouldPlay) return;
        const context = new AudioContext();
        const master = context.createGain();
        master.gain.value = 0;
        master.connect(context.destination);
        engine.current = { context, master, tracks: new Map() };
      }
      const { context } = engine.current;
      if (shouldPlay) await context.resume();
      else await context.suspend();

      if (engine.current?.context === context && wantsPlayback.current === shouldPlay) {
        setPlaying(shouldPlay);
      }
    } catch {
      if (wantsPlayback.current === shouldPlay) {
        setError("Audio playback is unavailable in this browser.");
      }
    }
  }

  return {
    playing, error,
    play: () => setPlayback(true),
    pause: () => setPlayback(false),
    stop: () => { stop(); setPlaying(false); },
  };
}
