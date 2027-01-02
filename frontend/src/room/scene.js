// The three.js side of the room: loading, camera, hover, and the moving parts.
// Room.jsx decides what things mean; this file only shows them.
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

const base = import.meta.env.BASE_URL;

// What each named mesh in room.glb is, and how it reacts to the pointer.
// scale: growth on hover; move: nudge on hover, in its parent's space (metres);
// open: where it goes while its panel is open; as: react as another object.
export const objects = {
  Clock: { label: "Timer: start or pause", scale: 1.08 },
  ClockScreen: { as: "Clock" },
  ClockButton: { label: "Timer mode", scale: 1.12 },
  Lamp: { label: "Day and night", scale: 1.06 },
  Radio: { label: "Sounds and music", scale: 1.08 },
  RadioNeedle: { as: "Radio" },
  RadioKnobVolume: { label: "Volume: drag up or down", scale: 1.18 },
  RadioKnobTune: { label: "Next station", scale: 1.18 },
  Notebook: { label: "Tasks", scale: 1.07 },
  PencilCup: { label: "Quick note", scale: 1.12 },
  Mug: { label: "Take a break", scale: 1.12 },
  Calendar: { label: "Streak", scale: 1.06 },
  Shelf: { label: "Past sessions", scale: 1.03 },
  Book1: { label: "Past session", move: [0.06, 0, 0], open: { move: [0.13, 0, 0] } },
  Book2: { label: "Past session", move: [0.06, 0, 0], open: { move: [0.13, 0, 0] } },
  Book3: { label: "Past session", move: [0.06, 0, 0], open: { move: [0.13, 0, 0] } },
  Book4: { label: "Past session", move: [0.06, 0, 0], open: { move: [0.13, 0, 0] } },
  Book5: { label: "Past session", move: [0.06, 0, 0], open: { move: [0.13, 0, 0] } },
  Book6: { label: "Past session", move: [0.06, 0, 0], open: { move: [0.13, 0, 0] } },
  Plant: { label: "Progress", scale: 1.08 },
  FloorPlant: { label: "Progress", scale: 1.06 },
  CabinetDrawer3: { label: "Timer settings", move: [0.07, 0, 0], open: { move: [0.3, 0, 0] } },
  CabinetDrawer2: { label: "Sound settings", move: [0.07, 0, 0], open: { move: [0.3, 0, 0] } },
  CabinetDrawer1: { label: "Room settings", move: [0.07, 0, 0], open: { move: [0.3, 0, 0] } },
  Window: { label: "Weather", scale: 1.025 },
  WindowBlind: { label: "Focus mode", scale: 1.04, open: { scaleY: 1 } },
  Chair: { label: "Sit at the desk", scale: 1.05 },
  FairyLights: { label: "Fairy lights", move: [0, -0.03, 0] },
  Poster: { label: "Room colours", scale: 1.06 },
  CatBed: { label: "Studying now", scale: 1.08 },
  Rug: { label: "Whole room view", scale: 1.02 },
  FloorBooks: { label: "About this room", scale: 1.1 },
  Tree: { label: "Tree", scale: 1.04 },
  Signpost: { label: "Account", scale: 1.08 },
};

const BLIND_REST = 0.29; // the blind is modelled fully down; this is its rolled-up height
const TARGET = new THREE.Vector3(-0.1, 0.15, -0.1); // a little low, so the room sits above the footer
const VIEW = new THREE.Vector3(7.5, 5.85, 8.7).normalize(); // direction from the target to the camera
const DESK_TARGET = new THREE.Vector3(0.3, 0.98, -1.25);
const DESK_VIEW = new THREE.Vector3(0.42, 0.4, 1).normalize();
const DESK_DISTANCE = 3.4;
const FOV = 30;
const RADIUS = 4.3; // sphere that holds the island
const RADIUS_NARROW = 3.3; // on upright phones the island may run off the sides so the room stays large
const DIAL = new THREE.Vector3(0.208, 0, -0.978); // direction the radio's needle slides in

const vertexShader = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;
const fragmentShader = `
  uniform sampler2D uDay;
  uniform sampler2D uNight;
  uniform float uMix;
  uniform vec3 uTint;
  varying vec2 vUv;
  void main() {
    vec3 c = mix(texture2D(uDay, vUv).rgb, texture2D(uNight, vUv).rgb, uMix);
    gl_FragColor = vec4(c * uTint, 1.0);
  }`;
// Lettering drawn on a canvas: white pixels take the ink colour, coloured pixels keep their own.
const inkFragmentShader = `
  uniform sampler2D uMap;
  uniform vec3 uInkDay;
  uniform vec3 uInkNight;
  uniform float uMix;
  varying vec2 vUv;
  void main() {
    vec4 t = texture2D(uMap, vUv);
    float coloured = step(0.12, max(t.r, max(t.g, t.b)) - min(t.r, min(t.g, t.b)));
    gl_FragColor = vec4(mix(mix(uInkDay, uInkNight, uMix), t.rgb, coloured), t.a);
  }`;

const font = '"Schibsted Grotesk", system-ui, sans-serif';
const statusDots = { focus: "#4f9a57", break: "#e08a3c", paused: "#9a8f86", idle: "#9a8f86" };

function clip(ctx, text, width) {
  let fitted = text;
  while (fitted.length > 1 && ctx.measureText(fitted).width > width) fitted = `${fitted.slice(0, -2).trimEnd()}…`;
  return fitted;
}

// Name and status; a third, smaller line when the person shows the task they are timing.
function drawSign(ctx, w, h, { name, status, tone, task }) {
  ctx.clearRect(0, 0, w, h);
  ctx.textAlign = "left";
  ctx.fillStyle = "#fff";
  const rows = task
    ? { name: [116, 68, 128], status: [68, 228], dot: [30, 205, 21], task: [58, 340] }
    : { name: [128, 76, 178], status: [88, 322], dot: [34, 292, 26] };
  let size = rows.name[0];
  ctx.font = `700 ${size}px ${font}`;
  while (size > rows.name[1] && ctx.measureText(name).width > w - 16) {
    size -= 4;
    ctx.font = `700 ${size}px ${font}`;
  }
  ctx.fillText(clip(ctx, name, w - 16), 8, rows.name[2]);
  ctx.font = `600 ${rows.status[0]}px ${font}`;
  ctx.fillText(status, rows.dot[0] * 2 + 10, rows.status[1]);
  if (task) {
    ctx.globalAlpha = 0.82;
    ctx.font = `500 ${rows.task[0]}px ${font}`;
    ctx.fillText(clip(ctx, task, w - 16), 8, rows.task[1]);
    ctx.globalAlpha = 1;
  }
  ctx.fillStyle = statusDots[tone] ?? statusDots.idle;
  ctx.beginPath();
  ctx.arc(rows.dot[0], rows.dot[1], rows.dot[2], 0, Math.PI * 2);
  ctx.fill();
}

// A short speech bubble for a reaction: paper, ink, and a tail pointing down at the sign.
function drawBubble(ctx, w, h, text) {
  ctx.clearRect(0, 0, w, h);
  ctx.font = `700 76px ${font}`;
  ctx.textAlign = "center";
  const body = h - 34;
  const width = Math.min(w - 8, Math.max(190, ctx.measureText(text).width + 92));
  const left = (w - width) / 2;
  ctx.fillStyle = "#fffaf0";
  ctx.beginPath();
  ctx.roundRect(left, 4, width, body - 4, 44);
  ctx.moveTo(w / 2 - 26, body - 2);
  ctx.lineTo(w / 2, h - 4);
  ctx.lineTo(w / 2 + 26, body - 2);
  ctx.fill();
  ctx.fillStyle = "#2d2542";
  ctx.fillText(text, w / 2, body / 2 + 29);
}

// Where other people's signposts stand, nearest the path first: [x, z, turn] on the island's rim.
// Six fit without one board hiding another from the opening view.
const MATE_SPOTS = [
  [1.45, 2.3, -0.06], [2.88, -0.2, 0.08], [0.2, 2.46, 0.05], [-1.05, 2.5, -0.09], [2.45, -1.75, 0.04], [-2.15, 1.95, 0.1],
];
const MATE_SCALE = 0.8;
const GROUND = -0.6; // the island's grass
const BUBBLE_MS = 4600;

function drawClock(ctx, w, h, { time, mode }) {
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = "#fff";
  ctx.textAlign = "center";
  ctx.font = `600 38px ${font}`;
  ctx.fillText(String(mode ?? "").toUpperCase().split("").join("\u200a"), w / 2, 52);
  // fixed slots so the digits do not shift as they change
  const chars = String(time ?? "").split("");
  const units = chars.reduce((sum, c) => sum + (c === ":" ? 40 : 86), 0);
  const fit = Math.min(1, (w - 24) / units); // 100 minutes and more need narrower digits
  ctx.font = `700 ${Math.round(156 * fit)}px ${font}`;
  let x = (w - units * fit) / 2;
  for (const c of chars) {
    const step = (c === ":" ? 40 : 86) * fit;
    ctx.fillText(c, x + step / 2, c === ":" ? 200 - 12 * fit : 200);
    x += step;
  }
}

function fitDistance(aspect) {
  const half = THREE.MathUtils.degToRad(FOV / 2);
  const narrow = Math.min(half, Math.atan(Math.tan(half) * aspect));
  return (aspect < 0.8 ? RADIUS_NARROW : RADIUS) / Math.sin(narrow);
}

function glowTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const ctx = c.getContext("2d");
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(0.35, "rgba(255,255,255,0.45)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

// Bulb positions, from the same formula build_diorama.py strings them with (Blender metres, Z up).
function fairyBulbs() {
  const points = [];
  const strings = [
    [[-1.57, 1.56, 2.48], [1.5, 1.56, 2.48], 0.1],
    [[-1.56, 1.54, 2.48], [-1.56, -1.5, 2.48], 0.12],
  ];
  for (const [a, b, sag] of strings) {
    for (let i = 1; i < 12; i++) {
      const t = i / 12;
      const z = a[2] - sag * Math.sin(t * Math.PI) - 0.03 * Math.abs(Math.sin(t * Math.PI * 6)) - 0.045;
      points.push(a[0] + (b[0] - a[0]) * t, z, -(a[1] + (b[1] - a[1]) * t)); // to three.js axes
    }
  }
  return points;
}
const fairyColours = ["#ffd27a", "#ff9eb5", "#9ccbff"];

export function startScene({ canvas, frame, label, reducedMotion, onAct, onVolume, onReady, onError }) {
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  } catch {
    onError();
    return null;
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

  // The graphics card can drop the page (sleep, driver reset, too many tabs).
  const onContextLost = (event) => {
    event.preventDefault(); // lets the browser hand the context back
    onError();
  };
  const onContextRestored = () => {
    state.dirty = true;
    if (state.loaded) onReady();
  };
  canvas.addEventListener("webglcontextlost", onContextLost);
  canvas.addEventListener("webglcontextrestored", onContextRestored);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.3, 120);
  const controls = new OrbitControls(camera, canvas);
  controls.target.copy(TARGET);
  controls.enablePan = false;
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.rotateSpeed = 0.55;
  controls.zoomSpeed = 0.7;
  controls.minAzimuthAngle = 0.16; // stop before either wall turns edge-on and hides the room
  controls.maxAzimuthAngle = Math.PI / 2 - 0.16;
  controls.minPolarAngle = 0.5;
  controls.maxPolarAngle = 1.42;
  controls.minDistance = 2.4;

  const uniforms = {
    uDay: { value: null },
    uNight: { value: null },
    uMix: { value: 0 },
    uTint: { value: new THREE.Color(1, 1, 1) },
  };
  const material = new THREE.ShaderMaterial({ uniforms, vertexShader, fragmentShader });
  const disposables = [material];

  const state = {
    disposed: false,
    dirty: true,
    calm: reducedMotion,
    labels: true,
    night: 0, // crossfade position, 0..1
    nightGoal: 0,
    tint: new THREE.Color(1, 1, 1),
    weather: "clear",
    fairy: "off",
    volume: 0.6,
    station: 0,
    growth: 1,
    rustleUntil: 0,
  };
  const springs = new Map();
  const meshes = [];
  const parts = {}; // named objects from the model
  let hovered = null;
  let pointer = null; // last pointer position awaiting a hit test
  let down = null;
  let knobDrag = null;
  let shownLabel = "";
  let tween = null; // camera move in progress
  let last = performance.now();
  let raf = 0;

  // ----- canvas-lettered planes (signboard, clock) -----
  function inkPlane(size, pixels, inkDay, inkNight, draw) {
    const c = document.createElement("canvas");
    [c.width, c.height] = pixels;
    const texture = new THREE.CanvasTexture(c);
    const planeMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: texture },
        uInkDay: { value: new THREE.Color(inkDay) },
        uInkNight: { value: new THREE.Color(inkNight) },
        uMix: uniforms.uMix, // shared with the room, so the ink changes with the lighting
      },
      vertexShader,
      fragmentShader: inkFragmentShader,
      transparent: true,
      depthWrite: false,
    });
    const geometry = new THREE.PlaneGeometry(...size);
    disposables.push(texture, planeMaterial, geometry);
    let content = null;
    return {
      mesh: new THREE.Mesh(geometry, planeMaterial),
      texture,
      set(next) {
        content = next ?? content;
        if (!content) return;
        draw(c.getContext("2d"), c.width, c.height, content);
        texture.needsUpdate = true;
        state.dirty = true;
      },
    };
  }
  const sign = inkPlane([0.76, 0.42], [760, 420], "#4a3320", "#ffe6bd", drawSign);
  const clock = inkPlane([1, 1], [512, 240], "#c9f5d8", "#173527", drawClock);
  document.fonts?.load(`700 100px ${font}`).then(() => {
    if (state.disposed) return;
    sign.set();
    clock.set();
    for (const mate of mates.values()) mate.sign.set();
  });

  // ----- other people in the room -----
  const mates = new Map(); // person id -> their signpost
  const bubbles = new Set();
  let wanted = []; // the people asked for; drawn once the model is in
  const shadowGeometry = new THREE.CircleGeometry(0.34, 28).rotateX(-Math.PI / 2);
  const shadowMaterial = new THREE.MeshBasicMaterial({ color: 0x2b3a1c, transparent: true, opacity: 0.16, depthWrite: false });
  disposables.push(shadowGeometry, shadowMaterial);

  function makeBubble(holder, height, size = 1) {
    const c = document.createElement("canvas");
    [c.width, c.height] = [640, 200];
    const texture = new THREE.CanvasTexture(c);
    const spriteMaterial = new THREE.SpriteMaterial({ map: texture, transparent: true, opacity: 0, depthTest: false });
    const sprite = new THREE.Sprite(spriteMaterial);
    sprite.center.set(0.5, 0); // grows up from its tail
    sprite.position.set(0, height, 0);
    sprite.renderOrder = 5;
    sprite.visible = false;
    holder.add(sprite);
    const bubble = {
      sprite, at: null, until: 0, shown: 0,
      say(text, at) {
        if (!text || at === bubble.at) return; // already said
        bubble.at = at;
        drawBubble(c.getContext("2d"), c.width, c.height, text);
        texture.needsUpdate = true;
        bubble.shown = performance.now();
        bubble.until = bubble.shown + BUBBLE_MS;
        sprite.visible = true;
        bubbles.add(bubble);
        state.dirty = true;
      },
      dispose() {
        bubbles.delete(bubble);
        holder.remove(sprite);
        texture.dispose();
        spriteMaterial.dispose();
      },
    };
    return bubble;
  }

  function stepBubbles(now) {
    for (const bubble of bubbles) {
      const age = now - bubble.shown;
      const left = bubble.until - now;
      const k = state.calm ? (left > 0 ? 1 : 0) : Math.max(0, Math.min(1, age / 180, left / 220));
      const e = 1 - (1 - k) ** 3;
      bubble.sprite.material.opacity = e;
      bubble.sprite.scale.set(1.28 * size * (0.92 + 0.08 * e), 0.4 * size * (0.92 + 0.08 * e), 1);
      if (left <= 0) {
        bubble.sprite.visible = false;
        bubbles.delete(bubble);
      }
      state.dirty = true;
    }
  }

  function addMate(id) {
    const taken = new Set([...mates.values()].map((mate) => mate.spot));
    const spot = MATE_SPOTS.findIndex((_, index) => !taken.has(index));
    if (spot < 0 || !parts.signpost) return null;
    const [x, z, turn] = MATE_SPOTS[spot];
    const key = `Mate:${id}`;
    const post = parts.signpost.clone(false); // same wood, same baked light
    post.clear(); // this three.js copies a mesh's children even when told not to
    post.name = key;
    post.userData = { mate: key };
    post.position.set(x, parts.signpost.position.y, z);
    post.rotation.y += turn;
    post.scale.setScalar(0.001);
    parts.signpost.parent.add(post);
    meshes.push(post);

    const lettering = inkPlane([0.76, 0.42], [760, 420], "#4a3320", "#ffe6bd", drawSign);
    lettering.texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
    if (parts.signAnchor) {
      const anchor = parts.signAnchor.clone(false);
      anchor.add(lettering.mesh);
      post.add(anchor);
    }
    const shadow = new THREE.Mesh(shadowGeometry, shadowMaterial);
    shadow.position.set(x + 0.1, GROUND + 0.008, z + 0.02);
    shadow.scale.setScalar(0.001);
    parts.signpost.parent.add(shadow);

    const base = parts.signpost.scale.clone().multiplyScalar(MATE_SCALE);
    const spring = {
      name: key, label: "", object: post, scale: 1.08,
      move: new THREE.Vector3(), openMove: new THREE.Vector3(), openScaleY: null, grows: false,
      baseScale: base.clone().multiplyScalar(0.001), basePosition: post.position.clone(),
      t: 0, velocity: 0, target: 0, o: 0, openVelocity: 0, openGoal: 0, stale: true,
    };
    springs.set(key, spring);
    const mate = {
      id, spot, post, shadow, spring, base, sign: lettering,
      bubble: makeBubble(post, 1.72, 0.94 / MATE_SCALE), // nearly as large as your own, so it reads from across the island
      grown: 0, growVelocity: 0, goal: 1,
    };
    mates.set(id, mate);
    return mate;
  }

  function dropMate(mate) {
    if (hovered === mate.spring) setHovered(null);
    springs.delete(mate.spring.name);
    meshes.splice(meshes.indexOf(mate.post), 1);
    mate.bubble.dispose();
    mate.post.parent?.remove(mate.post);
    mate.shadow.parent?.remove(mate.shadow);
    mate.sign.texture.dispose();
    mate.sign.mesh.material.dispose();
    mate.sign.mesh.geometry.dispose();
    mates.delete(mate.id);
    state.dirty = true;
  }

  // Signs rise out of the grass when someone sits down and sink back when they leave.
  function stepMates(dt) {
    for (const mate of mates.values()) {
      if (mate.grown === mate.goal && mate.growVelocity === 0) continue;
      if (state.calm) [mate.grown, mate.growVelocity] = [mate.goal, 0];
      else [mate.grown, mate.growVelocity] = settle(mate.grown, mate.growVelocity, mate.goal, 170, 19, dt);
      const size = Math.max(0.001, mate.grown);
      mate.spring.baseScale.copy(mate.base).multiplyScalar(size);
      mate.spring.stale = true;
      mate.shadow.scale.setScalar(Math.max(0.001, Math.min(1, mate.grown)) * MATE_SCALE);
      if (mate.goal === 0 && mate.grown === 0) dropMate(mate);
      state.dirty = true;
    }
  }

  function syncMates() {
    if (!parts.signpost) return;
    const ids = new Set(wanted.map((person) => person.id));
    for (const mate of mates.values()) if (!ids.has(mate.id)) mate.goal = 0;
    for (const person of wanted) {
      const mate = mates.get(person.id) ?? addMate(person.id);
      if (!mate) continue; // the rim is full; the panel lists everyone
      mate.goal = 1;
      mate.spring.label = `${person.name} · ${person.status}`;
      const drawn = `${person.name}|${person.status}|${person.tone}|${person.task ?? ""}`;
      if (drawn !== mate.drawn) {
        mate.drawn = drawn;
        mate.sign.set({ name: person.name, status: person.status, tone: person.tone, task: person.task });
      }
      if (person.said) mate.bubble.say(person.said.text, person.said.at);
    }
    state.dirty = true;
  }

  // ----- weather -----
  const AREA = 4.6;
  const TOP = 6.2;
  const FLOOR = -0.6;
  function scatter(i, array, stride, y) {
    let x;
    let z;
    do {
      x = (Math.random() * 2 - 1) * AREA;
      z = (Math.random() * 2 - 1) * AREA;
    } while (x > -2 && x < 1.8 && z > -2 && z < 1.8); // not through the room: it has no roof
    array[i * stride] = x;
    array[i * stride + 1] = y ?? FLOOR + Math.random() * (TOP - FLOOR);
    array[i * stride + 2] = z;
  }
  const RAIN = 420;
  const rainPositions = new Float32Array(RAIN * 6);
  const rainHeads = new Float32Array(RAIN * 3);
  for (let i = 0; i < RAIN; i++) scatter(i, rainHeads, 3);
  const rainGeometry = new THREE.BufferGeometry();
  rainGeometry.setAttribute("position", new THREE.BufferAttribute(rainPositions, 3));
  const rainMaterial = new THREE.LineBasicMaterial({ color: "#eef4ff", transparent: true, opacity: 0.55, depthWrite: false });
  const rain = new THREE.LineSegments(rainGeometry, rainMaterial);
  const SNOW = 320;
  const snowPositions = new Float32Array(SNOW * 3);
  const snowSeeds = Float32Array.from({ length: SNOW }, () => Math.random() * 100);
  for (let i = 0; i < SNOW; i++) scatter(i, snowPositions, 3);
  const snowGeometry = new THREE.BufferGeometry();
  snowGeometry.setAttribute("position", new THREE.BufferAttribute(snowPositions, 3));
  const glow = glowTexture();
  const snowMaterial = new THREE.PointsMaterial({ map: glow, color: "#ffffff", size: 0.16, transparent: true, depthWrite: false });
  const snow = new THREE.Points(snowGeometry, snowMaterial);
  rain.visible = snow.visible = false;
  rain.frustumCulled = snow.frustumCulled = false;
  scene.add(rain, snow);
  disposables.push(rainGeometry, rainMaterial, snowGeometry, snowMaterial, glow);

  function stepWeather(dt, now) {
    if (state.weather === "rain") {
      for (let i = 0; i < RAIN; i++) {
        rainHeads[i * 3 + 1] -= 9.5 * dt;
        if (rainHeads[i * 3 + 1] < FLOOR) scatter(i, rainHeads, 3, TOP);
        const x = rainHeads[i * 3];
        const y = rainHeads[i * 3 + 1];
        const z = rainHeads[i * 3 + 2];
        rainPositions.set([x, y, z, x + 0.015, y + 0.24, z], i * 6);
      }
      rainGeometry.attributes.position.needsUpdate = true;
    } else if (state.weather === "snow") {
      for (let i = 0; i < SNOW; i++) {
        snowPositions[i * 3 + 1] -= (0.55 + (snowSeeds[i] % 1) * 0.35) * dt;
        snowPositions[i * 3] += Math.sin(now / 900 + snowSeeds[i]) * 0.12 * dt;
        if (snowPositions[i * 3 + 1] < FLOOR) scatter(i, snowPositions, 3, TOP);
      }
      snowGeometry.attributes.position.needsUpdate = true;
    }
  }

  // ----- fairy light glows -----
  const bulbs = fairyBulbs();
  const fairyGeometry = new THREE.BufferGeometry();
  fairyGeometry.setAttribute("position", new THREE.Float32BufferAttribute(bulbs, 3));
  const fairyColourArray = new Float32Array(bulbs.length);
  fairyGeometry.setAttribute("color", new THREE.BufferAttribute(fairyColourArray, 3));
  const fairyMaterial = new THREE.PointsMaterial({
    map: glow, size: 0.62, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const fairy = new THREE.Points(fairyGeometry, fairyMaterial);
  fairy.visible = false;
  disposables.push(fairyGeometry, fairyMaterial);
  const colour = new THREE.Color();
  function paintFairy(now) {
    const count = bulbs.length / 3;
    for (let i = 0; i < count; i++) {
      if (state.fairy === "party") colour.setHSL((now / 5000 + i / count) % 1, 0.85, 0.6);
      else colour.set(fairyColours[i % 3]);
      colour.toArray(fairyColourArray, i * 3);
    }
    fairyGeometry.attributes.color.needsUpdate = true;
  }

  // ----- sizing and camera -----
  function resize() {
    const { clientWidth: w, clientHeight: h } = frame;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    const fit = fitDistance(camera.aspect);
    controls.maxDistance = fit * 1.15;
    if (!resize.done) {
      camera.position.copy(TARGET).addScaledVector(VIEW, fit);
      resize.done = true;
    }
    state.dirty = true;
  }
  const observer = new ResizeObserver(resize);
  observer.observe(frame);
  resize();

  function view(name) {
    const desk = name === "desk";
    const toTarget = desk ? DESK_TARGET : TARGET;
    const toPosition = toTarget.clone().addScaledVector(desk ? DESK_VIEW : VIEW, desk ? DESK_DISTANCE : fitDistance(camera.aspect));
    if (parts.chair) parts.chair.visible = !desk; // you are sitting in it, so it is out of the way
    if (state.calm) {
      camera.position.copy(toPosition);
      controls.target.copy(toTarget);
      controls.update();
      state.dirty = true;
      return;
    }
    controls.enabled = false;
    tween = {
      start: performance.now(),
      fromPosition: camera.position.clone(),
      fromTarget: controls.target.clone(),
      toPosition,
      toTarget: toTarget.clone(),
    };
  }

  // ----- pointer -----
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();

  function pick(at) {
    const rect = canvas.getBoundingClientRect();
    ndc.set(((at.x - rect.left) / rect.width) * 2 - 1, -((at.y - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    const hit = raycaster.intersectObjects(meshes, false)[0];
    if (!hit) return null;
    const entry = objects[hit.object.name];
    const name = hit.object.userData.mate ?? entry?.as ?? (entry ? hit.object.name : null);
    return name && springs.get(name);
  }

  function setHovered(next, at) {
    if (next !== hovered) {
      if (hovered) hovered.target = 0;
      hovered = next;
      if (hovered) hovered.target = 1;
      canvas.style.cursor = hovered ? "pointer" : "";
      label.textContent = hovered ? hovered.label : "";
      shownLabel = label.textContent;
      label.dataset.show = hovered && state.labels ? "true" : "false";
      state.dirty = true;
    }
    if (hovered && hovered.label !== shownLabel) label.textContent = shownLabel = hovered.label;
    if (hovered && at) {
      const x = Math.min(at.x + 14, frame.clientWidth - label.offsetWidth - 8); // stay inside the right edge
      label.style.transform = `translate(${x}px, ${at.y + 18}px)`;
    }
  }

  function onPointerMove(event) {
    if (knobDrag) {
      knobDrag.moved ||= Math.abs(event.clientY - knobDrag.y) > 4;
      if (knobDrag.moved) onVolume(THREE.MathUtils.clamp(knobDrag.volume + (knobDrag.y - event.clientY) / 140, 0, 1));
      return;
    }
    if (event.pointerType === "touch" || down) return;
    pointer = { x: event.clientX, y: event.clientY };
    state.dirty = true;
  }
  // Runs before OrbitControls sees the press, so a press on the volume knob turns the knob, not the room.
  function onPointerDown(event) {
    down = { x: event.clientX, y: event.clientY };
    const spring = pick(down);
    if (spring?.name === "RadioKnobVolume") {
      knobDrag = { y: event.clientY, volume: state.volume, moved: false };
      try {
        canvas.setPointerCapture(event.pointerId);
      } catch { /* the pointer is already gone */ }
      event.stopImmediatePropagation();
    }
    setHovered(null);
  }
  function onPointerUp(event) {
    const start = down;
    const drag = knobDrag;
    down = null;
    knobDrag = null;
    if (drag?.moved) return;
    if (!start || Math.hypot(event.clientX - start.x, event.clientY - start.y) > 6) return;
    const spring = pick({ x: event.clientX, y: event.clientY });
    if (!spring) return;
    if (!state.calm) spring.velocity += 9; // a tap gives a little jump
    state.dirty = true;
    onAct(spring.name);
  }
  function onPointerLeave() {
    pointer = null;
    down = null;
    knobDrag = null;
    setHovered(null);
  }
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerdown", onPointerDown, { capture: true });
  canvas.addEventListener("pointerup", onPointerUp);
  canvas.addEventListener("pointercancel", onPointerLeave);
  canvas.addEventListener("pointerleave", onPointerLeave);

  // ----- frame loop -----
  function settle(value, velocity, goal, stiffness, damping, dt) {
    velocity += (-stiffness * (value - goal) - damping * velocity) * dt;
    value += velocity * dt;
    if (Math.abs(value - goal) < 0.0005 && Math.abs(velocity) < 0.005) return [goal, 0];
    return [value, velocity];
  }

  function tick(now) {
    raf = requestAnimationFrame(tick);
    const dt = Math.min((now - last) / 1000, 0.05);
    last = now;

    if (tween) {
      const k = Math.min((now - tween.start) / 900, 1);
      const e = k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2;
      camera.position.lerpVectors(tween.fromPosition, tween.toPosition, e);
      controls.target.lerpVectors(tween.fromTarget, tween.toTarget, e);
      camera.lookAt(controls.target);
      if (k === 1) {
        tween = null;
        controls.enabled = true;
      }
      state.dirty = true;
    } else if (controls.update()) {
      state.dirty = true;
    }

    if (pointer && !down) {
      setHovered(pick(pointer), pointer);
      pointer = null;
    }

    if (state.night !== state.nightGoal) {
      const step = dt / 0.7;
      state.night = state.nightGoal > state.night ? Math.min(1, state.night + step) : Math.max(0, state.night - step);
      uniforms.uMix.value = state.night * state.night * (3 - 2 * state.night);
      state.dirty = true;
    }
    if (!uniforms.uTint.value.equals(state.tint)) {
      uniforms.uTint.value.lerp(state.tint, Math.min(1, dt * 5));
      if (Math.abs(uniforms.uTint.value.r - state.tint.r) < 0.002) uniforms.uTint.value.copy(state.tint);
      state.dirty = true;
    }

    for (const s of springs.values()) {
      const hoverGoal = state.calm ? 0 : s.target;
      const moving = s.t !== hoverGoal || s.velocity !== 0 || s.o !== s.openGoal || s.openVelocity !== 0 || s.stale;
      if (!moving) continue;
      s.stale = false;
      // hover: slightly underdamped, so it overshoots once; open: critically damped, so drawers do not rattle
      [s.t, s.velocity] = settle(s.t, s.velocity, hoverGoal, 260, 17, dt);
      if (state.calm) [s.o, s.openVelocity] = [s.openGoal, 0];
      else [s.o, s.openVelocity] = settle(s.o, s.openVelocity, s.openGoal, 120, 22, dt);
      const grow = (1 + (s.scale - 1) * s.t) * (s.grows ? state.growth : 1);
      s.object.scale.copy(s.baseScale).multiplyScalar(grow);
      if (s.openScaleY != null) s.object.scale.y *= BLIND_REST + (s.openScaleY - BLIND_REST) * s.o;
      s.object.position.copy(s.basePosition).addScaledVector(s.move, s.t).addScaledVector(s.openMove, s.o);
      state.dirty = true;
    }

    stepMates(dt);
    if (bubbles.size) stepBubbles(now);

    // radio: knobs turn toward their setting, needle slides to the station
    if (parts.volumeKnob) {
      const goal = parts.volumeKnob.userData.rest + (state.volume - 0.5) * 4.4;
      const tuneGoal = parts.tuneKnob.userData.rest + state.station * (Math.PI / 2);
      const needleGoal = -0.1 + state.station * 0.047;
      const ease = state.calm ? 1 : Math.min(1, dt * 12);
      for (const [object, key, to] of [[parts.volumeKnob, "z", goal], [parts.tuneKnob, "z", tuneGoal]]) {
        if (Math.abs(object.rotation[key] - to) > 0.001) {
          object.rotation[key] += (to - object.rotation[key]) * ease;
          state.dirty = true;
        }
      }
      const needle = parts.needle;
      if (Math.abs(needle.userData.offset - needleGoal) > 0.0005) {
        needle.userData.offset += (needleGoal - needle.userData.offset) * ease;
        needle.position.copy(needle.userData.rest).addScaledVector(DIAL, needle.userData.offset);
        state.dirty = true;
      }
    }

    if (parts.tree && now < state.rustleUntil) {
      const left = (state.rustleUntil - now) / 900;
      parts.tree.rotation.z = Math.sin(now / 38) * 0.035 * left;
      state.dirty = true;
    } else if (parts.tree && parts.tree.rotation.z !== 0) {
      parts.tree.rotation.z = 0;
      state.dirty = true;
    }

    if (!state.calm) {
      if (state.weather !== "clear") {
        stepWeather(dt, now);
        state.dirty = true;
      }
      if (state.fairy === "party") {
        paintFairy(now);
        state.dirty = true;
      }
    }

    if (state.dirty) {
      renderer.render(scene, camera);
      state.dirty = false;
    }
  }

  // ----- loading -----
  const textures = new THREE.TextureLoader();
  function texture(file) {
    return textures.loadAsync(`${base}models/${file}`).then((t) => {
      t.flipY = false; // glTF UVs
      t.anisotropy = renderer.capabilities.getMaxAnisotropy();
      disposables.push(t);
      return t;
    });
  }

  Promise.all([new GLTFLoader().loadAsync(`${base}models/room.glb`), texture("room-day.webp"), texture("room-night.webp")])
    .then(([gltf, day, nightTexture]) => {
      if (state.disposed) return;
      uniforms.uDay.value = day;
      uniforms.uNight.value = nightTexture;
      gltf.scene.traverse((o) => {
        if (!o.isMesh) return;
        o.material = material;
        meshes.push(o);
        disposables.push(o.geometry);
        const entry = objects[o.name];
        if (!entry || entry.as) return;
        springs.set(o.name, {
          name: o.name,
          label: entry.label,
          object: o,
          scale: entry.scale ?? 1,
          move: new THREE.Vector3(...(entry.move ?? [0, 0, 0])),
          openMove: new THREE.Vector3(...(entry.open?.move ?? [0, 0, 0])),
          openScaleY: entry.open?.scaleY ?? null,
          grows: o.name === "Plant" || o.name === "FloorPlant",
          baseScale: o.scale.clone(),
          basePosition: o.position.clone(),
          t: 0,
          velocity: 0,
          target: 0,
          o: 0,
          openVelocity: 0,
          openGoal: 0,
          stale: true, // apply once, so the blind starts rolled up and the plants at their size
        });
      });
      scene.add(gltf.scene);

      const find = (name) => gltf.scene.getObjectByName(name);
      parts.tree = find("Tree");
      parts.chair = find("Chair");
      parts.volumeKnob = find("RadioKnobVolume");
      parts.tuneKnob = find("RadioKnobTune");
      parts.needle = find("RadioNeedle");
      if (parts.volumeKnob && parts.tuneKnob && parts.needle) {
        parts.volumeKnob.userData.rest = parts.volumeKnob.rotation.z;
        parts.tuneKnob.userData.rest = parts.tuneKnob.rotation.z;
        parts.needle.userData.rest = parts.needle.position.clone();
        parts.needle.userData.offset = 0;
      } else {
        parts.volumeKnob = null;
      }

      const signAnchor = find("SignText");
      if (signAnchor) {
        sign.texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
        parts.signAnchor = signAnchor.clone(false); // kept bare, as the pattern for other people's signs
        signAnchor.add(sign.mesh); // not in `meshes`: clicks pass through to the sign
        sign.set();
      }
      parts.signpost = find("Signpost");
      if (parts.signpost) {
        parts.ownBubble = makeBubble(parts.signpost, 1.72);
        if (parts.said) parts.ownBubble.say(parts.said.text, parts.said.at);
        syncMates();
      }
      const screen = find("ClockScreen");
      if (screen) {
        // lay the display over the screen's front face (the screen faces +Z)
        screen.geometry.computeBoundingBox();
        const box = screen.geometry.boundingBox;
        clock.texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
        clock.mesh.scale.set((box.max.x - box.min.x) * 0.9, (box.max.y - box.min.y) * 0.84, 1);
        clock.mesh.position.set((box.min.x + box.max.x) / 2, (box.min.y + box.max.y) / 2, box.max.z + 0.004);
        screen.add(clock.mesh);
        clock.set();
      }
      const lights = find("FairyLights");
      if (lights) {
        gltf.scene.add(fairy);
        lights.attach(fairy); // so the glows follow the string when it moves
        paintFairy(0);
      }

      state.dirty = true;
      last = performance.now();
      raf = requestAnimationFrame(tick);
      state.loaded = true;
      onReady();
    })
    .catch(() => {
      if (!state.disposed) onError();
    });

  function setOpen(name, open) {
    const s = springs.get(name);
    if (s) s.openGoal = open ? 1 : 0;
  }

  return {
    objects,
    view,
    setNight(night, instant) {
      state.nightGoal = night ? 1 : 0;
      if (instant) {
        state.night = state.nightGoal;
        uniforms.uMix.value = state.night;
      }
      state.dirty = true;
    },
    setSign: (content) => sign.set(content),
    // Everyone else in a shared room: [{ id, name, status, tone, task, said: { text, at } }]
    setPeople(people) {
      wanted = people;
      syncMates();
    },
    // A reaction of your own, over your own sign.
    sayOwn(said) {
      parts.said = said;
      if (said) parts.ownBubble?.say(said.text, said.at);
    },
    setClock: (content) => clock.set(content),
    setTint(rgb) {
      state.tint.setRGB(...rgb);
      state.dirty = true;
    },
    setWeather(weather) {
      state.weather = weather;
      rain.visible = weather === "rain" && !state.calm;
      snow.visible = weather === "snow" && !state.calm;
      state.dirty = true;
    },
    setFairy(mode) {
      state.fairy = mode;
      fairy.visible = mode !== "off";
      paintFairy(performance.now());
      state.dirty = true;
    },
    setVolume(volume) {
      state.volume = volume;
    },
    setStation(index) {
      state.station = index;
    },
    setGrowth(sessions) {
      state.growth = 1 + Math.min(sessions, 12) * 0.03;
      for (const s of springs.values()) if (s.grows) s.stale = true;
    },
    setOpen,
    // only one of a group (drawers, books) is out at a time
    setOpenOne(prefix, name) {
      for (const key of springs.keys()) if (key.startsWith(prefix)) setOpen(key, key === name);
    },
    setLabels(show) {
      state.labels = show;
      if (!show) label.dataset.show = "false";
    },
    setCalm(calm) {
      state.calm = calm || reducedMotion;
      rain.visible = state.weather === "rain" && !state.calm;
      snow.visible = state.weather === "snow" && !state.calm;
      for (const s of springs.values()) s.stale = true;
      state.dirty = true;
    },
    rustle() {
      if (!state.calm) state.rustleUntil = performance.now() + 900;
    },
    dispose() {
      state.disposed = true;
      cancelAnimationFrame(raf);
      observer.disconnect();
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerdown", onPointerDown, { capture: true });
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("pointercancel", onPointerLeave);
      canvas.removeEventListener("pointerleave", onPointerLeave);
      canvas.removeEventListener("webglcontextlost", onContextLost);
      canvas.removeEventListener("webglcontextrestored", onContextRestored);
      controls.dispose();
      for (const mate of [...mates.values()]) dropMate(mate);
      parts.ownBubble?.dispose();
      for (const item of disposables) item.dispose();
      renderer.dispose();
    },
  };
}
