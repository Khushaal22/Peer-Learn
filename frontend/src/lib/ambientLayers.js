const tau = 2 * Math.PI;
const loopSeconds = 16;

function soundScene(id) {
  switch (id) {
    case "rain":
      return ({ white, soft, time }) => 0.23 * (white - soft) + 0.34 * soft
        + 0.09 * Math.exp(-100 * (time % 0.137)) * Math.sin(tau * 2100 * time);
    case "thunder":
      return ({ time, bass }) => {
        const distance = (time + 2) % 8;
        const rumble = Math.min(distance / 0.28, 1) * Math.exp(-distance / 1.15);
        return rumble * (1.3 * bass + 0.17 * Math.sin(tau * (39 * time + 0.8 * Math.sin(tau * time / 8))));
      };
    case "forest":
      return ({ time, soft }) => {
        const chirp = (time + 0.4) % 2;
        const call = chirp < 0.38 ? Math.sin(Math.PI * chirp / 0.38) ** 2
          * Math.sin(tau * (1750 * chirp + 1050 * chirp ** 2))
          * (0.55 + 0.45 * Math.cos(tau * 11 * chirp)) : 0;
        return 0.25 * call + 0.2 * soft;
      };
    case "ocean":
      return ({ time, white, soft, bass }) => {
        const tide = (0.5 + 0.5 * Math.sin(tau * time / 8)) ** 2;
        return (0.16 + 0.84 * tide) * (0.65 * soft + 0.75 * bass + tide * 0.11 * white);
      };
    case "cafe":
      return ({ time, soft }) => {
        const murmur = [131, 177, 219, 269].reduce((sum, pitch, index) => {
          const phrase = (0.5 + 0.5 * Math.sin(tau * (time * (index + 3) / 16 + index / 4))) ** 3;
          const syllable = 0.6 + 0.4 * Math.sin(tau * (index + 3) * time);
          const vocal = Math.sin(tau * pitch * time + 2 * Math.sin(tau * (index + 2) * time / 16))
            + 0.32 * Math.sin(tau * pitch * 3 * time);
          return sum + 0.08 * phrase * syllable * vocal;
        }, 0);
        const clink = (time + 0.9) % 4;
        return murmur + 0.16 * soft + 0.18 * Math.exp(-18 * clink) * Math.sin(tau * 2350 * clink);
      };
    case "fire":
      return ({ time, bass, white }) => {
        const pop = Math.min(time % 0.41, (time + 0.53) % 0.97);
        return 0.42 * bass + Math.exp(-85 * pop) * (0.48 * white + 0.17 * Math.sin(tau * 300 * pop));
      };
    case "noise":
      return ({ white }) => 0.32 * white;
    default:
      throw new Error("Unknown ambient sound.");
  }
}

export function fillAmbientLayer(data, sampleRate, id, random = Math.random) {
  const scene = soundScene(id);
  let soft = 0;
  let bass = 0;
  const duration = data.length / sampleRate;
  const rolloff = 1 - Math.exp(-tau * 1350 / sampleRate);
  const lowRolloff = 1 - Math.exp(-tau * 95 / sampleRate);

  for (let index = 0; index < data.length; index++) {
    const time = index / sampleRate;
    const white = random() * 2 - 1;
    soft += rolloff * (white - soft);
    bass += lowRolloff * (white - bass);
    const edge = Math.min(1, time / 0.015, (duration - time) / 0.015);
    data[index] = Math.max(-1, Math.min(1, scene({ time, white, soft, bass }))) * edge;
  }
}

export function createAmbientLayer(context, id) {
  const buffer = context.createBuffer(1, context.sampleRate * loopSeconds, context.sampleRate);
  fillAmbientLayer(buffer.getChannelData(0), context.sampleRate, id);
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.loop = true;
  return { source, output: source };
}
