import { useEffect, useRef, useState } from "react";

const profiles = {
  rain: [1900, 0.8, 0.7],
  thunder: [100, 0.22, 0.9],
  forest: [1450, 0.12, 0.52],
  ocean: [390, 0.14, 0.8],
  cafe: [640, 0.37, 0.43],
  noise: [14000, 0, 0.65],
  fire: [800, 1.7, 0.56],
};

function makeNoise(context, id) {
  const [frequency, speed, level] = profiles[id];
  const length = context.sampleRate * 12;
  const buffer = context.createBuffer(1, length, context.sampleRate);
  const data = buffer.getChannelData(0);
  for (let index = 0; index < length; index++) {
    const time = index / context.sampleRate;
    const envelope = speed ? 0.38 + 0.62 * ((1 + Math.sin(time * speed * 2 * Math.PI)) / 2) ** 3 : 1;
    const crackle = id === "fire" && Math.random() > 0.998 ? 0.7 : 0;
    data[index] = (Math.random() * 2 - 1) * envelope * level + crackle;
  }
  const source = context.createBufferSource();
  const filter = context.createBiquadFilter();
  source.buffer = buffer;
  source.loop = true;
  filter.type = "lowpass";
  filter.frequency.value = frequency;
  source.connect(filter);
  return { source, output: filter };
}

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
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState("");

  function stop() {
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
          track.output.disconnect();
          track.gain.disconnect();
          tracks.delete(id);
        }
      } else if (track) {
        track.gain.gain.setTargetAtTime(volume, context.currentTime, 0.03);
      } else if (playing) {
        const next = id === "lofi" ? makeLofi(context) : makeNoise(context, id);
        next.gain = context.createGain();
        next.gain.gain.value = volume;
        next.output.connect(next.gain).connect(master);
        next.source.start();
        tracks.set(id, next);
      }
    }
  }, [playing, muted, masterVolume, sounds]);

  async function toggle() {
    setError("");
    try {
      if (!engine.current) {
        const context = new AudioContext();
        const master = context.createGain();
        master.connect(context.destination);
        engine.current = { context, master, tracks: new Map() };
      }
      const { context } = engine.current;
      if (playing) await context.suspend();
      else await context.resume();
      setPlaying(!playing);
    } catch {
      setError("Audio playback is unavailable in this browser.");
    }
  }

  return { playing, error, toggle, stop: () => { stop(); setPlaying(false); } };
}
