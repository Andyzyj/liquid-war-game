'use strict';

// Each cue is a short score of tuned droplets in D. Frequencies rise or fall
// through the attack, leaving a quieter glass-like resonance on the tail.
const TIDE_SCORES = {
  nav: [[0, 415, 585, 0.105, 0.11]],
  target: [[0, 435, 715, 0.085, 0.088]],
  split: [
    [0, 370, 525, 0.13, 0.115, -0.65],
    [0.064, 465, 740, 0.19, 0.105, 0.65],
  ],
  start: [
    [0, 255, 294, 0.27, 0.16],
    [0.09, 395, 440, 0.3, 0.13],
    [0.21, 550, 660, 0.4, 0.115],
  ],
  pump: [
    [0, 300, 440, 0.23, 0.14],
    [0.11, 510, 659, 0.31, 0.135],
    [0.22, 745, 880, 0.32, 0.075],
  ],
  gate: [
    [0, 245, 118, 0.18, 0.18],
    [0.064, 585, 355, 0.12, 0.085],
    [0.15, 176, 220, 0.23, 0.12],
  ],
  win: [
    [0, 286, 294, 0.48, 0.17],
    [0.11, 360, 370, 0.43, 0.15],
    [0.22, 422, 440, 0.43, 0.14],
    [0.39, 564, 587, 0.73, 0.15],
    [0.39, 840, 880, 0.72, 0.07],
  ],
  lose: [
    [0, 360, 349, 0.37, 0.15],
    [0.19, 303, 294, 0.42, 0.15],
    [0.39, 226, 220, 0.61, 0.13],
  ],
  freeze: [[0, 660, 988, 0.20, 0.1], [0.07, 988, 1319, 0.26, 0.09]],
  convert: [[0, 349, 466, 0.12, 0.08], [0.08, 466, 587, 0.15, 0.07]],
  pause: [
    [0, 485, 392, 0.17, 0.09],
    [0.08, 381, 294, 0.23, 0.085],
  ],
};


function createTideAudio() {
  let context = null;
  let master = null;
  let sea = null;
  let foam = null;
  let droplet = null;
  let enabled = true;
  let active = false;
  let ambience = true;
  let roundOver = false;
  let suspensionTimer = null;
  const voices = new Set();
  const lastCue = new Map();

  function unlock() {
    if (!enabled) return;
    const Audio = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!Audio) return;
    try {
      if (!context) {
        context = new Audio();
        master = context.createGain();
        master.gain.value = active ? 0.72 : 0;
        master.connect(context.destination);
        const harmonics = new Float32Array([0, 1, 0.16, 0.047, 0.018]);
        droplet = context.createPeriodicWave(new Float32Array(harmonics.length), harmonics);
        // Starting a silent buffer in the gesture also opens older iOS audio outputs.
        const primer = context.createBufferSource();
        primer.buffer = context.createBuffer(1, 1, context.sampleRate);
        primer.connect(master);
        primer.onended = () => primer.disconnect();
        primer.start();
      }
      if (context.state !== 'running' && context.resume) {
        const pending = context.resume();
        if (pending)
          pending
            .then(() => {
              if (active && enabled) startSea();
            })
            .catch(() => {});
      }
      if (active) startSea();
    } catch {
      // A denied or unavailable output leaves gameplay touch handling intact.
    }
  }

  function noiseBuffer() {
    if (foam) return foam;
    const size = Math.floor(context.sampleRate * 2);
    foam = context.createBuffer(1, size, context.sampleRate);
    const samples = foam.getChannelData(0);
    let seed = 93465;
    for (let i = 0; i < size; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      samples[i] = seed / 2147483648 - 1;
    }
    return foam;
  }

  function startSea() {
    if (!context || !enabled || !active || !ambience || roundOver || sea) return;
    const at = context.currentTime;
    const bed = context.createGain();
    bed.gain.setValueAtTime(0, at);
    bed.gain.linearRampToValueAtTime(1, at + 1.3);
    bed.connect(master);
    const surf = context.createBufferSource();
    surf.buffer = noiseBuffer();
    surf.loop = true;
    const filter = context.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 480;
    filter.Q.value = 0.68;
    const swell = context.createOscillator();
    swell.frequency.value = 0.126;
    const depth = context.createGain();
    depth.gain.value = 125;
    swell.connect(depth).connect(filter.frequency);
    const hush = context.createGain();
    hush.gain.value = 0.053;
    surf.connect(filter).connect(hush).connect(bed);
    const tone = context.createOscillator();
    tone.frequency.value = 146.83;
    const undertone = context.createGain();
    undertone.gain.value = 0.01;
    tone.connect(undertone).connect(bed);
    const nodes = [surf, filter, swell, depth, hush, tone, undertone, bed];
    surf.onended = () => nodes.forEach((node) => node.disconnect());
    sea = { bed, sources: [surf, swell, tone] };
    sea.sources.forEach((source) => source.start(at));
  }

  function stopSea(fade) {
    if (!sea) return;
    const at = context.currentTime;
    const { bed, sources } = sea;
    sea = null;
    bed.gain.cancelScheduledValues(at);
    bed.gain.setTargetAtTime(0, at, fade / 5);
    sources.forEach((source) => source.stop(at + fade));
  }

  function applyState() {
    clearTimeout(suspensionTimer);
    if (!context) return;
    const at = context.currentTime;
    const audible = active && enabled;
    master.gain.cancelScheduledValues(at);
    master.gain.setTargetAtTime(audible ? 0.72 : 0, at, 0.004);
    if (audible) {
      unlock();
      return;
    }
    stopSea(0.022);
    for (const source of voices) source.stop(at + 0.022);
    lastCue.clear();
    suspensionTimer = setTimeout(() => {
      if (!active || !enabled) context.suspend?.()?.catch(() => {});
    }, 80);
  }

  function playNote(now, [delay, from, to, duration, volume, pan = 0]) {
    const at = now + delay;
    const source = context.createOscillator();
    source.setPeriodicWave(droplet);
    const envelope = context.createGain();
    source.frequency.setValueAtTime(from, at);
    source.frequency.exponentialRampToValueAtTime(to, at + Math.min(0.07, duration * 0.46));
    envelope.gain.setValueAtTime(0, at);
    envelope.gain.linearRampToValueAtTime(volume, at + 0.009);
    envelope.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    source.connect(envelope);
    const stereo = pan && context.createStereoPanner ? context.createStereoPanner() : null;
    if (stereo) {
      stereo.pan.value = pan;
      envelope.connect(stereo).connect(master);
    } else envelope.connect(master);
    voices.add(source);
    source.onended = () => {
      voices.delete(source);
      source.disconnect();
      envelope.disconnect();
      stereo?.disconnect();
    };
    source.start(at);
    source.stop(at + duration + 0.012);
  }

  function cue(name) {
    if (!active || !enabled || !context || !Object.prototype.hasOwnProperty.call(TIDE_SCORES, name)) return;
    const now = context.currentTime;
    const interval = name === 'target' ? 0.16 : 0.07;
    if (now - (lastCue.get(name) ?? -1) < interval) return;
    lastCue.set(name, now);
    if (name === 'win' || name === 'lose' || name === 'pause') {
      roundOver = true;
      stopSea(0.24);
    } else if (name === 'start') {
      roundOver = false;
      startSea();
    }
    TIDE_SCORES[name].forEach((note) => playNote(now + 0.006, note));
  }

  return {
    unlock,
    cue,
    setEnabled(value) {
      if (enabled === !!value) return;
      enabled = !!value;
      applyState();
    },
    setActive(value, withSea = true) {
      if (active === !!value && ambience === withSea) return;
      ambience = withSea;
      if (!ambience) stopSea(0.11);
      active = !!value;
      if (active) roundOver = false;
      applyState();
    },
  };
}

if (typeof module !== 'undefined' && typeof require === 'function') module.exports = { TIDE_SCORES };
