(() => {
  'use strict';

  const STEP_REST = 15;
  const MIN_REST = 15;
  const STORAGE_SETTINGS = 'apnea_co2_settings_v2';
  const STORAGE_HISTORY = 'apnea_co2_history_v1';

  const SOUND_LABELS = {
    whale: 'Balena',
    dolphin: 'Delfino',
    spermwhale: 'Capodoglio',
    seal: 'Foca',
    sonar: 'Sonar',
    none: 'Nessuno'
  };

  // --- STATO APPLICAZIONE ---
  let settings = {
    prepSec: 60,
    apneaSec: 120,
    mode: 'reps',      // 'reps' | 'time'
    reps: 6,
    totalBudgetMin: 15,
    cueSound: 'whale'
  };

  let history = [];
  let activeMetric = 'apnea';
  let chartAnimValues = [];
  let chartAnimFrame = null;

  // Stato Timer & Progresso Parziale
  let phases = [];
  let currentPhaseIdx = 0;
  let phaseEndTime = 0;
  let phaseDurationMs = 0;
  let remainingMs = 0;
  let isRunning = false;
  let isPaused = false;
  let timerInterval = null;
  let tentacleRaf = null;
  let lastBeepSec = null;
  let cueTriggered = false;
  let wakeLock = null;
  let blackoutTimer = null;
  let peekTimer = null;
  let motionArmed = false;
  let lastAcc = null;
  let shiftInterval = null;
  let pendingSession = null;

  let completedRepsCount = 0;
  let completedApneaSec = 0;
  let completedRestSec = 0;

  // --- ELEMENTI DOM ---
  const el = {
    prepMin: document.getElementById('prep-min'),
    prepSec: document.getElementById('prep-sec'),
    apneaMin: document.getElementById('apnea-min'),
    apneaSec: document.getElementById('apnea-sec'),
    repsVal: document.getElementById('reps-val'),
    totalMin: document.getElementById('total-min'),
    boxReps: document.getElementById('box-reps'),
    boxTime: document.getElementById('box-time'),
    budgetWarning: document.getElementById('budget-warning'),
    previewSummary: document.getElementById('preview-summary'),
    sequenceChips: document.getElementById('sequence-chips'),
    btnStart: document.getElementById('btn-start'),

    // Menu Suoni -20s
    btnSoundPicker: document.getElementById('btn-sound-picker'),
    currentSoundLabel: document.getElementById('current-sound-label'),
    soundMenu: document.getElementById('sound-menu'),
    soundOpts: document.querySelectorAll('.sound-opt'),

    // Grafico e Storico
    chartTitle: document.getElementById('chart-title'),
    chartCount: document.getElementById('chart-count'),
    btnChartInfo: document.getElementById('btn-chart-info'),
    chartInfoBox: document.getElementById('chart-info-box'),
    chartStage: document.getElementById('chart-stage'),
    progressSvg: document.getElementById('progress-svg'),
    chartEmpty: document.getElementById('chart-empty'),
    chartTooltip: document.getElementById('chart-tooltip'),
    metricBtns: document.querySelectorAll('.metric-btn'),
    historyList: document.getElementById('history-list'),
    btnExport: document.getElementById('btn-export'),
    inputImport: document.getElementById('input-import'),

    // Timer & Tentacolo
    diveOverlay: document.getElementById('dive-overlay'),
    depthVeil: document.getElementById('depth-veil'),
    timerCore: document.getElementById('timer-core'),
    phaseLabel: document.getElementById('dive-phase-label'),
    repLabel: document.getElementById('dive-rep-label'),
    tentacleGhost: document.getElementById('tentacle-ghost'),
    tentacleBody: document.getElementById('tentacle-body'),
    tentacleCups: document.getElementById('tentacle-cups'),
    tentacleBaseDot: document.getElementById('tentacle-base-dot'),
    diveClock: document.getElementById('dive-clock'),
    diveNext: document.getElementById('dive-next'),
    abyssHint: document.getElementById('abyss-hint'),
    btnPause: document.getElementById('btn-pause'),
    btnStop: document.getElementById('btn-stop'),

    // Modale Interruzione
    abortModal: document.getElementById('abort-modal'),
    abortSummary: document.getElementById('abort-summary'),
    btnAbortSave: document.getElementById('btn-abort-save'),
    btnAbortDiscard: document.getElementById('btn-abort-discard'),
    btnAbortResume: document.getElementById('btn-abort-resume'),

    // Modale Fine / Salvataggio
    finishModal: document.getElementById('finish-modal'),
    finishTitle: document.getElementById('finish-title'),
    finishStats: document.getElementById('finish-stats'),
    sessionNote: document.getElementById('session-note'),
    btnDiscard: document.getElementById('btn-discard'),
    btnSaveSession: document.getElementById('btn-save-session'),

    oceanLife: document.getElementById('ocean-life'),
    ambientBubbles: document.getElementById('ambient-bubbles'),
    fxLayer: document.getElementById('fx-layer')
  };

  // =========================================================
  // 1. SINTETIZZATORE AUDIO MARINO (Web Audio API)
  // =========================================================
  const MarineAudio = {
    ctx: null,

    init() {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      if (!this.ctx) this.ctx = new AudioCtx();
      if (this.ctx.state === 'suspended') this.ctx.resume();
    },

    // Micro-bollicine soffuse al tocco dei pulsanti
    playClickBubbles() {
      this.init();
      if (!this.ctx) return;
      const now = this.ctx.currentTime;
      for (let i = 0; i < 2; i++) {
        const t = now + i * 0.045;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        const f = 520 + Math.random() * 340;
        osc.type = 'sine';
        osc.frequency.setValueAtTime(f, t);
        osc.frequency.exponentialRampToValueAtTime(f * 1.85, t + 0.045);

        gain.gain.setValueAtTime(0.001, t);
        gain.gain.linearRampToValueAtTime(0.045, t + 0.01);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.05);

        osc.connect(gain);
        gain.connect(this.ctx.destination);
        osc.start(t);
        osc.stop(t + 0.055);
      }
    },

    // Bolle subacquee (-10s o risalita in superficie)
    playBubbles(count = 6, bright = false) {
      this.init();
      if (!this.ctx) return;
      const now = this.ctx.currentTime;

      for (let i = 0; i < count; i++) {
        const t = now + i * (bright ? 0.065 : 0.085) + Math.random() * 0.025;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();

        const baseFreq = (bright ? 420 : 280) + Math.random() * 260;
        osc.type = 'sine';
        osc.frequency.setValueAtTime(baseFreq, t);
        osc.frequency.exponentialRampToValueAtTime(baseFreq * 2.15, t + 0.075);

        gain.gain.setValueAtTime(0.001, t);
        gain.gain.linearRampToValueAtTime(bright ? 0.22 : 0.18, t + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.085);

        osc.connect(gain);
        gain.connect(this.ctx.destination);
        osc.start(t);
        osc.stop(t + 0.09);
      }
    },

    // Impulso sonar morbido per conto alla rovescia -5..-1
    playSonarTick(secLeft) {
      this.init();
      if (!this.ctx) return;
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();

      const freq = 420 + (5 - secLeft) * 35;
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.96, now + 0.18);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.22, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);

      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.24);
    },

    // Suono profondo di capovolta / inizio apnea (0s)
    playDiveStart() {
      this.init();
      if (!this.ctx) return;
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const filter = this.ctx.createBiquadFilter();
      const gain = this.ctx.createGain();

      osc.type = 'triangle';
      osc.frequency.setValueAtTime(240, now);
      osc.frequency.exponentialRampToValueAtTime(72, now + 0.65);

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(600, now);
      filter.frequency.exponentialRampToValueAtTime(160, now + 0.65);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.32, now + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.72);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.75);
    },

    // Risalita in superficie
    playSurface() {
      this.playBubbles(9, true);
      if (!this.ctx) return;
      const now = this.ctx.currentTime + 0.1;
      [523.25, 659.25].forEach((freq, idx) => {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + idx * 0.08);
        gain.gain.setValueAtTime(0.001, now + idx * 0.08);
        gain.gain.linearRampToValueAtTime(0.16, now + idx * 0.08 + 0.04);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.08 + 0.55);
        osc.connect(gain);
        gain.connect(this.ctx.destination);
        osc.start(now + idx * 0.08);
        osc.stop(now + idx * 0.08 + 0.58);
      });
    },

    // Riproduce il suono scelto per i -20s
    playCue(type) {
      if (type === 'none') return;
      this.init();
      if (!this.ctx) return;
      if (type === 'whale') this._whale();
      else if (type === 'dolphin') this._dolphin();
      else if (type === 'spermwhale') this._spermWhale();
      else if (type === 'seal') this._seal();
      else if (type === 'sonar') this._sonarPing();
    },

    // 1. Balena (canto armonico morbido con vibrato)
    _whale() {
      const now = this.ctx.currentTime;
      const osc1 = this.ctx.createOscillator();
      const osc2 = this.ctx.createOscillator();
      const lfo = this.ctx.createOscillator();
      const lfoGain = this.ctx.createGain();
      const filter = this.ctx.createBiquadFilter();
      const gain = this.ctx.createGain();

      osc1.type = 'sine';
      osc2.type = 'sine';

      osc1.frequency.setValueAtTime(145, now);
      osc1.frequency.exponentialRampToValueAtTime(215, now + 0.85);
      osc1.frequency.exponentialRampToValueAtTime(168, now + 1.8);
      osc1.frequency.exponentialRampToValueAtTime(118, now + 2.75);

      osc2.frequency.setValueAtTime(290, now);
      osc2.frequency.exponentialRampToValueAtTime(430, now + 0.85);
      osc2.frequency.exponentialRampToValueAtTime(336, now + 1.8);
      osc2.frequency.exponentialRampToValueAtTime(236, now + 2.75);

      lfo.frequency.setValueAtTime(4.2, now);
      lfoGain.gain.setValueAtTime(3.5, now);
      lfo.connect(lfoGain);
      lfoGain.connect(osc1.frequency);

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(520, now);
      filter.Q.setValueAtTime(2.5, now);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.24, now + 0.55);
      gain.gain.setValueAtTime(0.2, now + 1.75);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 2.9);

      osc1.connect(filter);
      osc2.connect(filter);
      filter.connect(gain);
      gain.connect(this.ctx.destination);

      lfo.start(now);
      osc1.start(now);
      osc2.start(now);
      lfo.stop(now + 2.95);
      osc1.stop(now + 2.95);
      osc2.stop(now + 2.95);
    },

    // 2. Delfino (click rapidi + fischio modulato)
    _dolphin() {
      const now = this.ctx.currentTime;
      // Breve treno di click di ecolocalizzazione
      for (let i = 0; i < 6; i++) {
        const t = now + i * 0.042;
        const cOsc = this.ctx.createOscillator();
        const cGain = this.ctx.createGain();
        cOsc.type = 'triangle';
        cOsc.frequency.setValueAtTime(2600 + i * 90, t);
        cOsc.frequency.exponentialRampToValueAtTime(900, t + 0.015);
        cGain.gain.setValueAtTime(0.001, t);
        cGain.gain.linearRampToValueAtTime(0.09, t + 0.003);
        cGain.gain.exponentialRampToValueAtTime(0.001, t + 0.018);
        cOsc.connect(cGain);
        cGain.connect(this.ctx.destination);
        cOsc.start(t);
        cOsc.stop(t + 0.02);
      }
      // Fischio melodico ascendente-discendente
      const start = now + 0.28;
      const osc = this.ctx.createOscillator();
      const lfo = this.ctx.createOscillator();
      const lfoGain = this.ctx.createGain();
      const gain = this.ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(1650, start);
      osc.frequency.exponentialRampToValueAtTime(2750, start + 0.28);
      osc.frequency.exponentialRampToValueAtTime(2100, start + 0.52);
      osc.frequency.exponentialRampToValueAtTime(3100, start + 0.78);

      lfo.frequency.setValueAtTime(22, start);
      lfoGain.gain.setValueAtTime(45, start);
      lfo.connect(lfoGain);
      lfoGain.connect(osc.frequency);

      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(0.11, start + 0.08);
      gain.gain.setValueAtTime(0.1, start + 0.6);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.85);

      osc.connect(gain);
      gain.connect(this.ctx.destination);
      lfo.start(start);
      osc.start(start);
      lfo.stop(start + 0.88);
      osc.stop(start + 0.88);
    },

    // 3. Capodoglio (coda ritmica di click profondi e risonanti)
    _spermWhale() {
      const now = this.ctx.currentTime;
      const pattern = [0, 0.34, 0.56, 0.76, 1.12];
      pattern.forEach((offset, idx) => {
        const t = now + offset;
        const osc = this.ctx.createOscillator();
        const filter = this.ctx.createBiquadFilter();
        const gain = this.ctx.createGain();

        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(1100 - idx * 35, t);
        osc.frequency.exponentialRampToValueAtTime(160, t + 0.032);

        filter.type = 'bandpass';
        filter.frequency.setValueAtTime(680, t);
        filter.Q.setValueAtTime(3.0, t);

        gain.gain.setValueAtTime(0.001, t);
        gain.gain.linearRampToValueAtTime(0.32, t + 0.004);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.055);

        osc.connect(filter);
        filter.connect(gain);
        gain.connect(this.ctx.destination);
        osc.start(t);
        osc.stop(t + 0.06);
      });
    },

    // 4. Foca di Weddell (tipico richiamo discendente acquatico)
    _seal() {
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const lfo = this.ctx.createOscillator();
      const lfoGain = this.ctx.createGain();
      const filter = this.ctx.createBiquadFilter();
      const gain = this.ctx.createGain();

      osc.type = 'triangle';
      osc.frequency.setValueAtTime(860, now);
      osc.frequency.exponentialRampToValueAtTime(175, now + 1.45);

      lfo.frequency.setValueAtTime(14, now);
      lfo.frequency.linearRampToValueAtTime(6, now + 1.45);
      lfoGain.gain.setValueAtTime(28, now);
      lfo.connect(lfoGain);
      lfoGain.connect(osc.frequency);

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(950, now);
      filter.frequency.exponentialRampToValueAtTime(320, now + 1.45);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.2, now + 0.12);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 1.55);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.ctx.destination);
      lfo.start(now);
      osc.start(now);
      lfo.stop(now + 1.6);
      osc.stop(now + 1.6);
    },

    // 5. Sonar sottomarino (ping puro con eco)
    _sonarPing() {
      const now = this.ctx.currentTime;
      [
        { delay: 0, vol: 0.22, dur: 1.35 },
        { delay: 0.55, vol: 0.08, dur: 1.1 }
      ].forEach(p => {
        const t = now + p.delay;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(1180, t);
        gain.gain.setValueAtTime(0.001, t);
        gain.gain.linearRampToValueAtTime(p.vol, t + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.001, t + p.dur);
        osc.connect(gain);
        gain.connect(this.ctx.destination);
        osc.start(t);
        osc.stop(t + p.dur + 0.05);
      });
    }
  };

  // =========================================================
  // 2. LOGICA MATEMATICA TABELLA CO2
  // =========================================================
  function calcRestSum(reps) {
    if (reps <= 1) return 0;
    return STEP_REST * ((reps - 1) * reps) / 2;
  }

  function calcTotalTime(prepSec, apneaSec, reps) {
    return prepSec + (reps * apneaSec) + calcRestSum(reps);
  }

  function calcMaxRepsForBudget(prepSec, apneaSec, budgetSec) {
    if (apneaSec <= 0) return { reps: 1, exceeds: true };
    if (calcTotalTime(prepSec, apneaSec, 1) > budgetSec) {
      return { reps: 1, exceeds: true };
    }
    let n = 1;
    while (n < 30 && calcTotalTime(prepSec, apneaSec, n + 1) <= budgetSec) {
      n++;
    }
    return { reps: n, exceeds: false };
  }

  function buildPhases(prepSec, apneaSec, reps) {
    const list = [];
    if (prepSec > 0) {
      list.push({ type: 'PREP', label: 'PREPARAZIONE', duration: prepSec, rep: 0, totalReps: reps });
    }
    for (let i = 1; i <= reps; i++) {
      list.push({ type: 'APNEA', label: 'APNEA', duration: apneaSec, rep: i, totalReps: reps });
      if (i < reps) {
        const restDur = MIN_REST + STEP_REST * (reps - 1 - i);
        list.push({ type: 'REST', label: 'RESPIRA', duration: restDur, rep: i, totalReps: reps });
      }
    }
    return list;
  }

  function formatMMSS(totalSec) {
    const s = Math.max(0, Math.round(totalSec));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  }

  function formatShortTime(totalSec) {
    const s = Math.max(0, Math.round(totalSec));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m}:${String(r).padStart(2, '0')}`;
  }

  // =========================================================
  // 3. PERSISTENZA & CONFIGURATORE
  // =========================================================
  function loadData() {
    try {
      const savedSet = JSON.parse(localStorage.getItem(STORAGE_SETTINGS));
      if (savedSet) settings = { ...settings, ...savedSet };
    } catch (_) {}

    try {
      const savedHist = JSON.parse(localStorage.getItem(STORAGE_HISTORY));
      if (Array.isArray(savedHist)) history = savedHist;
    } catch (_) {}
  }

  function saveSettings() {
    try {
      localStorage.setItem(STORAGE_SETTINGS, JSON.stringify(settings));
    } catch (_) {}
  }

  function saveHistory() {
    try {
      localStorage.setItem(STORAGE_HISTORY, JSON.stringify(history));
    } catch (_) {}
  }

  function syncSoundUI() {
    el.currentSoundLabel.textContent = SOUND_LABELS[settings.cueSound] || 'Balena';
    el.soundOpts.forEach(opt => {
      opt.classList.toggle('selected', opt.dataset.sound === settings.cueSound);
    });
  }

  function syncInputsFromSettings() {
    el.prepMin.value = Math.floor(settings.prepSec / 60);
    el.prepSec.value = String(settings.prepSec % 60).padStart(2, '0');

    el.apneaMin.value = Math.floor(settings.apneaSec / 60);
    el.apneaSec.value = String(settings.apneaSec % 60).padStart(2, '0');

    const isRepsMode = settings.mode === 'reps';
    el.boxReps.classList.toggle('active-mode', isRepsMode);
    el.boxReps.classList.toggle('locked', !isRepsMode);

    el.boxTime.classList.toggle('active-mode', !isRepsMode);
    el.boxTime.classList.toggle('locked', isRepsMode);

    el.repsVal.disabled = !isRepsMode;
    el.boxReps.querySelectorAll('.step-btn').forEach(b => b.disabled = !isRepsMode);

    el.totalMin.disabled = isRepsMode;
    el.boxTime.querySelectorAll('.step-btn').forEach(b => b.disabled = isRepsMode);

    let activeReps = settings.reps;
    let computedTotal = calcTotalTime(settings.prepSec, settings.apneaSec, activeReps);
    el.budgetWarning.classList.add('hidden');

    if (isRepsMode) {
      el.repsVal.value = activeReps;
      el.totalMin.value = Math.max(1, Math.round(computedTotal / 60));
    } else {
      const budgetSec = settings.totalBudgetMin * 60;
      const res = calcMaxRepsForBudget(settings.prepSec, settings.apneaSec, budgetSec);
      activeReps = res.reps;
      computedTotal = calcTotalTime(settings.prepSec, settings.apneaSec, activeReps);
      el.repsVal.value = activeReps;
      el.totalMin.value = settings.totalBudgetMin;

      if (res.exceeds) {
        el.budgetWarning.textContent = `Tempo insufficiente per 1 apnea + preparazione (minimo ${formatMMSS(computedTotal)}).`;
        el.budgetWarning.classList.remove('hidden');
      } else if (computedTotal < budgetSec) {
        el.budgetWarning.textContent = `Durata reale della tabella: ${formatMMSS(computedTotal)} su ${settings.totalBudgetMin} min disponibili.`;
        el.budgetWarning.classList.remove('hidden');
      }
    }

    settings.effectiveReps = activeReps;
    settings.effectiveTotalSec = computedTotal;

    renderSequencePreview(activeReps, computedTotal);
    saveSettings();
  }

  function renderSequencePreview(reps, totalSec) {
    const seq = buildPhases(settings.prepSec, settings.apneaSec, reps);
    const totalApnea = reps * settings.apneaSec;
    el.previewSummary.textContent = `Durata reale ${formatMMSS(totalSec)} · Apnea ${formatMMSS(totalApnea)}`;

    el.sequenceChips.innerHTML = '';
    seq.forEach(p => {
      const chip = document.createElement('span');
      if (p.type === 'PREP') {
        chip.className = 'chip prep';
        chip.textContent = `Prep ${formatShortTime(p.duration)}`;
      } else if (p.type === 'APNEA') {
        chip.className = 'chip rep';
        chip.textContent = `#${p.rep} · ${formatShortTime(p.duration)}`;
      } else {
        chip.className = 'chip rest';
        chip.textContent = `↻ ${formatShortTime(p.duration)}`;
      }
      el.sequenceChips.appendChild(chip);
    });
  }

  // =========================================================
  // 4. VITA MARINA (PESCI + BOLLE AMBIENTALI + CLICK)
  // =========================================================
  function createMarineLife() {
    el.oceanLife.innerHTML = '';

    const singleFishSvg = (w) => `
      <svg width="${w}" height="${Math.round(w * 0.48)}" viewBox="0 0 80 38" fill="currentColor">
        <path d="M18,19 C28,6 52,5 76,19 C52,33 28,32 18,19 Z M20,19 L4,7 L10,19 L4,31 Z"/>
      </svg>`;

    const schoolSvg = (w) => `
      <svg width="${w}" height="${Math.round(w * 0.65)}" viewBox="0 0 110 72" fill="currentColor">
        <path d="M55,14 C62,7 76,7 90,14 C76,21 62,21 55,14 Z M56,14 L46,8 L50,14 L46,20 Z" opacity="0.85"/>
        <path d="M22,34 C30,26 46,26 62,34 C46,42 30,42 22,34 Z M23,34 L12,27 L16,34 L12,41 Z"/>
        <path d="M62,48 C69,41 82,41 96,48 C82,55 69,55 62,48 Z M63,48 L53,42 L57,48 L53,54 Z" opacity="0.75"/>
        <path d="M36,58 C42,52 53,52 64,58 C53,64 42,64 36,58 Z M37,58 L29,53 L32,58 L29,63 Z" opacity="0.65"/>
      </svg>`;

    const swimmers = [
      { type: 'school', top: 14, size: 78, dir: 'right', dur: 34, delay: -6, op: 0.22 },
      { type: 'single', top: 32, size: 54, dir: 'left', dur: 27, delay: -14, op: 0.18 },
      { type: 'school', top: 56, size: 92, dir: 'left', dur: 42, delay: -22, op: 0.16 },
      { type: 'single', top: 74, size: 68, dir: 'right', dur: 31, delay: -4, op: 0.2 },
      { type: 'single', top: 44, size: 38, dir: 'right', dur: 24, delay: -19, op: 0.15 }
    ];

    swimmers.forEach(s => {
      const wrap = document.createElement('div');
      wrap.className = `fish-swimmer dir-${s.dir}`;
      wrap.style.top = `${s.top}%`;
      wrap.style.animationDuration = `${s.dur}s`;
      wrap.style.animationDelay = `${s.delay}s`;
      wrap.style.color = `rgba(3, 38, 58, ${s.op})`;
      wrap.innerHTML = s.type === 'school' ? schoolSvg(s.size) : singleFishSvg(s.size);
      el.oceanLife.appendChild(wrap);
    });
  }

  function createAmbientBubbles() {
    el.ambientBubbles.innerHTML = '';
    for (let i = 0; i < 18; i++) {
      const b = document.createElement('div');
      b.className = 'amb-bubble';
      const size = 6 + Math.random() * 18;
      b.style.width = `${size}px`;
      b.style.height = `${size}px`;
      b.style.left = `${Math.random() * 100}%`;
      b.style.setProperty('--sway', `${(Math.random() - 0.5) * 44}px`);
      b.style.animationDuration = `${9 + Math.random() * 12}s`;
      b.style.animationDelay = `${-Math.random() * 18}s`;
      el.ambientBubbles.appendChild(b);
    }
  }

  function spawnTouchBubbles(x, y, count = 4, withSound = true) {
    if (withSound) MarineAudio.playClickBubbles();
    for (let i = 0; i < count; i++) {
      const b = document.createElement('div');
      b.className = 'click-bubble';
      const size = 6 + Math.random() * 9;
      b.style.width = `${size}px`;
      b.style.height = `${size}px`;
      b.style.left = `${x - size / 2}px`;
      b.style.top = `${y - size / 2}px`;
      b.style.setProperty('--dx', `${(Math.random() - 0.5) * 46}px`);
      b.style.setProperty('--dy', `${-35 - Math.random() * 45}px`);
      el.fxLayer.appendChild(b);
      setTimeout(() => b.remove(), 880);
    }
  }

  // =========================================================
  // 5. TENTACOLO DI POLPO RETRATTILE (SVG DINAMICO)
  // =========================================================
  const TENTACLE_CX = 120;
  const TENTACLE_CY = 120;
  const TENTACLE_R = 102;
  const TENTACLE_START = -Math.PI / 2;
  const TENTACLE_MAX_SWEEP = Math.PI * 1.92;
  const CUP_FRACS = Array.from({ length: 18 }, (_, i) => 0.06 + i * 0.048);

  function buildTentaclePath(progress) {
    if (progress <= 0.008) return '';
    const sweep = progress * TENTACLE_MAX_SWEEP;
    const steps = Math.max(12, Math.round(52 * progress));
    const baseHalfW = 8.5 * Math.min(1, progress / 0.08);
    const outer = [];
    const inner = [];

    for (let i = 0; i <= steps; i++) {
      const t = i / steps; // 0 = base, 1 = punta
      const angle = TENTACLE_START + t * sweep;
      // Leggero movimento organico lungo il corpo e punta affusolata
      const wave = Math.sin(t * Math.PI * 3) * 1.8 * t;
      const tipCurl = t > 0.88 ? Math.pow((t - 0.88) / 0.12, 2) * 5.5 : 0;
      const rMid = TENTACLE_R + wave - tipCurl;
      const halfW = baseHalfW * Math.pow(1 - t, 0.78) + 0.9;

      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      outer.push([TENTACLE_CX + (rMid + halfW) * cos, TENTACLE_CY + (rMid + halfW) * sin]);
      inner.push([TENTACLE_CX + (rMid - halfW) * cos, TENTACLE_CY + (rMid - halfW) * sin]);
    }

    let d = `M ${outer[0][0].toFixed(2)} ${outer[0][1].toFixed(2)}`;
    for (let i = 1; i < outer.length; i++) {
      d += ` L ${outer[i][0].toFixed(2)} ${outer[i][1].toFixed(2)}`;
    }
    for (let i = inner.length - 1; i >= 0; i--) {
      d += ` L ${inner[i][0].toFixed(2)} ${inner[i][1].toFixed(2)}`;
    }
    return d + ' Z';
  }

  function initTentacleGhost() {
    el.tentacleGhost.setAttribute('d', buildTentaclePath(1));
    el.tentacleCups.innerHTML = '';
    CUP_FRACS.forEach(frac => {
      const c = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      c.setAttribute('class', 'tentacle-cup');
      c.dataset.frac = String(frac);
      el.tentacleCups.appendChild(c);
    });
  }

  function renderTentacle(progress) {
    const p = Math.max(0, Math.min(1, progress));
    el.tentacleBody.setAttribute('d', buildTentaclePath(p));
    el.tentacleBaseDot.setAttribute('r', (8.5 * Math.min(1, p / 0.08)).toFixed(2));

    const sweep = p * TENTACLE_MAX_SWEEP;
    const cups = el.tentacleCups.children;
    for (let i = 0; i < cups.length; i++) {
      const cup = cups[i];
      const frac = Number(cup.dataset.frac);
      if (frac > p - 0.03) {
        cup.setAttribute('r', '0');
        continue;
      }
      const relT = frac / p;
      const angle = TENTACLE_START + frac * TENTACLE_MAX_SWEEP;
      const wave = Math.sin(relT * Math.PI * 3) * 1.8 * relT;
      const halfW = 8.5 * Math.pow(1 - relT, 0.78) + 0.9;
      const rCup = TENTACLE_R + wave - halfW - 2.3;
      const cupSize = Math.max(1.2, 3.1 * (1 - relT * 0.62));
      const fade = Math.min(1, (p - 0.03 - frac) / 0.04);

      cup.setAttribute('cx', (TENTACLE_CX + rCup * Math.cos(angle)).toFixed(2));
      cup.setAttribute('cy', (TENTACLE_CY + rCup * Math.sin(angle)).toFixed(2));
      cup.setAttribute('r', (cupSize * fade).toFixed(2));
    }
  }

  // =========================================================
  // 6. MOTORE TIMER, WAKE LOCK, DISCESA & ABISSO OLED
  // =========================================================
  async function acquireWakeLock() {
    try {
      if ('wakeLock' in navigator) {
        wakeLock = await navigator.wakeLock.request('screen');
      }
    } catch (_) {}
  }

  function releaseWakeLock() {
    if (wakeLock) {
      wakeLock.release().catch(() => {});
      wakeLock = null;
    }
  }

  async function requestMotionPermissionIfNeeded() {
    if (typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function') {
      try {
        await DeviceMotionEvent.requestPermission();
      } catch (_) {}
    }
  }

  function startAntiBurnInShift() {
    clearInterval(shiftInterval);
    shiftInterval = setInterval(() => {
      const dx = Math.round((Math.random() - 0.5) * 8);
      const dy = Math.round((Math.random() - 0.5) * 8);
      el.timerCore.style.transform = `translate(${dx}px, ${dy}px)`;
    }, 30000);
  }

  function stopAntiBurnInShift() {
    clearInterval(shiftInterval);
    el.timerCore.style.transform = 'translate(0, 0)';
  }

  function handleDeviceMotion(e) {
    if (!isRunning || isPaused || !motionArmed) return;
    const p = phases[currentPhaseIdx];
    if (!p || p.type !== 'APNEA') return;

    const acc = e.accelerationIncludingGravity;
    if (!acc || acc.x == null) return;

    if (lastAcc) {
      const delta = Math.abs(acc.x - lastAcc.x) + Math.abs(acc.y - lastAcc.y) + Math.abs(acc.z - lastAcc.z);
      if (delta > 2.3) {
        peekAbyssDisplay();
      }
    }
    lastAcc = { x: acc.x, y: acc.y, z: acc.z };
  }

  function peekAbyssDisplay() {
    if (!el.diveOverlay.classList.contains('abyss-blackout')) return;
    el.diveOverlay.classList.add('abyss-peek');
    updateTimerVisuals(Math.max(0, phaseEndTime - Date.now()));
    clearTimeout(peekTimer);
    peekTimer = setTimeout(() => {
      if (!isPaused) {
        el.diveOverlay.classList.remove('abyss-peek');
      }
    }, 4000);
  }

  function enterPhase(idx) {
    currentPhaseIdx = idx;
    const p = phases[idx];
    const next = phases[idx + 1];

    phaseDurationMs = p.duration * 1000;
    phaseEndTime = Date.now() + phaseDurationMs;
    remainingMs = phaseDurationMs;
    lastBeepSec = null;
    cueTriggered = false;

    clearTimeout(blackoutTimer);
    clearTimeout(peekTimer);
    motionArmed = false;
    lastAcc = null;

    el.diveOverlay.classList.remove('phase-warn', 'phase-apnea', 'abyss-blackout', 'abyss-peek');
    el.depthVeil.style.opacity = '0';

    el.phaseLabel.textContent = p.label;
    el.repLabel.textContent = p.type === 'PREP'
      ? `Tabella da ${p.totalReps} ripetizioni`
      : `Serie ${p.rep} di ${p.totalReps}`;

    if (next) {
      const nextName = next.type === 'APNEA' ? 'Apnea' : 'Recupero';
      el.diveNext.textContent = `Prossimo: ${nextName} ${formatMMSS(next.duration)}`;
    } else {
      el.diveNext.textContent = 'Ultima apnea della tabella';
    }

    if (p.type === 'APNEA') {
      el.diveOverlay.classList.add('phase-apnea');
      el.depthVeil.style.opacity = '1';
      el.abyssHint.textContent = 'Solleva o tocca lo schermo per sbirciare il tempo.';
      MarineAudio.playDiveStart();

      blackoutTimer = setTimeout(() => {
        if (isRunning && !isPaused && phases[currentPhaseIdx]?.type === 'APNEA') {
          el.diveOverlay.classList.add('abyss-blackout');
          setTimeout(() => {
            lastAcc = null;
            motionArmed = true;
          }, 800);
        }
      }, 1200);
    } else {
      el.abyssHint.textContent = p.type === 'PREP'
        ? 'Rilassa il respiro in superficie.'
        : 'Recupero in superficie — respira con calma.';
      if (idx > 0) {
        MarineAudio.playSurface();
      }
    }

    updateTimerVisuals(phaseDurationMs);
  }

  function updateTimerVisuals(remMs) {
    const p = phases[currentPhaseIdx];
    if (!p) return;

    const secCeil = Math.ceil(remMs / 1000);
    el.diveClock.textContent = formatMMSS(secCeil);

    // Non ridisegna il tentacolo se lo schermo è completamente nero OLED
    const isHiddenBlackout = el.diveOverlay.classList.contains('abyss-blackout') && !el.diveOverlay.classList.contains('abyss-peek');
    if (!isHiddenBlackout) {
      const progress = Math.max(0, Math.min(1, remMs / phaseDurationMs));
      renderTentacle(progress);
    }

    if (p.type !== 'APNEA') {
      if (remMs <= 10000) {
        el.diveOverlay.classList.add('phase-warn');
        el.phaseLabel.textContent = 'PREPARA IL RESPIRO';
        const descent = 1 - (remMs / 10000);
        el.depthVeil.style.opacity = (descent * 0.94).toFixed(3);
      } else {
        el.diveOverlay.classList.remove('phase-warn');
        el.depthVeil.style.opacity = '0';
      }
    }
  }

  function smoothTentacleLoop() {
    if (!isRunning) return;
    if (!isPaused) {
      const rem = Math.max(0, phaseEndTime - Date.now());
      const isHiddenBlackout = el.diveOverlay.classList.contains('abyss-blackout') && !el.diveOverlay.classList.contains('abyss-peek');
      if (!isHiddenBlackout && phaseDurationMs > 0) {
        renderTentacle(rem / phaseDurationMs);
      }
    }
    tentacleRaf = requestAnimationFrame(smoothTentacleLoop);
  }

  function tickTimer() {
    if (!isRunning || isPaused) return;
    const now = Date.now();
    remainingMs = phaseEndTime - now;

    if (remainingMs <= 0) {
      const finishedPhase = phases[currentPhaseIdx];
      if (finishedPhase.type === 'APNEA') {
        completedRepsCount++;
        completedApneaSec += finishedPhase.duration;
      } else if (finishedPhase.type === 'REST') {
        completedRestSec += finishedPhase.duration;
      }

      if (currentPhaseIdx + 1 < phases.length) {
        enterPhase(currentPhaseIdx + 1);
      } else {
        completeSession(false);
      }
      return;
    }

    const p = phases[currentPhaseIdx];
    const secCeil = Math.ceil(remainingMs / 1000);

    if (secCeil !== lastBeepSec) {
      lastBeepSec = secCeil;

      if (p.type !== 'APNEA') {
        if (secCeil === 10) {
          MarineAudio.playBubbles(6, false);
        } else if (secCeil <= 5 && secCeil >= 1) {
          MarineAudio.playSonarTick(secCeil);
        }
      } else {
        if (!cueTriggered && p.duration >= 25 && secCeil === 20) {
          cueTriggered = true;
          MarineAudio.playCue(settings.cueSound);
        }
      }
    }

    updateTimerVisuals(remainingMs);
  }

  async function startDive() {
    MarineAudio.init();
    await requestMotionPermissionIfNeeded();
    await acquireWakeLock();

    phases = buildPhases(settings.prepSec, settings.apneaSec, settings.effectiveReps);
    completedRepsCount = 0;
    completedApneaSec = 0;
    completedRestSec = 0;
    isRunning = true;
    isPaused = false;
    el.btnPause.textContent = 'Pausa';
    el.diveOverlay.classList.remove('hidden');
    document.body.style.overflow = 'hidden';

    startAntiBurnInShift();
    window.addEventListener('devicemotion', handleDeviceMotion);
    enterPhase(0);
    timerInterval = setInterval(tickTimer, 100);
    cancelAnimationFrame(tentacleRaf);
    tentacleRaf = requestAnimationFrame(smoothTentacleLoop);
  }

  function pauseForModal() {
    if (!isPaused) {
      isPaused = true;
      remainingMs = Math.max(0, phaseEndTime - Date.now());
      el.btnPause.textContent = 'Riprendi';
    }
  }

  function togglePause() {
    if (!isRunning) return;
    isPaused = !isPaused;
    if (isPaused) {
      remainingMs = Math.max(0, phaseEndTime - Date.now());
      el.btnPause.textContent = 'Riprendi';
      el.diveOverlay.classList.add('abyss-peek');
      clearTimeout(peekTimer);
    } else {
      phaseEndTime = Date.now() + remainingMs;
      el.btnPause.textContent = 'Pausa';
      if (el.diveOverlay.classList.contains('abyss-blackout')) {
        peekAbyssDisplay();
      }
    }
  }

  function openAbortDialog() {
    pauseForModal();
    const p = phases[currentPhaseIdx];
    const elapsedCurrentApnea = (p && p.type === 'APNEA')
      ? Math.max(0, Math.floor((phaseDurationMs - remainingMs) / 1000))
      : 0;
    const totalApneaSoFar = completedApneaSec + elapsedCurrentApnea;

    if (totalApneaSoFar >= 5) {
      el.btnAbortSave.classList.remove('hidden');
      const detail = completedRepsCount > 0 && elapsedCurrentApnea >= 5
        ? `${completedRepsCount} ${completedRepsCount === 1 ? 'apnea completata' : 'apnee completate'} + ${formatMMSS(elapsedCurrentApnea)} in corso.`
        : completedRepsCount > 0
          ? `${completedRepsCount} su ${settings.effectiveReps} apnee completate (${formatMMSS(totalApneaSoFar)} totali).`
          : `Prima apnea interrotta a ${formatMMSS(elapsedCurrentApnea)}.`;
      el.abortSummary.textContent = `Finora hai registrato: ${detail} Vuoi salvare comunque il progresso nello storico e nel grafico?`;
    } else {
      el.btnAbortSave.classList.add('hidden');
      el.abortSummary.textContent = 'Nessuna apnea registrata finora. Vuoi uscire dalla tabella?';
    }

    el.abortModal.classList.remove('hidden');
  }

  function stopDive(aborted = true) {
    isRunning = false;
    isPaused = false;
    clearInterval(timerInterval);
    cancelAnimationFrame(tentacleRaf);
    clearTimeout(blackoutTimer);
    clearTimeout(peekTimer);
    stopAntiBurnInShift();
    releaseWakeLock();
    window.removeEventListener('devicemotion', handleDeviceMotion);

    el.diveOverlay.classList.add('hidden');
    el.diveOverlay.classList.remove('phase-warn', 'phase-apnea', 'abyss-blackout', 'abyss-peek');
    el.depthVeil.style.opacity = '0';
    el.abortModal.classList.add('hidden');
    document.body.style.overflow = '';

    if (aborted) pendingSession = null;
  }

  function completeSession(isPartial = false) {
    const p = phases[currentPhaseIdx];
    const elapsedCurrentApnea = (isPartial && p && p.type === 'APNEA')
      ? Math.max(0, Math.floor((phaseDurationMs - remainingMs) / 1000))
      : 0;

    if (!isPartial) MarineAudio.playSurface();
    stopDive(false);

    const plannedReps = settings.effectiveReps;
    const plannedApnea = settings.apneaSec;
    const prepSec = settings.prepSec;

    let totalApneaSec, repsDone, singleApneaMetric, workRestSec, partialExtraSec = 0;

    if (!isPartial) {
      repsDone = plannedReps;
      singleApneaMetric = plannedApnea;
      totalApneaSec = plannedReps * plannedApnea;
      workRestSec = calcRestSum(plannedReps);
    } else {
      partialExtraSec = elapsedCurrentApnea >= 5 ? elapsedCurrentApnea : 0;
      repsDone = completedRepsCount;
      totalApneaSec = completedApneaSec + partialExtraSec;
      singleApneaMetric = repsDone > 0 ? plannedApnea : partialExtraSec;
      workRestSec = completedRestSec;
    }

    const workTimeSec = totalApneaSec + workRestSec;
    const density = workTimeSec > 0 ? Math.round((totalApneaSec / workTimeSec) * 1000) / 10 : 100;
    const firstRest = plannedReps > 1 ? MIN_REST + STEP_REST * (plannedReps - 2) : 0;

    pendingSession = {
      id: Date.now(),
      dateISO: new Date().toISOString(),
      partial: isPartial,
      prepSec,
      apneaSec: singleApneaMetric,
      plannedApneaSec: plannedApnea,
      reps: isPartial ? repsDone : plannedReps,
      plannedReps,
      partialExtraSec,
      firstRestSec: firstRest,
      totalApneaSec,
      totalDurationSec: prepSec + workTimeSec,
      density,
      note: ''
    };

    el.finishTitle.textContent = isPartial ? 'Sessione parziale' : 'Tabella completata';
    el.finishStats.innerHTML = `
      <div><strong>Schema:</strong> ${formatSessionSchema(pendingSession)}</div>
      <div><strong>Apnea totale:</strong> ${formatMMSS(totalApneaSec)}</div>
      <div><strong>Densità CO2:</strong> ${density}%</div>
    `;
    el.sessionNote.value = '';
    el.finishModal.classList.remove('hidden');
  }

  function formatSessionSchema(s) {
    if (!s.partial) {
      return `${s.reps} × ${formatMMSS(s.apneaSec)}${s.reps > 1 ? ` (rest ${formatShortTime(s.firstRestSec)} → 0:15)` : ''}`;
    }
    if (s.reps > 0 && s.partialExtraSec > 0) {
      return `${s.reps}/${s.plannedReps} × ${formatMMSS(s.apneaSec)} + ${formatShortTime(s.partialExtraSec)}`;
    }
    if (s.reps > 0) {
      return `${s.reps}/${s.plannedReps} × ${formatMMSS(s.apneaSec)}`;
    }
    return `1ª apnea fino a ${formatMMSS(s.apneaSec)}`;
  }

  // =========================================================
  // 7. GRAFICO PROPORZIONATO ANIMATO (SVG) + FORMULE & STORICO
  // =========================================================
  const METRIC_META = {
    apnea: {
      title: 'Durata singola apnea',
      infoHtml: `
        <div>Durata della singola apnea mantenuta nella sessione (per sessioni interrotte alla 1ª ripetizione mostra il tempo raggiunto).</div>
        <div class="math-formula">
          <span>T<sub>apnea</sub> &nbsp;[min:sec]</span>
        </div>
        <span class="math-note">Indicatore diretto del carico ipercapnico per singola ripetizione.</span>
      `,
      getValue: s => s.apneaSec,
      format: v => formatMMSS(v)
    },
    totalApnea: {
      title: 'Tempo totale in apnea',
      infoHtml: `
        <div>Somma complessiva del tempo trascorso senza respirare durante l'intera sessione.</div>
        <div class="math-formula">
          <span>T<sub>tot,apnea</sub> = &Sigma;<sub>i=1..N</sub> T<sub>apnea,i</sub></span>
        </div>
        <span class="math-note">Per una tabella completa vale N &times; T<sub>apnea</sub>; per una parziale somma anche i secondi dell'ultima apnea interrotta.</span>
      `,
      getValue: s => s.totalApneaSec,
      format: v => formatMMSS(v)
    },
    density: {
      title: 'Densità CO2 (%)',
      infoHtml: `
        <div>Percentuale di tempo in apnea rispetto al tempo lavorativo totale (esclusa la preparazione iniziale).</div>
        <div class="math-formula">
          <span>D<sub>CO2</sub> =</span>
          <span class="math-frac">
            <span class="math-num">T<sub>tot,apnea</sub></span>
            <span class="math-den">T<sub>tot,apnea</sub> + &Sigma; R<sub>k</sub></span>
          </span>
          <span>&times; 100</span>
        </div>
        <span class="math-note">Sale all'aumentare dell'apnea o al ridursi dei recuperi R<sub>k</sub>: misura quanto è "denso" lo stimolo ipercapnico.</span>
      `,
      getValue: s => s.density,
      format: v => `${v.toFixed(1)}%`
    }
  };

  function updateMetricInfo() {
    const meta = METRIC_META[activeMetric];
    el.chartTitle.textContent = meta.title;
    el.chartInfoBox.innerHTML = meta.infoHtml;
  }

  function renderChart(animate = true) {
    const meta = METRIC_META[activeMetric];
    el.chartCount.textContent = `${history.length} ${history.length === 1 ? 'sessione' : 'sessioni'}`;
    el.chartTooltip.classList.add('hidden');

    if (history.length === 0) {
      el.progressSvg.innerHTML = '';
      el.chartEmpty.classList.remove('hidden');
      chartAnimValues = [];
      return;
    }

    el.chartEmpty.classList.add('hidden');
    const data = [...history].slice(-20);
    const targetVals = data.map(meta.getValue);

    const maxVal = Math.max(...targetVals);
    const minVal = Math.min(...targetVals);
    const padRange = maxVal === minVal ? (maxVal * 0.25 || 15) : (maxVal - minVal) * 0.22;
    const yMax = maxVal + padRange;
    const yMin = Math.max(0, minVal - padRange);

    const targetNorm = targetVals.map(v => (v - yMin) / (yMax - yMin || 1));

    if (!animate || chartAnimValues.length !== targetNorm.length) {
      chartAnimValues = targetNorm.slice();
      drawSvgFrame(data, targetVals, chartAnimValues, yMin, yMax, meta);
      return;
    }

    const startNorm = chartAnimValues.slice();
    const startTime = performance.now();
    const duration = 420;

    cancelAnimationFrame(chartAnimFrame);
    function step(now) {
      const t = Math.min(1, (now - startTime) / duration);
      const ease = 1 - Math.pow(1 - t, 3);
      chartAnimValues = startNorm.map((s, i) => s + (targetNorm[i] - s) * ease);
      drawSvgFrame(data, targetVals, chartAnimValues, yMin, yMax, meta);
      if (t < 1) {
        chartAnimFrame = requestAnimationFrame(step);
      }
    }
    chartAnimFrame = requestAnimationFrame(step);
  }

  function drawSvgFrame(data, rawVals, normVals, yMin, yMax, meta) {
    // Dimensioni reali del contenitore: impedisce qualsiasi deformazione/stretching
    const W = Math.max(280, Math.round(el.chartStage.clientWidth || 560));
    const H = Math.max(200, Math.round(el.chartStage.clientHeight || 240));
    el.progressSvg.setAttribute('viewBox', `0 0 ${W} ${H}`);

    const padL = 56, padR = 26, padT = 28, padB = 34;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    // Margine orizzontale intelligente quando ci sono pochissimi punti (2-3 sessioni)
    const sideInset = data.length === 2 ? plotW * 0.22 : data.length === 3 ? plotW * 0.12 : 0;
    const usableW = Math.max(40, plotW - sideInset * 2);

    const pts = normVals.map((nv, i) => {
      const x = data.length === 1
        ? padL + plotW / 2
        : padL + sideInset + (i / (data.length - 1)) * usableW;
      const y = padT + plotH * (1 - nv);
      return { x, y, raw: rawVals[i], session: data[i] };
    });

    let gridHtml = '';
    [0, 0.5, 1].forEach(frac => {
      const y = padT + plotH * (1 - frac);
      const val = yMin + (yMax - yMin) * frac;
      gridHtml += `
        <line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="rgba(196,246,255,0.14)" stroke-dasharray="4 4"/>
        <text x="${padL - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="#bceaf5" font-size="11">${meta.format(val)}</text>
      `;
    });

    let pathHtml = '';
    if (pts.length === 1) {
      const p = pts[0];
      pathHtml = `
        <line x1="${padL}" y1="${p.y.toFixed(1)}" x2="${W - padR}" y2="${p.y.toFixed(1)}" stroke="rgba(103,243,222,0.35)" stroke-dasharray="5 5"/>
        <line x1="${p.x.toFixed(1)}" y1="${p.y.toFixed(1)}" x2="${p.x.toFixed(1)}" y2="${(padT + plotH).toFixed(1)}" stroke="rgba(103,243,222,0.45)" stroke-width="2"/>
        <rect x="${(p.x - 32).toFixed(1)}" y="${(p.y - 30).toFixed(1)}" width="64" height="20" rx="10" fill="rgba(4,28,44,0.88)" stroke="#67f3de" stroke-width="1"/>
        <text x="${p.x.toFixed(1)}" y="${(p.y - 16).toFixed(1)}" text-anchor="middle" fill="#ffffff" font-size="11" font-weight="700">${meta.format(p.raw)}</text>
      `;
    } else {
      const lineD = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
      const areaD = `${lineD} L ${pts[pts.length - 1].x.toFixed(1)} ${(padT + plotH).toFixed(1)} L ${pts[0].x.toFixed(1)} ${(padT + plotH).toFixed(1)} Z`;
      pathHtml = `
        <defs>
          <linearGradient id="seaArea" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#67f3de" stop-opacity="0.4"/>
            <stop offset="100%" stop-color="#0ea5e9" stop-opacity="0.03"/>
          </linearGradient>
        </defs>
        <path d="${areaD}" fill="url(#seaArea)"/>
        <path d="${lineD}" fill="none" stroke="#67f3de" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>
      `;
    }

    let dotsHtml = '';
    const maxLabels = Math.max(2, Math.floor(plotW / 72));
    const stepLabel = Math.max(1, Math.ceil(pts.length / maxLabels));

    pts.forEach((p, idx) => {
      const d = new Date(p.session.dateISO);
      const dateStr = `${d.getDate()}/${d.getMonth() + 1}`;
      if (idx % stepLabel === 0 || idx === pts.length - 1) {
        dotsHtml += `<text x="${p.x.toFixed(1)}" y="${H - 10}" text-anchor="middle" fill="#bceaf5" font-size="11">${dateStr}</text>`;
      }

      const strokeCol = p.session.partial ? '#fbbf24' : '#67f3de';
      dotsHtml += `
        <circle class="chart-dot" data-idx="${idx}" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="5.8"
          fill="#073954" stroke="${strokeCol}" stroke-width="2.5" style="cursor:pointer"/>
      `;
    });

    el.progressSvg.innerHTML = gridHtml + pathHtml + dotsHtml;

    el.progressSvg.querySelectorAll('.chart-dot').forEach(dot => {
      dot.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const i = Number(dot.dataset.idx);
        const s = data[i];
        const dStr = new Date(s.dateISO).toLocaleDateString('it-IT', { day: '2-digit', month: 'short' });
        const partTxt = s.partial ? ' · Parziale' : '';
        el.chartTooltip.innerHTML = `<strong>${dStr}</strong> · ${meta.format(rawVals[i])}${partTxt} <span style="opacity:.78">(${formatSessionSchema(s)})</span>`;
        el.chartTooltip.classList.remove('hidden');
      });
    });
  }

  function renderHistoryList() {
    if (history.length === 0) {
      el.historyList.innerHTML = '<p class="empty-history">Nessuna sessione salvata finora.</p>';
      return;
    }

    el.historyList.innerHTML = '';
    [...history].reverse().forEach(s => {
      const d = new Date(s.dateISO);
      const dateFormatted = d.toLocaleDateString('it-IT', {
        day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'
      });

      const item = document.createElement('div');
      item.className = 'history-item';
      item.innerHTML = `
        <div class="hist-main">
          <div class="hist-date-row">
            <span class="hist-date">${dateFormatted}</span>
            ${s.partial ? '<span class="partial-badge">Parziale</span>' : ''}
          </div>
          <span class="hist-schema">${formatSessionSchema(s)}</span>
          <span class="hist-sub">Apnea tot: ${formatMMSS(s.totalApneaSec)} · Densità CO2: ${s.density}%</span>
          ${s.note ? `<span class="hist-note">“${escapeHtml(s.note)}”</span>` : ''}
        </div>
        <button class="del-btn" title="Elimina sessione" aria-label="Elimina sessione">×</button>
      `;

      item.querySelector('.del-btn').addEventListener('click', () => {
        if (confirm('Eliminare questa sessione dallo storico?')) {
          history = history.filter(h => h.id !== s.id);
          saveHistory();
          renderHistoryList();
          renderChart(true);
        }
      });

      el.historyList.appendChild(item);
    });
  }

  function escapeHtml(str) {
    return str.replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  }

  // =========================================================
  // 8. EVENT LISTENERS
  // =========================================================
  function bindEvents() {
    // Menu selettore suono animale -20s
    el.btnSoundPicker.addEventListener('click', (e) => {
      e.stopPropagation();
      spawnTouchBubbles(e.clientX, e.clientY, 4, true);
      const isHidden = el.soundMenu.classList.toggle('hidden');
      el.btnSoundPicker.setAttribute('aria-expanded', String(!isHidden));
    });

    el.soundOpts.forEach(opt => {
      opt.addEventListener('click', (e) => {
        e.stopPropagation();
        settings.cueSound = opt.dataset.sound;
        syncSoundUI();
        saveSettings();
        el.soundMenu.classList.add('hidden');
        el.btnSoundPicker.setAttribute('aria-expanded', 'false');
        MarineAudio.playCue(settings.cueSound);
      });
    });

    document.addEventListener('click', () => {
      el.soundMenu.classList.add('hidden');
      el.btnSoundPicker.setAttribute('aria-expanded', 'false');
    });

    // Selezione diretta cliccando sui box Ripetizioni / Tempo disponibile
    [el.boxReps, el.boxTime].forEach(box => {
      box.addEventListener('click', (e) => {
        const targetMode = box.dataset.selectMode;
        if (settings.mode === targetMode) return;
        spawnTouchBubbles(e.clientX, e.clientY, 5, true);
        settings.mode = targetMode;
        if (targetMode === 'time') {
          settings.totalBudgetMin = Math.max(5, Math.ceil(settings.effectiveTotalSec / 300) * 5);
        } else {
          settings.reps = settings.effectiveReps;
        }
        syncInputsFromSettings();
      });
    });

    // Pulsanti stepper (- / +)
    document.querySelectorAll('.step-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        if (btn.disabled) return;
        e.stopPropagation();
        spawnTouchBubbles(e.clientX, e.clientY, 4, true);

        const parent = btn.closest('[data-target]');
        const target = parent.dataset.target;
        const delta = Number(btn.dataset.step);

        if (target === 'prep') {
          settings.prepSec = Math.max(0, Math.min(900, settings.prepSec + delta));
        } else if (target === 'apnea') {
          settings.apneaSec = Math.max(15, Math.min(900, settings.apneaSec + delta));
        } else if (target === 'reps') {
          settings.reps = Math.max(1, Math.min(20, settings.reps + delta));
        } else if (target === 'total') {
          const snapped = Math.round(settings.totalBudgetMin / 5) * 5;
          settings.totalBudgetMin = Math.max(5, Math.min(90, snapped + delta));
        }
        syncInputsFromSettings();
      });
    });

    // Input diretti da tastiera
    const readTimeInputs = (minEl, secEl, minVal, maxVal) => {
      const m = Math.max(0, parseInt(minEl.value, 10) || 0);
      const s = Math.max(0, Math.min(59, parseInt(secEl.value, 10) || 0));
      return Math.max(minVal, Math.min(maxVal, m * 60 + s));
    };

    [el.prepMin, el.prepSec].forEach(inp => inp.addEventListener('change', () => {
      settings.prepSec = readTimeInputs(el.prepMin, el.prepSec, 0, 900);
      syncInputsFromSettings();
    }));

    [el.apneaMin, el.apneaSec].forEach(inp => inp.addEventListener('change', () => {
      settings.apneaSec = readTimeInputs(el.apneaMin, el.apneaSec, 15, 900);
      syncInputsFromSettings();
    }));

    el.repsVal.addEventListener('change', () => {
      settings.reps = Math.max(1, Math.min(20, parseInt(el.repsVal.value, 10) || 1));
      syncInputsFromSettings();
    });

    el.totalMin.addEventListener('change', () => {
      const raw = parseInt(el.totalMin.value, 10) || 5;
      settings.totalBudgetMin = Math.max(5, Math.min(90, Math.round(raw / 5) * 5));
      syncInputsFromSettings();
    });

    // Avvio, Pausa, Interruzione Timer
    el.btnStart.addEventListener('click', (e) => {
      spawnTouchBubbles(e.clientX, e.clientY, 9, true);
      startDive();
    });

    el.btnPause.addEventListener('click', (e) => {
      e.stopPropagation();
      togglePause();
    });

    el.btnStop.addEventListener('click', (e) => {
      e.stopPropagation();
      openAbortDialog();
    });

    // Pulsanti Modale Interruzione
    el.btnAbortResume.addEventListener('click', () => {
      el.abortModal.classList.add('hidden');
      togglePause();
    });

    el.btnAbortDiscard.addEventListener('click', () => {
      stopDive(true);
    });

    el.btnAbortSave.addEventListener('click', () => {
      el.abortModal.classList.add('hidden');
      completeSession(true);
    });

    // Tap su schermo nero in apnea per sbirciare 4s
    el.diveOverlay.addEventListener('click', () => {
      if (el.diveOverlay.classList.contains('abyss-blackout')) {
        peekAbyssDisplay();
      }
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && isRunning) {
        acquireWakeLock();
      }
    });

    // Modale fine / salvataggio sessione
    el.btnDiscard.addEventListener('click', () => {
      pendingSession = null;
      el.finishModal.classList.add('hidden');
    });

    el.btnSaveSession.addEventListener('click', (e) => {
      spawnTouchBubbles(e.clientX, e.clientY, 6, true);
      if (pendingSession) {
        pendingSession.note = el.sessionNote.value.trim();
        history.push(pendingSession);
        saveHistory();
        renderHistoryList();
        renderChart(true);
        pendingSession = null;
      }
      el.finishModal.classList.add('hidden');
    });

    // Metriche Grafico & Info (i)
    el.metricBtns.forEach(btn => {
      btn.addEventListener('click', (e) => {
        spawnTouchBubbles(e.clientX, e.clientY, 4, true);
        el.metricBtns.forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        activeMetric = btn.dataset.metric;
        updateMetricInfo();
        renderChart(true);
      });
    });

    el.btnChartInfo.addEventListener('click', (e) => {
      spawnTouchBubbles(e.clientX, e.clientY, 3, true);
      const hidden = el.chartInfoBox.classList.toggle('hidden');
      el.btnChartInfo.setAttribute('aria-expanded', String(!hidden));
    });

    // Ridisegna il grafico proporzionato quando cambia la larghezza dello schermo
    if (typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(() => renderChart(false)).observe(el.chartStage);
    } else {
      window.addEventListener('resize', () => renderChart(false));
    }

    // Export / Import JSON
    el.btnExport.addEventListener('click', () => {
      const payload = JSON.stringify({ version: 2, settings, history }, null, 2);
      const blob = new Blob([payload], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `apnea-co2-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
    });

    el.inputImport.addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(reader.result);
          const imported = Array.isArray(parsed) ? parsed : parsed.history;
          if (!Array.isArray(imported)) throw new Error('Formato non valido');
          const existingIds = new Set(history.map(h => h.id));
          imported.forEach(item => {
            if (item && item.id && !existingIds.has(item.id)) history.push(item);
          });
          history.sort((a, b) => new Date(a.dateISO) - new Date(b.dateISO));
          saveHistory();
          renderHistoryList();
          renderChart(true);
          alert('Backup importato con successo.');
        } catch (_) {
          alert('File JSON non valido.');
        }
      };
      reader.readAsText(file);
      e.target.value = '';
    });
  }

  // =========================================================
  // 9. AVVIO & SERVICE WORKER
  // =========================================================
  loadData();
  createMarineLife();
  createAmbientBubbles();
  initTentacleGhost();
  bindEvents();
  syncSoundUI();
  syncInputsFromSettings();
  updateMetricInfo();
  renderHistoryList();
  renderChart(false);

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    });
  }
})();
