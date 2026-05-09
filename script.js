// Punch the Beat: pointer-driven ball physics + procedural Web Audio. Tap punches (evolve sequence); drag + release throws.
const ball = document.getElementById("musicBall");
const ballShell = document.getElementById("ballShell");
const playfield = document.getElementById("playfield");
const punchCountEl = document.getElementById("punchCount");
const vibeTextEl = document.getElementById("vibeText");

// Heuristic thresholds: short/light movement + quick release registers as punch, else throw-from-release
const TAP_MAX_DIST = 14;
const TAP_MAX_MS = 320;
const THROW_VELOCITY_GAIN = 0.9;
const REST_SPEED = 13;
const AIR_DRAG = 0.9885;

// Physics in playfield space; `ballShell` uses translate from (cx, cy); ball stays visually centered inside shell.
const phys = {
  cx: 0,
  cy: 0,
  vx: 0,
  vy: 0,
  grabDx: 0,
  grabDy: 0,
  dragging: false,
  pointerId: null,
  moveSamples: [],
  rafId: 0,
  lastTick: 0,
  atRest: true,
  downTime: 0,
  downClientX: 0,
  downClientY: 0,
  dragExceededTap: false,
};

function getPlayfieldSize() {
  return {
    w: playfield.clientWidth,
    h: playfield.clientHeight,
  };
}

function getBallSize() {
  const w = ball.offsetWidth;
  const h = ball.offsetHeight;
  return {
    w: w || 280,
    h: h || 280,
  };
}

function playfieldPointFromClient(clientX, clientY) {
  const r = playfield.getBoundingClientRect();
  return { x: clientX - r.left, y: clientY - r.top };
}

function clampBallCenter() {
  const { w: sw, h: sh } = getPlayfieldSize();
  const { w: bw, h: bh } = getBallSize();
  const rx = bw / 2;
  const ry = bh / 2;
  phys.cx = clamp(phys.cx, rx, Math.max(rx, sw - rx));
  phys.cy = clamp(phys.cy, ry, Math.max(ry, sh - ry));
}

function applyShellPosition() {
  const { w: bw, h: bh } = getBallSize();
  const left = phys.cx - bw / 2;
  const top = phys.cy - bh / 2;
  ballShell.style.transform = `translate3d(${left}px, ${top}px, 0)`;
}

function layoutBallInPlayfield() {
  const { w, h } = getPlayfieldSize();
  if (w < 8 || h < 8) return;
  phys.cx = w / 2;
  phys.cy = h / 2;
  phys.vx = 0;
  phys.vy = 0;
  phys.atRest = true;
  clampBallCenter();
  applyShellPosition();
}

function refreshIdleAnimation() {
  if (!phys.atRest || phys.dragging) return;
  ball.style.transition = "";
  ball.style.transform = "";
  ball.style.animation = "";
  ball.style.animation = `idle-dance var(--idle-period, 2.4s) ease-in-out infinite`;
  ball.classList.remove("music-ball--airborne");
}

function triggerWallSquish(axis) {
  ball.classList.remove("wall-squish-h", "wall-squish-v");
  void ball.offsetWidth; // reflow so the same-axis class swap can replay keyframes
  ball.classList.add(axis === "h" ? "wall-squish-h" : "wall-squish-v");
  setTimeout(() => {
    ball.classList.remove("wall-squish-h", "wall-squish-v");
  }, 240);
}

function computeThrowVelocity() {
  /* Recent pointer samples → averaged px/sec; jitter keeps long throws slightly irregular */
  const samples = phys.moveSamples;
  if (samples.length < 2) return { vx: 0, vy: 0 };
  const now = performance.now();
  const recent = samples.filter((s) => s.t >= now - 100);
  const seg = recent.length >= 2 ? recent : samples.slice(-6);
  let vx = 0;
  let vy = 0;
  let n = 0;
  for (let i = 1; i < seg.length; i++) {
    const dt = (seg[i].t - seg[i - 1].t) / 1000;
    if (dt < 0.001) continue;
    vx += (seg[i].x - seg[i - 1].x) / dt;
    vy += (seg[i].y - seg[i - 1].y) / dt;
    n++;
  }
  if (n === 0) return { vx: 0, vy: 0 };
  vx = (vx / n) * THROW_VELOCITY_GAIN;
  vy = (vy / n) * THROW_VELOCITY_GAIN;
  vx += (Math.random() - 0.5) * 12;
  vy += (Math.random() - 0.5) * 12;
  return { vx, vy };
}

function tickPhysics(now) {
  if (phys.dragging) {
    phys.rafId = 0;
    return;
  }

  if (!phys.lastTick) {
    phys.lastTick = now;
    phys.rafId = requestAnimationFrame(tickPhysics);
    return;
  }

  let dt = (now - phys.lastTick) / 1000;
  phys.lastTick = now;
  if (dt > 0.064) dt = 0.064;
  if (dt <= 0) {
    phys.rafId = requestAnimationFrame(tickPhysics);
    return;
  }

  const dragFactor = Math.pow(AIR_DRAG, dt * 60);
  phys.vx *= dragFactor;
  phys.vy *= dragFactor;

  const speedBefore = Math.hypot(phys.vx, phys.vy);
  if (speedBefore < 220) {
    const soft = 0.88 + (speedBefore / 220) * 0.11;
    phys.vx *= soft;
    phys.vy *= soft;
  }

  phys.cx += phys.vx * dt;
  phys.cy += phys.vy * dt;

  const { w: sw, h: sh } = getPlayfieldSize();
  const { w: bw, h: bh } = getBallSize();
  const rx = bw / 2;
  const ry = bh / 2;
  const minCx = rx;
  const maxCx = Math.max(rx, sw - rx);
  const minCy = ry;
  const maxCy = Math.max(ry, sh - ry);

  const restitution = 0.78 + Math.random() * 0.1;

  if (phys.cx < minCx) {
    phys.cx = minCx;
    phys.vx = -phys.vx * restitution;
    triggerWallSquish("h");
  } else if (phys.cx > maxCx) {
    phys.cx = maxCx;
    phys.vx = -phys.vx * restitution;
    triggerWallSquish("h");
  }

  if (phys.cy < minCy) {
    phys.cy = minCy;
    phys.vy = -phys.vy * restitution;
    triggerWallSquish("v");
  } else if (phys.cy > maxCy) {
    phys.cy = maxCy;
    phys.vy = -phys.vy * restitution;
    triggerWallSquish("v");
  }

  clampBallCenter();
  applyShellPosition();

  const speed = Math.hypot(phys.vx, phys.vy);
  if (speed < REST_SPEED) {
    phys.vx = 0;
    phys.vy = 0;
    phys.atRest = true;
    ball.classList.remove("music-ball--airborne");
    phys.rafId = 0;
    phys.lastTick = 0;
    refreshIdleAnimation();
    return;
  }

  phys.rafId = requestAnimationFrame(tickPhysics);
}

function ensurePhysicsLoop() {
  if (!phys.rafId && !phys.dragging) {
    phys.lastTick = 0;
    phys.rafId = requestAnimationFrame(tickPhysics);
  }
}

// Tap gesture: revive audio if needed, advance composition + UI, bootstrap transport once.
function triggerPunchFromEvent(e) {
  startAudio();

  punchCount++;
  punchCountEl.textContent = punchCount;

  const force = getPunchForce(e);

  evolveMusic(force);
  punchVisual(e.clientX, e.clientY, force);

  if (!isPlaying) {
    isPlaying = true;
    scheduleLoop();
  }

  updateDisplay();
}

function onBallPointerDown(e) {
  if (e.button != null && e.button !== 0) return;

  phys.pointerId = e.pointerId;
  phys.dragging = true;
  phys.dragExceededTap = false;
  phys.downTime = performance.now();
  phys.downClientX = e.clientX;
  phys.downClientY = e.clientY;
  phys.moveSamples = [];

  phys.vx = 0;
  phys.vy = 0;
  phys.atRest = true;

  const p = playfieldPointFromClient(e.clientX, e.clientY);
  phys.grabDx = p.x - phys.cx;
  phys.grabDy = p.y - phys.cy;

  try {
    ball.setPointerCapture(e.pointerId);
  } catch (_) {}

  ball.classList.add("music-ball--dragging");
  ball.style.animation = "none";

  if (phys.rafId) {
    cancelAnimationFrame(phys.rafId);
    phys.rafId = 0;
    phys.lastTick = 0;
  }

  ball.classList.remove("music-ball--airborne");

  e.preventDefault();
}

function onBallPointerMove(e) {
  if (!phys.dragging || e.pointerId !== phys.pointerId) return;

  const p = playfieldPointFromClient(e.clientX, e.clientY);
  phys.cx = p.x - phys.grabDx;
  phys.cy = p.y - phys.grabDy;
  clampBallCenter();
  applyShellPosition();

  const t = performance.now();
  phys.moveSamples.push({ x: phys.cx, y: phys.cy, t });
  while (phys.moveSamples.length > 16) phys.moveSamples.shift();

  const moved = Math.hypot(e.clientX - phys.downClientX, e.clientY - phys.downClientY);
  if (moved > TAP_MAX_DIST) phys.dragExceededTap = true;

  e.preventDefault();
}

function endBallPointer(e) {
  if (!phys.dragging || e.pointerId !== phys.pointerId) return;

  try {
    ball.releasePointerCapture(e.pointerId);
  } catch (_) {}

  phys.dragging = false;
  ball.classList.remove("music-ball--dragging");

  const elapsed = performance.now() - phys.downTime;
  const dist = Math.hypot(e.clientX - phys.downClientX, e.clientY - phys.downClientY);
  const isTap = !phys.dragExceededTap && dist < TAP_MAX_DIST && elapsed < TAP_MAX_MS;

  if (isTap) {
    triggerPunchFromEvent(e);
  } else {
    const { vx, vy } = computeThrowVelocity();
    phys.vx = vx;
    phys.vy = vy;
    const speed = Math.hypot(vx, vy);
    if (speed < 24) {
      phys.vx = 0;
      phys.vy = 0;
      phys.atRest = true;
      refreshIdleAnimation();
    } else {
      phys.atRest = false;
      ball.classList.add("music-ball--airborne");
      ball.style.animation = "none";
      ensurePhysicsLoop();
    }
  }

  phys.moveSamples = [];
  phys.pointerId = null;
  e.preventDefault();
}

ball.addEventListener("pointerdown", onBallPointerDown);
ball.addEventListener("pointermove", onBallPointerMove);
ball.addEventListener("pointerup", endBallPointer);
ball.addEventListener("pointercancel", endBallPointer);

window.addEventListener(
  "resize",
  () => {
    clampBallCenter();
    applyShellPosition();
  },
  { passive: true }
);

// Audio — oscillators / shared lowpass+delay mix / RNG noise bursts; composition from mutable `state` (no samples or decoded clips).

let audioCtx = null;
let mainGain = null;
let delay = null;
let delayGain = null;
let filter = null;

let isPlaying = false;
let step = 0;
let punchCount = 0;
let squishTimer = null;
let idleRestoreTimer = null;
let punchMouthTimer = null;

// Scale degrees per vibe = semitone offsets from C at `degreeToFrequency` time.
const scales = {
  disco: { notes: [0, 2, 4, 5, 7, 9], names: ["C", "D", "E", "F", "G", "A"] },
  dreamy: { notes: [0, 2, 3, 7, 9, 10], names: ["C", "D", "Eb", "G", "A", "Bb"] },
  reggae: { notes: [0, 2, 4, 7, 9], names: ["C", "D", "E", "G", "A"] },
  hiphop: { notes: [0, 3, 5, 7, 10], names: ["C", "Eb", "F", "G", "Bb"] },
  rock: { notes: [0, 3, 5, 6, 7, 10], names: ["C", "Eb", "F", "Gb", "G", "Bb"] },
  arcade: { notes: [0, 2, 4, 7, 11], names: ["C", "D", "E", "G", "B"] },
  liminal: { notes: [0, 1, 5, 7, 8], names: ["C", "Db", "F", "G", "Ab"] },
};

// Base HSL hue per vibe (ball tint); pushed to `:root --hue` in syncVisualClock.
const roomHue = {
  disco: 300,
  dreamy: 210,
  reggae: 155,
  hiphop: 38,
  rock: 8,
  arcade: 185,
  liminal: 268,
};

// Authoring targets (BPM/filter/delay pools, grooves, toggles odds). `applyVibeGravity` pulls runtime state toward this.
const vibeDNA = {
  disco: {
    bpm: [108, 126],
    waveform: ["triangle", "sine"],
    rhythmSeeds: [
      [1, 0, 1, 0, 1, 1, 0, 1],
      [1, 1, 0, 1, 1, 0, 1, 0],
      [1, 0, 0, 1, 1, 0, 1, 1],
    ],
    filter: [1200, 2800],
    delay: [0.08, 0.2],
    bassChance: 0.45,
    harmonyChance: 0.35,
    beatChance: 0.55,
    noiseChance: 0.2,
    description: "disco bounce",
  },
  dreamy: {
    bpm: [78, 104],
    waveform: ["sine", "triangle"],
    rhythmSeeds: [
      [1, 0, 0, 1, 0, 1, 0, 0],
      [1, 0, 1, 0, 0, 0, 1, 0],
      [0, 0, 1, 0, 0, 1, 0, 1],
    ],
    filter: [700, 1900],
    delay: [0.22, 0.42],
    bassChance: 0.2,
    harmonyChance: 0.65,
    beatChance: 0.18,
    noiseChance: 0.18,
    description: "dreamy echo",
  },
  reggae: {
    bpm: [76, 96],
    waveform: ["triangle", "sine"],
    rhythmSeeds: [
      [0, 1, 0, 1, 0, 1, 0, 1],
      [0, 1, 0, 0, 0, 1, 0, 1],
      [0, 0, 1, 0, 1, 0, 1, 0],
    ],
    filter: [850, 2100],
    delay: [0.12, 0.28],
    bassChance: 0.7,
    harmonyChance: 0.35,
    beatChance: 0.5,
    noiseChance: 0.25,
    description: "reggae bounce",
  },
  hiphop: {
    bpm: [82, 102],
    waveform: ["sine", "triangle"],
    rhythmSeeds: [
      [1, 0, 0, 1, 0, 1, 0, 0],
      [1, 0, 1, 0, 0, 1, 0, 0],
      [1, 0, 0, 0, 1, 0, 1, 0],
    ],
    filter: [600, 1600],
    delay: [0.04, 0.16],
    bassChance: 0.75,
    harmonyChance: 0.2,
    beatChance: 0.75,
    noiseChance: 0.45,
    description: "hip-hop pocket",
  },
  rock: {
    bpm: [116, 146],
    waveform: ["square", "triangle"],
    rhythmSeeds: [
      [1, 1, 0, 1, 1, 0, 1, 0],
      [1, 0, 1, 1, 0, 1, 1, 0],
      [1, 0, 0, 1, 1, 0, 0, 1],
    ],
    filter: [1500, 4200],
    delay: [0.04, 0.15],
    bassChance: 0.65,
    harmonyChance: 0.25,
    beatChance: 0.8,
    noiseChance: 0.65,
    description: "fuzzy rock",
  },
  arcade: {
    bpm: [120, 150],
    waveform: ["square", "triangle"],
    rhythmSeeds: [
      [1, 1, 1, 0, 1, 0, 1, 1],
      [1, 0, 1, 1, 1, 0, 0, 1],
      [1, 1, 0, 0, 1, 1, 0, 1],
    ],
    filter: [1800, 5000],
    delay: [0.08, 0.24],
    bassChance: 0.35,
    harmonyChance: 0.45,
    beatChance: 0.55,
    noiseChance: 0.3,
    description: "arcade rush",
  },
  liminal: {
    bpm: [60, 86],
    waveform: ["sine", "triangle"],
    rhythmSeeds: [
      [1, 0, 0, 0, 1, 0, 0, 0],
      [1, 0, 0, 1, 0, 0, 0, 0],
      [1, 0, 0, 0, 0, 1, 0, 0],
    ],
    filter: [450, 1300],
    delay: [0.28, 0.5],
    bassChance: 0.15,
    harmonyChance: 0.75,
    beatChance: 0.1,
    noiseChance: 0.28,
    description: "liminal space",
  },
};

// Mutable loop: phrase & rhythm stepped by the scheduler; punched mutations write here (+ mix / timbre toggles).
const state = {
  vibe: "disco",
  phrase: [0, 2, 4, 2, 3, 1, 0, 2],
  rhythm: [1, 0, 1, 0, 1, 1, 0, 1],
  bass: [0, 0, 3, 0],
  octave: 4,
  bassOn: false,
  harmonyOn: false,
  beatOn: true,
  noiseHitsOn: false,
  waveform: "triangle",
  energy: 0.35,
  density: 0.55,
  hue: roomHue.disco,
  filterCutoff: 1200,
  delayAmount: 0.12,
  bpm: 112,
  mutationDepth: 1,
};

function wrapHue(h) {
  return ((h % 360) + 360) % 360;
}

function effectiveDNA() {
  return vibeDNA[state.vibe];
}

// Idle ball + glow durations & base scale mirror current BPM/vibe (`--hue` from vibe, energy from synth state).
function syncVisualClock() {
  const beatSec = 60 / state.bpm;
  const barSec = beatSec * 4;
  document.documentElement.style.setProperty("--idle-period", `${(barSec * 0.55).toFixed(3)}s`);
  document.documentElement.style.setProperty("--glow-breathe-period", `${(beatSec * 2).toFixed(3)}s`);
  const eb = 0.88 + state.energy * 0.16;
  document.documentElement.style.setProperty("--energy-base", eb.toFixed(3));
  document.documentElement.style.setProperty("--hue", String(Math.round(roomHue[state.vibe])));
}

// One-time graph: voiced path is filter → dry mainGain ∥ wet delay → destination; kicks/clicks/noise often bypass filter (see below).
function startAudio() {
  if (audioCtx) {
    if (audioCtx.state === "suspended") audioCtx.resume();
    return;
  }

  audioCtx = new (window.AudioContext || window.webkitAudioContext)();

  mainGain = audioCtx.createGain();
  mainGain.gain.value = 0.6;

  filter = audioCtx.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.value = state.filterCutoff;
  filter.Q.value = 1.1;

  delay = audioCtx.createDelay();
  delay.delayTime.value = 0.22;

  delayGain = audioCtx.createGain();
  delayGain.gain.value = state.delayAmount;

  filter.connect(mainGain);
  mainGain.connect(audioCtx.destination);

  filter.connect(delay);
  delay.connect(delayGain);
  delayGain.connect(audioCtx.destination);
  syncVisualClock();
}

// Clock at half-beats (`stepTime`); each tick advances melodic `step` and may fire percussion on same subdivisions.
function scheduleLoop() {
  const secondsPerBeat = 60 / state.bpm;
  const stepTime = secondsPerBeat / 2;

  syncVisualClock();

  playCurrentStep(audioCtx.currentTime);

  step = (step + 1) % state.phrase.length;

  setTimeout(scheduleLoop, stepTime * 1000);
}

function playCurrentStep(time) {
  // Lead gates on rhythm mask + stochastic density; `step` aligns melody with playBeat subdivisions.
  const voice = state.vibe;
  const scaleData = scales[state.vibe];
  const degree = state.phrase[step % state.phrase.length];
  const rhythmHit = state.rhythm[step % state.rhythm.length] === 1;
  const densityGate = rhythmHit && Math.random() < 0.18 + state.density * 0.82;
  const shouldPlayLead = densityGate;

  if (shouldPlayLead) {
    const freq = degreeToFrequency(degree, state.octave);
    playLead(freq, time, degree, voice);
    pulseBall(degree, 0.7, step);
  }

  if (state.bassOn && step % 2 === 0) {
    const bassDegree = state.bass[Math.floor(step / 2) % state.bass.length];
    const bassFreq = degreeToFrequency(bassDegree, 2);
    playBass(bassFreq, time, voice);
  }

  const harmonyRoll = 0.28 + state.density * 0.52;
  if (state.harmonyOn && shouldPlayLead && step % 3 === 0 && Math.random() < harmonyRoll) {
    const harmonyDegree = clamp(degree + randomChoice([1, 2, 3]), 0, scaleData.notes.length - 1);
    const harmonyFreq = degreeToFrequency(harmonyDegree, state.octave + 1);
    playPad(harmonyFreq, time + 0.035, voice);
  }

  if (state.beatOn) {
    playBeat(time, voice);
  }

  if (state.noiseHitsOn && Math.random() < 0.12 + state.density * 0.28) {
    playNoiseHit(time, voice);
  }

  filter.frequency.setTargetAtTime(state.filterCutoff, time, 0.08);
  delayGain.gain.setTargetAtTime(state.delayAmount, time, 0.08);
}

function playLead(freq, time, degree, voice) {
  const duration =
    voice === "dreamy" || voice === "liminal"
      ? 0.24 + state.density * 0.14
      : 0.12 + state.density * 0.06;
  const volume = 0.08 + state.energy * 0.1;

  if (voice === "arcade") {
    playSynthNote(freq, time, duration, volume, "square");
    if (step % 5 === 0) {
      playSynthNote(freq * 2.01, time + 0.012, duration * 0.45, volume * 0.35, "triangle");
    }
    return;
  }

  if (voice === "rock") {
    playSynthNote(freq, time, 0.12, volume * 0.9, "square");
    playSynthNote(freq * 1.005, time, 0.12, volume * 0.45, "triangle");
    return;
  }

  if (voice === "liminal") {
    playSynthNote(freq, time, 0.32, volume * 0.65, "sine");
    playSynthNote(freq * 2, time + 0.04, 0.26, volume * 0.25, "sine");
    return;
  }

  if (voice === "dreamy") {
    playSynthNote(freq, time, duration + 0.08, volume * 0.85, "sine");
    if (Math.random() < 0.35) {
      playSynthNote(freq * 1.5, time + 0.05, duration * 0.6, volume * 0.22, "triangle");
    }
    return;
  }

  if (voice === "hiphop" && Math.random() < 0.55) {
    playSynthNote(freq, time, duration * 0.75, volume * 0.75, "triangle");
    return;
  }

  if (voice === "reggae" && step % 2 === 1) {
    playSynthNote(freq, time, duration * 0.65, volume * 0.7, state.waveform);
    return;
  }

  playSynthNote(freq, time, duration, volume, state.waveform);
}

function playBass(freq, time, voice) {
  const duration = voice === "hiphop" || voice === "reggae" ? 0.34 : 0.22;
  const volume =
    voice === "hiphop"
      ? 0.12 + state.density * 0.12
      : voice === "reggae"
        ? 0.1 + state.density * 0.08
        : 0.11 + state.density * 0.06;

  playSynthNote(freq, time, duration, volume, "sine");

  if (voice === "rock") {
    playSynthNote(freq * 2, time, 0.13, 0.06, "square");
  }

  if (voice === "disco" && step % 4 === 0) {
    playSynthNote(freq * 1.01, time, 0.08, volume * 0.25, "triangle");
  }
}

function playPad(freq, time, voice) {
  const duration = voice === "dreamy" || voice === "liminal" ? 0.55 : 0.22;
  const volume =
    voice === "dreamy" || voice === "liminal"
      ? 0.045 + state.density * 0.03
      : 0.055 + state.density * 0.03;

  playSynthNote(freq, time, duration, volume, "sine");
}

function playBeat(time, voice) {
  if (voice === "disco") {
    if (step % 4 === 0) playKick(time);
    if (step % 4 === 2 && Math.random() < 0.42) playClick(time, 0.026);
    if (step % 8 === 7 && Math.random() < 0.28) playClick(time, 0.019);
  }

  if (voice === "hiphop") {
    if (step % 8 === 0 || step % 8 === 3) playKick(time);
    if (step % 8 === 6 && Math.random() < 0.38) playClick(time, 0.03);
    if (step % 16 === 10 && Math.random() < 0.25) playClick(time, 0.022);
  }

  if (voice === "reggae") {
    if (step % 2 === 1) playClick(time, 0.055);
    if (step % 8 === 0 && Math.random() < 0.28) playKick(time);
  }

  if (voice === "rock") {
    if (step % 2 === 0) playNoiseHit(time, voice);
    if (step % 4 === 1 && Math.random() < 0.35) playClick(time, 0.022);
  }

  if (voice === "arcade") {
    if (step % 3 === 0) playClick(time, 0.045);
    if (step % 4 === 2 && Math.random() < 0.5) playClick(time, 0.035);
    if (step % 7 === 0) playKick(time);
  }

  if (voice === "dreamy") {
    if (step % 7 === 0) playClick(time, 0.016);
    if (step % 9 === 4 && Math.random() < 0.4) playClick(time, 0.012);
  }

  if (voice === "liminal") {
    if (step % 11 === 0 && Math.random() < 0.42) playClick(time, 0.012);
    if (step % 13 === 6 && Math.random() < 0.22) playNoiseHit(time, voice);
  }
}

// Melody / pads / filtered bass ride the shared lowpass (+ audible delay tap from parallel delayGain chain).
function playSynthNote(freq, startTime, duration, volume, waveform) {
  const osc = audioCtx.createOscillator();
  const gain = audioCtx.createGain();

  osc.type = waveform;
  osc.frequency.setValueAtTime(freq, startTime);

  gain.gain.setValueAtTime(0.0001, startTime);
  gain.gain.exponentialRampToValueAtTime(volume, startTime + 0.018);
  gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

  osc.connect(gain);
  gain.connect(filter);

  osc.start(startTime);
  osc.stop(startTime + duration + 0.06);
}

function playKick(time) {
  // Transients omit master filter — sharper than the shared lowpassed synth bus.
  const osc = audioCtx.createOscillator();
  const gain = audioCtx.createGain();

  osc.type = "sine";
  osc.frequency.setValueAtTime(95, time);
  osc.frequency.exponentialRampToValueAtTime(45, time + 0.12);

  gain.gain.setValueAtTime(0.0001, time);
  gain.gain.exponentialRampToValueAtTime(0.22, time + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.16);

  osc.connect(gain);
  gain.connect(audioCtx.destination);

  osc.start(time);
  osc.stop(time + 0.18);
}

function playClick(time, volume) {
  const osc = audioCtx.createOscillator();
  const gain = audioCtx.createGain();

  osc.type = "square";
  osc.frequency.setValueAtTime(1200 + Math.random() * 600, time);

  gain.gain.setValueAtTime(0.0001, time);
  gain.gain.exponentialRampToValueAtTime(volume, time + 0.006);
  gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.045);

  osc.connect(gain);
  gain.connect(audioCtx.destination);

  osc.start(time);
  osc.stop(time + 0.05);
}

// CPU-generated stereo noise chip (RNG fill), not decoded sample data.
function playNoiseHit(time, voice) {
  const bufferSize = audioCtx.sampleRate * 0.08;
  const buffer = audioCtx.createBuffer(1, bufferSize, audioCtx.sampleRate);
  const data = buffer.getChannelData(0);

  for (let i = 0; i < bufferSize; i++) {
    data[i] = (Math.random() * 2 - 1) * (1 - i / bufferSize);
  }

  const noise = audioCtx.createBufferSource();
  const gain = audioCtx.createGain();
  const noiseFilter = audioCtx.createBiquadFilter();

  noise.buffer = buffer;
  noiseFilter.type = "highpass";
  noiseFilter.frequency.value =
    voice === "rock" ? 900 : voice === "dreamy" || voice === "liminal" ? 1200 : 1800;

  gain.gain.setValueAtTime(0.0001, time);
  gain.gain.exponentialRampToValueAtTime(0.055, time + 0.006);
  gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.075);

  noise.connect(noiseFilter);
  noiseFilter.connect(gain);
  gain.connect(audioCtx.destination);

  noise.start(time);
  noise.stop(time + 0.09);
}

// Random mutate ops scale with punch strength, then softly bias mix/tempo/tone toward active vibe presets.
function evolveMusic(force) {
  maybeDriftVibe(force);

  const mutations = [
    mutateOneNote,
    addNote,
    removeNote,
    mutateRhythm,
    replaceRhythmWithVibeSeed,
    rotatePhrase,
    reverseSmallSection,
    mutateBass,
    changeEnergy,
    mutateDensity,
    changeFilter,
    changeDelay,
    maybeToggleBass,
    maybeToggleHarmony,
    maybeToggleBeat,
    maybeToggleNoiseHits,
    maybeChangeWaveform,
    maybeChangeOctave,
    maybeChangeTempo,
  ];

  const mutationCount = force > 0.74 ? randomChoice([2, 3]) : randomChoice([1, 2]);

  for (let i = 0; i < mutationCount; i++) {
    randomChoice(mutations)(force);
  }

  applyVibeGravity(force);
  limitState();
}

function maybeDriftVibe(force) {
  const driftChance = 0.12 + force * 0.14;

  if (Math.random() >= driftChance) return;

  const candidates = Object.keys(vibeDNA).filter((v) => v !== state.vibe);
  if (!candidates.length) return;

  state.vibe = randomChoice(candidates);
}

// Stochastic “home toward genre” after mutations — BPM/filter/delay and toggle odds vs vibeDNA probabilities.
function applyVibeGravity(force) {
  const dna = effectiveDNA();

  state.bpm += (randomBetween(dna.bpm[0], dna.bpm[1]) - state.bpm) * (0.08 + force * 0.04);
  state.filterCutoff += (randomBetween(dna.filter[0], dna.filter[1]) - state.filterCutoff) * 0.16;
  state.delayAmount += (randomBetween(dna.delay[0], dna.delay[1]) - state.delayAmount) * 0.12;

  if (Math.random() < dna.bassChance * 0.18) state.bassOn = true;
  if (Math.random() < (1 - dna.bassChance) * 0.12) state.bassOn = false;

  if (Math.random() < dna.harmonyChance * 0.16) state.harmonyOn = true;
  if (Math.random() < (1 - dna.harmonyChance) * 0.1) state.harmonyOn = false;

  if (Math.random() < dna.beatChance * 0.18) state.beatOn = true;
  if (Math.random() < (1 - dna.beatChance) * 0.12) state.beatOn = false;

  if (Math.random() < dna.noiseChance * 0.16) state.noiseHitsOn = true;
  if (Math.random() < (1 - dna.noiseChance) * 0.14) state.noiseHitsOn = false;

  if (Math.random() < 0.18) {
    state.waveform = randomChoice(dna.waveform);
  }
}

function mutateOneNote() {
  const scaleLength = scales[state.vibe].notes.length;
  const i = randomIndex(state.phrase);

  state.phrase[i] = clamp(
    state.phrase[i] + randomChoice([-2, -1, 1, 2]),
    0,
    scaleLength - 1
  );
}

function addNote() {
  if (state.phrase.length >= 14) return;

  const scaleLength = scales[state.vibe].notes.length;
  const i = randomIndex(state.phrase);
  const newNote = clamp(state.phrase[i] + randomChoice([-1, 0, 1]), 0, scaleLength - 1);

  state.phrase.splice(i, 0, newNote);
  state.rhythm.splice(i, 0, Math.random() < 0.72 ? 1 : 0);
}

function removeNote() {
  if (state.phrase.length <= 4) return;

  const i = randomIndex(state.phrase);
  state.phrase.splice(i, 1);
  state.rhythm.splice(i, 1);
}

function mutateRhythm() {
  const i = randomIndex(state.rhythm);
  state.rhythm[i] = state.rhythm[i] === 1 ? 0 : 1;

  if (!state.rhythm.includes(1)) {
    state.rhythm[randomIndex(state.rhythm)] = 1;
  }
}

function replaceRhythmWithVibeSeed() {
  if (Math.random() > 0.3) return;

  const seed = randomChoice(effectiveDNA().rhythmSeeds);
  state.rhythm = stretchPattern(seed, state.phrase.length);
}

function rotatePhrase() {
  if (Math.random() < 0.5) {
    state.phrase.push(state.phrase.shift());
    state.rhythm.push(state.rhythm.shift());
  } else {
    state.phrase.unshift(state.phrase.pop());
    state.rhythm.unshift(state.rhythm.pop());
  }
}

function reverseSmallSection() {
  if (state.phrase.length < 6) return;

  const start = Math.floor(Math.random() * (state.phrase.length - 3));
  const section = state.phrase.slice(start, start + 3).reverse();
  state.phrase.splice(start, 3, ...section);
}

function mutateBass() {
  const scaleLength = scales[state.vibe].notes.length;

  if (Math.random() < 0.45 && state.bass.length < 6) {
    state.bass.push(clamp(randomChoice(state.phrase), 0, scaleLength - 1));
  } else if (state.bass.length > 3 && Math.random() < 0.35) {
    state.bass.splice(randomIndex(state.bass), 1);
  } else {
    const i = randomIndex(state.bass);
    state.bass[i] = clamp(state.bass[i] + randomChoice([-1, 1]), 0, scaleLength - 1);
  }
}

function changeEnergy(force) {
  state.energy += randomChoice([-1, 1]) * (0.04 + force * 0.08);
}

function mutateDensity(force) {
  state.density += randomChoice([-1, 1]) * (0.05 + force * 0.07);
}

function changeFilter(force) {
  state.filterCutoff += randomChoice([-1, 1]) * (180 + force * 520);
}

function changeDelay(force) {
  state.delayAmount += randomChoice([-1, 1]) * (0.025 + force * 0.045);
}

function maybeToggleBass() {
  if (Math.random() < 0.35) state.bassOn = !state.bassOn;
}

function maybeToggleHarmony() {
  if (Math.random() < 0.32) state.harmonyOn = !state.harmonyOn;
}

function maybeToggleBeat() {
  if (Math.random() < 0.28) state.beatOn = !state.beatOn;
}

function maybeToggleNoiseHits() {
  if (Math.random() < 0.3) state.noiseHitsOn = !state.noiseHitsOn;
}

function maybeChangeWaveform() {
  if (Math.random() < 0.45) {
    state.waveform = randomChoice(effectiveDNA().waveform);
  }
}

function maybeChangeOctave() {
  if (Math.random() < 0.35) {
    state.octave = randomChoice([3, 4, 5]);
  }
}

function maybeChangeTempo() {
  if (Math.random() < 0.5) {
    state.bpm += randomChoice([-10, -6, -4, 4, 6, 10]);
  }
}

// Clamp musical ranges; ensure rhythm spans match phrase; never allow an all-silent rhythm grid.
function limitState() {
  const scaleLength = scales[state.vibe].notes.length;

  state.phrase = state.phrase.map((degree) => clamp(degree, 0, scaleLength - 1));
  state.bass = state.bass.map((degree) => clamp(degree, 0, scaleLength - 1));

  if (state.rhythm.length !== state.phrase.length) {
    state.rhythm = stretchPattern(state.rhythm, state.phrase.length);
  }

  if (!state.rhythm.includes(1)) {
    state.rhythm[randomIndex(state.rhythm)] = 1;
  }

  state.energy = clamp(state.energy, 0.12, 1);
  state.filterCutoff = clamp(state.filterCutoff, 380, 5200);
  state.delayAmount = clamp(state.delayAmount, 0.01, 0.5);
  state.bpm = clamp(state.bpm, 58, 152);
  state.density = clamp(state.density, 0.12, 1);
  state.hue = wrapHue(roomHue[state.vibe] + (Math.random() - 0.5) * 8);
}

// Scale degree + octave → Hz (equal temperament, A4 reference).
function degreeToFrequency(degree, octave) {
  const scaleData = scales[state.vibe];
  const midi = 12 * (octave + 1) + scaleData.notes[degree];
  return 440 * Math.pow(2, (midi - 69) / 12);
}

// Center hits mutate harder (scaled into evolveMusic / animation squash intensity).
function getPunchForce(event) {
  const rect = ball.getBoundingClientRect();
  const centerX = rect.left + rect.width / 2;
  const centerY = rect.top + rect.height / 2;

  const dx = event.clientX - centerX;
  const dy = event.clientY - centerY;
  const distance = Math.sqrt(dx * dx + dy * dy);

  return 0.35 + (1 - Math.min(distance / (rect.width / 2), 1)) * 0.65;
}

function punchVisual(x, y, force) {
  animateSquish(x, y, force);

  // Brief CSS mouth-open (.music-ball--mouth-open); drag/airborne paths use other modifiers.
  clearTimeout(punchMouthTimer);
  ball.classList.add("music-ball--mouth-open");
  punchMouthTimer = setTimeout(() => {
    ball.classList.remove("music-ball--mouth-open");
    punchMouthTimer = null;
  }, 680);

  document.documentElement.style.setProperty("--hue", String(Math.round(roomHue[state.vibe])));
  document.documentElement.style.setProperty("--glow", `${36 + state.energy * 52 + force * 48}px`);

  createSparkles(x, y, force);
}

function animateSquish(x, y, force) {
  clearTimeout(squishTimer);
  clearTimeout(idleRestoreTimer);

  const rect = ball.getBoundingClientRect();
  const centerX = rect.left + rect.width / 2;
  const centerY = rect.top + rect.height / 2;

  const dx = (x - centerX) / (rect.width / 2);
  const dy = (y - centerY) / (rect.height / 2);

  const pushX = -dx * force * 28;
  const pushY = -dy * force * 28;
  const rotate = -dx * force * 13;

  const horizontalHit = Math.abs(dx) > Math.abs(dy);

  const squashX = horizontalHit ? 1 - force * 0.2 : 1 + force * 0.18;
  const squashY = horizontalHit ? 1 + force * 0.18 : 1 - force * 0.2;

  ball.style.animation = "none";
  ball.style.transition = "transform 85ms ease-out";

  ball.style.transform = `
    translate(${pushX}px, ${pushY}px)
    scale(${squashX}, ${squashY})
    rotate(${rotate}deg)
  `;

  squishTimer = setTimeout(() => {
    ball.style.transition = "transform 520ms cubic-bezier(0.16, 1.45, 0.34, 1)";
    ball.style.transform = `
      translate(${-pushX * 0.28}px, ${-pushY * 0.28}px)
      scale(${1 + force * 0.05}, ${1 - force * 0.03})
      rotate(${-rotate * 0.35}deg)
    `;
  }, 85);

  idleRestoreTimer = setTimeout(() => {
    ball.style.transition = "";
    ball.style.transform = "";
    refreshIdleAnimation();
  }, 650);
}

function pulseBall(degree, force, rhythmStep) {
  const pulseBoost = 1 + force * 0.05 + degree * 0.007 + state.energy * 0.04;
  // Wide hue sweep per hit: vibe anchor + spread across the wheel (degree/step/octave/energy).
  const hue = wrapHue(
    roomHue[state.vibe] +
      degree * 52 +
      rhythmStep * 41 +
      state.octave * 28 +
      state.energy * 38 +
      state.density * 34
  );

  document.documentElement.style.setProperty("--pulse-scale", pulseBoost.toFixed(4));
  document.documentElement.style.setProperty("--hue", String(Math.round(hue)));

  setTimeout(() => {
    document.documentElement.style.setProperty("--pulse-scale", "1");
  }, 95);
}

function createSparkles(x, y, force) {
  const amount = Math.floor(8 + force * 12);

  for (let i = 0; i < amount; i++) {
    const sparkle = document.createElement("div");
    sparkle.className = "sparkle";

    const angle = Math.random() * Math.PI * 2;
    const distance = 40 + Math.random() * 95 * force;

    sparkle.style.left = `${x}px`;
    sparkle.style.top = `${y}px`;
    sparkle.style.setProperty("--spark-x", `${Math.cos(angle) * distance}px`);
    sparkle.style.setProperty("--spark-y", `${Math.sin(angle) * distance}px`);

    document.body.appendChild(sparkle);
    setTimeout(() => sparkle.remove(), 650);
  }
}

// Status card prose built from vibe tag + qualitative energy + stacked mix toggles.
function updateDisplay() {
  if (!isPlaying) {
    vibeTextEl.textContent = "";
    return;
  }

  const activeLayers = [
    state.bassOn ? "bass" : null,
    state.harmonyOn ? "harmony" : null,
    state.beatOn ? "beat" : null,
    state.noiseHitsOn ? "noise hits" : null,
    state.delayAmount > 0.25 ? "echo" : null,
  ].filter(Boolean);

  const energyWord =
    state.energy < 0.33 ? "soft" :
    state.energy < 0.66 ? "bouncy" :
    "wild";

  vibeTextEl.textContent = `${energyWord} ${vibeDNA[state.vibe].description}${
    activeLayers.length ? " + " + activeLayers.join(" + ") : ""
  }`;
}

// Tile or truncate rhythm rows when phrase length changes from add/remove note mutations.
function stretchPattern(pattern, targetLength) {
  const newPattern = [];

  for (let i = 0; i < targetLength; i++) {
    newPattern.push(pattern[i % pattern.length]);
  }

  return newPattern;
}

function randomIndex(arr) {
  return Math.floor(Math.random() * arr.length);
}

function randomChoice(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

function randomBetween(min, max) {
  return min + Math.random() * (max - min);
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

// Defer first layout until after first paint — playfield dims are nonzero.
requestAnimationFrame(() => {
  layoutBallInPlayfield();
});
updateDisplay();
