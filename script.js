/* =========================================================================
   RACKBEAT — script.js (v2)
   ---------------------------------------------------------------------
   CHANGE LOG vs v1:
     - SoundBank expanded from 4 to 5 synthesized voices (see section 1).
     - UI layer (section 4) fully rewritten to bind the new vintage-hardware
       DOM (mechanical counter, segmented toggles, rotary knob selector).
     - MetronomeEngine (section 3) and the Web Worker clock (section 2)
       are UNCHANGED from the original build — the lookahead scheduler,
       additive timing math, and worker-driven tick loop are exactly the
       same audio engine, byte-for-byte. Only the outer shell moved.
   ========================================================================= */


/* =========================================================================
   1. SOUND BANK — now 5 distinct synthesized voices
   ---------------------------------------------------------------------
   Every voice still exposes the SAME interface: play(ctx, time, gain).
   That contract is what let us swap the entire UI above without touching
   a single line of the scheduler: the scheduler only ever calls
   SoundBank.play(ctx, type, time, gain) and does not care how the sound
   is produced. To use real .wav samples later, decode them into
   AudioBuffers up front and replace the body of the relevant _method —
   nothing else in the app needs to change.
   ========================================================================= */
const SoundBank = {
  play(ctx, type, time, gain) {
    switch (type) {
      case "wood":     this._woodblock(ctx, time, gain); break;
      case "rimshot":  this._rimshot(ctx, time, gain); break;
      case "cowbell":  this._cowbell(ctx, time, gain); break;
      case "hihat":    this._hihat(ctx, time, gain); break;
      case "click":    this._click(ctx, time, gain); break;
      default:         this._woodblock(ctx, time, gain);
    }
  },

  // 1. ACOUSTIC WOODBLOCK — classic mechanical metronome tick.
  // A tight band-passed noise burst tuned low and "woody", with a very
  // fast decay so it reads as a percussive knock rather than a tone.
  _woodblock(ctx, time, gain) {
    const noise = ctx.createBufferSource();
    noise.buffer = this._noiseBuffer(ctx, 0.05);
    const band = ctx.createBiquadFilter();
    band.type = "bandpass";
    band.frequency.value = 950;
    band.Q.value = 10;
    const env = ctx.createGain();
    env.gain.setValueAtTime(gain, time);
    env.gain.exponentialRampToValueAtTime(0.0001, time + 0.05);
    noise.connect(band).connect(env).connect(ctx.destination);
    noise.start(time);
    noise.stop(time + 0.05);
  },

  // 2. VINTAGE RIMSHOT — analog drum-machine style: a short tonal "ping"
  // (triangle osc, fast pitch drop) layered with a high-passed noise
  // snap for the metallic click of stick-on-rim.
  _rimshot(ctx, time, gain) {
    // tonal body
    const osc = ctx.createOscillator();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(1400, time);
    osc.frequency.exponentialRampToValueAtTime(350, time + 0.02);
    const oscEnv = ctx.createGain();
    oscEnv.gain.setValueAtTime(gain * 0.7, time);
    oscEnv.gain.exponentialRampToValueAtTime(0.0001, time + 0.045);
    osc.connect(oscEnv).connect(ctx.destination);
    osc.start(time);
    osc.stop(time + 0.05);

    // metallic snap
    const noise = ctx.createBufferSource();
    noise.buffer = this._noiseBuffer(ctx, 0.03);
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 2200;
    const noiseEnv = ctx.createGain();
    noiseEnv.gain.setValueAtTime(gain * 0.8, time);
    noiseEnv.gain.exponentialRampToValueAtTime(0.0001, time + 0.025);
    noise.connect(hp).connect(noiseEnv).connect(ctx.destination);
    noise.start(time);
    noise.stop(time + 0.03);
  },

  // 3. CLASSIC COWBELL — two detuned square oscillators through a
  // bandpass filter, the same synthesis trick analog drum machines used
  // (the inharmonic beating between the two pitches is what reads as
  // "metallic" rather than "musical").
  _cowbell(ctx, time, gain) {
    const env = ctx.createGain();
    env.gain.setValueAtTime(gain * 0.6, time);
    env.gain.exponentialRampToValueAtTime(0.0001, time + 0.25);
    const band = ctx.createBiquadFilter();
    band.type = "bandpass";
    band.frequency.value = 800;
    band.Q.value = 2;
    env.connect(band).connect(ctx.destination);
    [800, 540].forEach((freq) => {
      const osc = ctx.createOscillator();
      osc.type = "square";
      osc.frequency.value = freq;
      osc.connect(env);
      osc.start(time);
      osc.stop(time + 0.25);
    });
  },

  // 4. ANALOG HI-HAT / SHAKER — high-passed white noise, envelope tuned
  // slightly longer than a hi-hat and shorter than a shaker so it works
  // as a comfortable practice click for either feel.
  _hihat(ctx, time, gain) {
    const noise = ctx.createBufferSource();
    noise.buffer = this._noiseBuffer(ctx, 0.1);
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 7000;
    const env = ctx.createGain();
    env.gain.setValueAtTime(gain * 0.4, time);
    env.gain.exponentialRampToValueAtTime(0.0001, time + 0.09);
    noise.connect(hp).connect(env).connect(ctx.destination);
    noise.start(time);
    noise.stop(time + 0.1);
  },

  // 5. DIGITAL CLICK — clean sine beep, kept as a neutral fallback voice
  // for anyone who just wants a plain reference click.
  _click(ctx, time, gain) {
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(1000, time);
    env.gain.setValueAtTime(gain, time);
    env.gain.exponentialRampToValueAtTime(0.0001, time + 0.03);
    osc.connect(env).connect(ctx.destination);
    osc.start(time);
    osc.stop(time + 0.03);
  },

  _noiseBuffer(ctx, duration) {
    const size = Math.floor(ctx.sampleRate * duration);
    const buffer = ctx.createBuffer(1, size, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < size; i++) data[i] = Math.random() * 2 - 1;
    return buffer;
  }
};


/* =========================================================================
   2. WORKER CLOCK — UNCHANGED
   ========================================================================= */
const workerCode = `
  let timerID = null;
  let interval = 25; // ms, overwritten by main thread

  self.onmessage = function(e) {
    if (e.data === "start") {
      timerID = setInterval(() => postMessage("tick"), interval);
    } else if (e.data === "stop") {
      clearInterval(timerID);
      timerID = null;
    } else if (e.data.interval) {
      interval = e.data.interval;
      if (timerID) {
        clearInterval(timerID);
        timerID = setInterval(() => postMessage("tick"), interval);
      }
    }
  };
`;

function createClockWorker() {
  const blob = new Blob([workerCode], { type: "application/javascript" });
  return new Worker(URL.createObjectURL(blob));
}


/* =========================================================================
   3. METRONOME ENGINE — UNCHANGED
   ---------------------------------------------------------------------
   Same lookahead scheduler, same additive timing math as the original
   build. This is deliberately untouched: it is the part that was already
   working flawlessly.
   ========================================================================= */
class MetronomeEngine {
  constructor() {
    this.audioContext = null;
    this.masterGainNode = null;

    this.isPlaying = false;
    this.tempo = 120;
    this.numerator = 4;
    this.denominator = 4;
    this.subdivision = 1;
    this.soundType = "wood";
    this.masterVolume = 0.8;

    this.steps = [];

    this.currentStep = 0;
    this.nextNoteTime = 0.0;
    this.lookahead = 25.0;
    this.scheduleAheadTime = 0.1;
    this.notesInQueue = [];

    this.onStepScheduled = null;
    this.onGridChanged = null;

    this.worker = createClockWorker();
    this.worker.onmessage = (e) => {
      if (e.data === "tick") this._scheduler();
    };

    this._buildStepGrid();
  }

  _ensureAudioContext() {
    if (!this.audioContext) {
      this.audioContext = new (window.AudioContext || window.webkitAudioContext)();
      this.masterGainNode = this.audioContext.createGain();
      this.masterGainNode.gain.value = this.masterVolume;
      this.masterGainNode.connect(this.audioContext.destination);
    }
  }

  _buildStepGrid() {
    const total = this.numerator * this.subdivision;
    const steps = [];
    for (let i = 0; i < total; i++) {
      const isBeatStart = i % this.subdivision === 0;
      let state = "mute";
      if (isBeatStart) state = i === 0 ? "strong" : "weak";
      steps.push({ state });
    }
    this.steps = steps;
    this.currentStep = 0;
    if (this.onGridChanged) this.onGridChanged();
  }

  setMeter(numerator, denominator) {
    this.numerator = numerator;
    this.denominator = denominator;
    this._buildStepGrid();
  }

  setSubdivision(subdivision) {
    this.subdivision = subdivision;
    this._buildStepGrid();
  }

  cycleStepState(index) {
    const order = ["strong", "weak", "mute"];
    const current = order.indexOf(this.steps[index].state);
    this.steps[index].state = order[(current + 1) % order.length];
  }

  applyPreset(name) {
    this.numerator = 4;
    this.denominator = 4;
    this.subdivision = 1;
    this._buildStepGrid();

    if (name === "jazz") {
      this.steps[0].state = "mute";
      this.steps[1].state = "strong";
      this.steps[2].state = "mute";
      this.steps[3].state = "strong";
    } else if (name === "halftime") {
      this.steps[0].state = "strong";
      this.steps[1].state = "mute";
      this.steps[2].state = "strong";
      this.steps[3].state = "mute";
    } else if (name === "allstrong") {
      this.steps.forEach((s) => (s.state = "strong"));
    }
    if (this.onGridChanged) this.onGridChanged();
  }

  start() {
    this._ensureAudioContext();
    if (this.audioContext.state === "suspended") this.audioContext.resume();

    this.isPlaying = true;
    this.currentStep = 0;
    this.nextNoteTime = this.audioContext.currentTime + 0.05;
    this.notesInQueue = [];

    this.worker.postMessage({ interval: this.lookahead });
    this.worker.postMessage("start");
  }

  stop() {
    this.isPlaying = false;
    this.worker.postMessage("stop");
  }

  setTempo(bpm) {
    this.tempo = Math.min(300, Math.max(30, bpm));
  }

  setMasterVolume(v) {
    this.masterVolume = v;
    if (this.masterGainNode) this.masterGainNode.gain.value = v;
  }

  setSoundType(type) {
    this.soundType = type;
  }

  _scheduler() {
    while (
      this.nextNoteTime <
      this.audioContext.currentTime + this.scheduleAheadTime
    ) {
      this._scheduleStep(this.currentStep, this.nextNoteTime);
      this._advanceStep();
    }
  }

  _scheduleStep(stepIndex, time) {
    this.notesInQueue.push({ step: stepIndex, time });

    const state = this.steps[stepIndex].state;
    if (state === "mute") return;

    const accentGain = state === "strong" ? 1.0 : 0.45;
    SoundBank.play(this.audioContext, this.soundType, time, accentGain);
  }

  _advanceStep() {
    const secondsPerQuarter = 60.0 / this.tempo;
    const secondsPerBeat = secondsPerQuarter * (4 / this.denominator);
    const secondsPerStep = secondsPerBeat / this.subdivision;

    this.nextNoteTime += secondsPerStep;
    this.currentStep = (this.currentStep + 1) % this.steps.length;
  }
}


/* =========================================================================
   4. UI LAYER — rewritten for the vintage-hardware DOM
   ---------------------------------------------------------------------
   Binds: LED tempo readout + rocker nudges, horizontal fader, tap-tempo
   footswitch, power-switch transport, mechanical counter (numerator),
   segmented toggles (denominator / subdivision), rotary knob (voice
   selector), step-pad grid, patch-button presets. All of this only ever
   calls the same engine methods as before (setTempo, setMeter,
   setSubdivision, setSoundType, cycleStepState, applyPreset, start, stop)
   — the scheduler itself is never touched from here.
   ========================================================================= */
(function () {
  const engine = new MetronomeEngine();

  /* ---------------- element refs ---------------- */
  const bpmValue = document.getElementById("bpmValue");
  const tempoSlider = document.getElementById("tempoSlider");
  const tempoDown = document.getElementById("tempoDown");
  const tempoUp = document.getElementById("tempoUp");
  const tapTempoBtn = document.getElementById("tapTempo");
  const playStopBtn = document.getElementById("playStopBtn");
  const playLabel = document.getElementById("playLabel");
  const switchLed = document.getElementById("switchLed");
  const masterVolume = document.getElementById("masterVolume");
  const numeratorDisplay = document.getElementById("numeratorDisplay");
  const numeratorUp = document.getElementById("numeratorUp");
  const numeratorDown = document.getElementById("numeratorDown");
  const denominatorGroup = document.getElementById("denominatorGroup");
  const subdivisionGroup = document.getElementById("subdivisionGroup");
  const stepGrid = document.getElementById("stepGrid");
  const powerLed = document.getElementById("powerLed");
  const playheadLed = document.getElementById("playheadLed");
  const playheadStrip = document.getElementById("playheadStrip");
  const voiceKnob = document.getElementById("voiceKnob");
  const knobPointer = document.getElementById("knobPointer");
  const knobLabels = document.getElementById("knobLabels");
  const voiceName = document.getElementById("voiceName");

  /* ---------------- tempo controls ---------------- */

  function setTempo(bpm) {
    engine.setTempo(bpm);
    bpmValue.textContent = engine.tempo;
    tempoSlider.value = engine.tempo;
  }

  tempoSlider.addEventListener("input", (e) => setTempo(parseInt(e.target.value, 10)));
  tempoDown.addEventListener("click", () => setTempo(engine.tempo - 1));
  tempoUp.addEventListener("click", () => setTempo(engine.tempo + 1));

  let tapTimes = [];
  tapTempoBtn.addEventListener("click", () => {
    const now = performance.now();
    tapTimes.push(now);
    if (tapTimes.length > 5) tapTimes.shift();
    if (tapTimes.length >= 2) {
      const intervals = [];
      for (let i = 1; i < tapTimes.length; i++) {
        intervals.push(tapTimes[i] - tapTimes[i - 1]);
      }
      const avgMs = intervals.reduce((a, b) => a + b, 0) / intervals.length;
      setTempo(Math.round(60000 / avgMs));
    }
    clearTimeout(tapTempoBtn._resetTimer);
    tapTempoBtn._resetTimer = setTimeout(() => (tapTimes = []), 2000);
  });

  /* ---------------- transport ---------------- */

  function updateTransportUI() {
    if (engine.isPlaying) {
      playStopBtn.classList.add("playing");
      playLabel.textContent = "STOP";
      powerLed.classList.add("on");
    } else {
      playStopBtn.classList.remove("playing");
      playLabel.textContent = "START";
      powerLed.classList.remove("on");
      playheadLed.style.left = "1px";
      clearPlayingHighlight();
    }
  }

  playStopBtn.addEventListener("click", () => {
    if (engine.isPlaying) engine.stop();
    else engine.start();
    updateTransportUI();
  });

  document.addEventListener("keydown", (e) => {
    const tag = e.target.tagName;
    if (e.code === "Space" && tag !== "INPUT" && tag !== "SELECT" && tag !== "BUTTON") {
      e.preventDefault();
      playStopBtn.click();
    }
  });

  /* ---------------- volume ---------------- */

  masterVolume.addEventListener("input", (e) => {
    engine.setMasterVolume(parseFloat(e.target.value));
  });

  /* ---------------- meter: mechanical counter (numerator) ---------------- */

  function setNumerator(value) {
    const clamped = Math.min(16, Math.max(1, value));
    numeratorDisplay.textContent = clamped;
    engine.setMeter(clamped, engine.denominator);
  }

  numeratorUp.addEventListener("click", () => setNumerator(engine.numerator + 1));
  numeratorDown.addEventListener("click", () => setNumerator(engine.numerator - 1));

  /* ---------------- meter: segmented toggles (denominator / subdivision) ---------------- */

  function wireToggleGroup(groupEl, onSelect) {
    const buttons = Array.from(groupEl.querySelectorAll(".toggle-seg"));
    buttons.forEach((btn) => {
      btn.addEventListener("click", () => {
        buttons.forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        onSelect(parseInt(btn.dataset.value, 10));
      });
    });
    return buttons;
  }

  const denominatorButtons = wireToggleGroup(denominatorGroup, (value) => {
    engine.setMeter(engine.numerator, value);
  });

  const subdivisionButtons = wireToggleGroup(subdivisionGroup, (value) => {
    engine.setSubdivision(value);
  });

  function setActiveToggle(buttons, value) {
    buttons.forEach((b) => b.classList.toggle("active", parseInt(b.dataset.value, 10) === value));
  }

  // initial active states
  setActiveToggle(denominatorButtons, engine.denominator);
  setActiveToggle(subdivisionButtons, engine.subdivision);

  /* ---------------- voice: rotary knob selector ---------------- */

  const VOICES = [
    { id: "wood", name: "Acoustic Woodblock" },
    { id: "rimshot", name: "Vintage Rimshot" },
    { id: "cowbell", name: "Classic Cowbell" },
    { id: "hihat", name: "Analog Hi-Hat / Shaker" },
    { id: "click", name: "Digital Click" }
  ];
  let voiceIndex = 0;

  // Build the small tap-to-jump labels once.
  VOICES.forEach((v, i) => {
    const label = document.createElement("div");
    label.className = "knob-label";
    label.textContent = v.name.split(" ")[0];
    label.title = v.name;
    label.addEventListener("click", () => setVoice(i));
    knobLabels.appendChild(label);
  });

  function setVoice(index) {
    voiceIndex = ((index % VOICES.length) + VOICES.length) % VOICES.length;
    const v = VOICES[voiceIndex];
    engine.setSoundType(v.id);
    voiceName.textContent = v.name;

    // Rotary pot sweep: -135deg to +135deg across the 5 positions.
    const angle = -135 + voiceIndex * (270 / (VOICES.length - 1));
    knobPointer.style.transform = `rotate(${angle}deg)`;

    Array.from(knobLabels.children).forEach((el, i) => {
      el.classList.toggle("active", i === voiceIndex);
    });
  }

  voiceKnob.addEventListener("click", () => setVoice(voiceIndex + 1));
  voiceKnob.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setVoice(voiceIndex + 1); }
    if (e.key === "ArrowRight") setVoice(voiceIndex + 1);
    if (e.key === "ArrowLeft") setVoice(voiceIndex - 1);
  });
  voiceKnob.addEventListener("wheel", (e) => {
    e.preventDefault();
    setVoice(voiceIndex + (e.deltaY > 0 ? 1 : -1));
  }, { passive: false });

  setVoice(0); // default: Acoustic Woodblock

  /* ---------------- accent grid rendering ---------------- */

  function labelForStep(stepIndex, subdivision) {
    const beatNumber = Math.floor(stepIndex / subdivision) + 1;
    const subIndex = stepIndex % subdivision;
    if (subIndex === 0) return String(beatNumber);
    if (subdivision === 2) return "+";
    if (subdivision === 3) return subIndex === 1 ? "tri" : "let";
    if (subdivision === 4) return ["", "e", "+", "a"][subIndex];
    return "";
  }

  function renderGrid() {
    stepGrid.innerHTML = "";
    engine.steps.forEach((step, i) => {
      const pad = document.createElement("button");
      pad.className = "step-pad";
      pad.dataset.state = step.state;
      pad.dataset.index = i;
      if (i % engine.subdivision === 0) pad.classList.add("beat-start");
      pad.textContent = labelForStep(i, engine.subdivision);
      pad.title = `Step ${i + 1}: ${step.state} (click to change)`;
      pad.addEventListener("click", () => {
        engine.cycleStepState(i);
        pad.dataset.state = engine.steps[i].state;
        pad.title = `Step ${i + 1}: ${engine.steps[i].state} (click to change)`;
      });
      stepGrid.appendChild(pad);
    });
  }

  engine.onGridChanged = () => {
    renderGrid();
    numeratorDisplay.textContent = engine.numerator;
    setActiveToggle(denominatorButtons, engine.denominator);
    setActiveToggle(subdivisionButtons, engine.subdivision);
  };
  renderGrid();

  /* ---------------- presets ---------------- */

  document.getElementById("presetJazz").addEventListener("click", () => engine.applyPreset("jazz"));
  document.getElementById("presetHalftime").addEventListener("click", () => engine.applyPreset("halftime"));
  document.getElementById("presetAllStrong").addEventListener("click", () => engine.applyPreset("allstrong"));
  document.getElementById("presetReset").addEventListener("click", () => engine.applyPreset("reset"));

  /* ---------------- visual playhead sync loop (unchanged approach) ---------------- */

  let lastHighlightedPad = null;

  function clearPlayingHighlight() {
    if (lastHighlightedPad) {
      lastHighlightedPad.classList.remove("playing-now");
      lastHighlightedPad = null;
    }
  }

  function drawLoop() {
    requestAnimationFrame(drawLoop);
    if (!engine.audioContext) return;

    const currentTime = engine.audioContext.currentTime;
    let stepToShow = null;

    while (engine.notesInQueue.length && engine.notesInQueue[0].time < currentTime) {
      stepToShow = engine.notesInQueue.shift();
    }

    if (stepToShow !== null && engine.isPlaying) {
      clearPlayingHighlight();
      const pad = stepGrid.querySelector(`[data-index="${stepToShow.step}"]`);
      if (pad) {
        pad.classList.add("playing-now");
        lastHighlightedPad = pad;
      }
      const fraction = stepToShow.step / engine.steps.length;
      const trackWidth = playheadStrip.clientWidth - 8;
      playheadLed.style.left = `${1 + fraction * trackWidth}px`;
    }
  }
  requestAnimationFrame(drawLoop);

  /* ---------------- initial UI state ---------------- */
  updateTransportUI();
})();