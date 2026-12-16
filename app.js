(() => {
  'use strict';

  const STEP_REST = 15;
  const MIN_REST = 15;
  const APP_VERSION = '1.9';
  const APP_UPDATED = '16 dic 2026';
  const STORAGE_SETTINGS = 'apnea_co2_settings_v2';
  const STORAGE_HISTORY = 'apnea_co2_history_v1';

  const SOUND_LABELS = {
    random: 'Casuale',
    whale: 'Balena',
    dolphin: 'Delfino',
    spermwhale: 'Capodoglio',
    orca: 'Orca',
    beluga: 'Beluga',
    seal: 'Foca',
    walrus: 'Tricheco',
    grouper: 'Cernia',
    seabass: 'Branzino',
    sonar: 'Sonar',
    none: 'Nessuno'
  };

  const RANDOM_POOL = [
    'whale', 'dolphin', 'spermwhale', 'orca', 'beluga',
    'seal', 'walrus', 'grouper', 'seabass', 'sonar'
  ];

  // --- STATO APPLICAZIONE ---
  let settings = {
    prepSec: 60,
    apneaSec: 120,
    mode: 'reps',      // 'reps' | 'time'
    reps: 6,
    totalBudgetMin: 15,
    cueSound: 'whale',
    cueAdvanceSec: 20
  };

  let history = [];
  let activeMetric = 'apnea';
  let chartAnimValues = [];
  let chartAnimFrame = null;
  let lastRandomSound = null;

  // Stato Timer & Progresso
  let phases = [];
  let currentPhaseIdx = 0;
  let phaseEndTime = 0;
  let phaseDurationMs = 0;
  let remainingMs = 0;
  let totalSessionDurationMs = 1;
  let elapsedBeforePhaseMs = 0;

  let isRunning = false;
  let isPaused = false;
  let systemBarsAreBlack = false;
  let timerInterval = null;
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

  // --- STATO FISICO CONTINUO DEL CAPODOGLIO (ZERO TELETRASPORTO) ---
  const whaleState = {
    x: 200,
    y: 90,
    dir: 1,              // 1 = destra, -1 = sinistra
    flipY: 1,            // interpolato fluidamente tra 1 e -1 durante le virate
    angle: 0,            // radianti
    targetY: 92,
    surfaceTimer: 6.5,   // secondi alla prossima emersione per respirare
    breaching: false,
    breachTimer: 0,
    spoutShown: false,
    diveStartX: 200,
    diveStartY: 90,
    diveBottomX: 300,
    diveBottomY: 500,
    diveEndX: 250,
    diveEndY: 64,
    diveWobbleAmp: 22,
    diveWobbleFreq: 2.2
  };
  let lastGlobalTs = 0;
  let lastWhalePaintTs = 0;

  // --- ELEMENTI DOM ---
  const el = {
    metaThemeColor: document.getElementById('meta-theme-color'),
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
    sequenceChartWrap: document.getElementById('sequence-chart-wrap'),
    sequenceSvg: document.getElementById('sequence-svg'),
    sequenceDetail: document.getElementById('sequence-detail'),
    btnStart: document.getElementById('btn-start'),

    // Dialog Impostazioni
    btnSettings: document.getElementById('btn-settings'),
    settingsDialog: document.getElementById('settings-dialog'),
    cueAdvanceVal: document.getElementById('cue-advance-val'),
    cueAdvanceBadge: document.getElementById('cue-advance-badge'),
    currentSoundLabel: document.getElementById('current-sound-label'),
    soundOpts: document.querySelectorAll('.sound-opt'),
    appVersionInfo: document.getElementById('app-version-info'),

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

    // Timer, Oblò Polpo & Capodoglio
    diveOverlay: document.getElementById('dive-overlay'),
    depthVeil: document.getElementById('depth-veil'),
    whaleMover: document.getElementById('whale-mover'),
    whaleSpout: document.getElementById('whale-spout'),
    octopusMover: document.getElementById('octopus-mover'),
    timerCore: document.getElementById('timer-core'),
    phaseLabel: document.getElementById('dive-phase-label'),
    repLabel: document.getElementById('dive-rep-label'),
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
    noiseBuffer: null,

    init() {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      if (!this.ctx) this.ctx = new AudioCtx();
      if (this.ctx.state === 'suspended') this.ctx.resume();
    },

    getNoiseBuffer() {
      if (!this.ctx) return null;
      if (this.noiseBuffer) return this.noiseBuffer;
      const len = Math.floor(this.ctx.sampleRate * 0.4);
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      this.noiseBuffer = buf;
      return buf;
    },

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

    playCountdownTick(secLeft) {
      this.init();
      if (!this.ctx) return;
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();

      const freq = 390 + (5 - secLeft) * 32;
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

    playCue(type) {
      if (type === 'none') return;
      this.init();
      if (!this.ctx) return;

      let chosen = type;
      if (type === 'random') {
        const candidates = RANDOM_POOL.filter(id => id !== lastRandomSound);
        chosen = candidates[Math.floor(Math.random() * candidates.length)];
        lastRandomSound = chosen;
      }

      const map = {
        whale: () => this._whale(),
        dolphin: () => this._dolphin(),
        spermwhale: () => this._spermWhale(),
        orca: () => this._orca(),
        beluga: () => this._beluga(),
        seal: () => this._seal(),
        walrus: () => this._walrus(),
        grouper: () => this._grouper(),
        seabass: () => this._seabass(),
        sonar: () => this._sonarDeep()
      };
      if (map[chosen]) map[chosen]();
    },

    // 1. Balena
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

    // 2. Delfino
    _dolphin() {
      const now = this.ctx.currentTime;
      for (let i = 0; i < 6; i++) {
        const t = now + i * 0.042;
        const cOsc = this.ctx.createOscillator();
        const cGain = this.ctx.createGain();
        cOsc.type = 'triangle';
        cOsc.frequency.setValueAtTime(2500 + i * 90, t);
        cOsc.frequency.exponentialRampToValueAtTime(900, t + 0.015);
        cGain.gain.setValueAtTime(0.001, t);
        cGain.gain.linearRampToValueAtTime(0.09, t + 0.003);
        cGain.gain.exponentialRampToValueAtTime(0.001, t + 0.018);
        cOsc.connect(cGain);
        cGain.connect(this.ctx.destination);
        cOsc.start(t);
        cOsc.stop(t + 0.02);
      }
      const start = now + 0.28;
      const osc = this.ctx.createOscillator();
      const lfo = this.ctx.createOscillator();
      const lfoGain = this.ctx.createGain();
      const gain = this.ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(1650, start);
      osc.frequency.exponentialRampToValueAtTime(2700, start + 0.28);
      osc.frequency.exponentialRampToValueAtTime(2050, start + 0.52);
      osc.frequency.exponentialRampToValueAtTime(2950, start + 0.78);

      lfo.frequency.setValueAtTime(22, start);
      lfoGain.gain.setValueAtTime(42, start);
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

    // 3. Capodoglio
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

    // 4. Orca
    _orca() {
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const mod = this.ctx.createOscillator();
      const modGain = this.ctx.createGain();
      const bp = this.ctx.createBiquadFilter();
      const gain = this.ctx.createGain();

      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(480, now);
      osc.frequency.exponentialRampToValueAtTime(920, now + 0.32);
      osc.frequency.exponentialRampToValueAtTime(790, now + 0.95);
      osc.frequency.exponentialRampToValueAtTime(510, now + 1.38);

      mod.frequency.setValueAtTime(34, now);
      modGain.gain.setValueAtTime(18, now);
      mod.connect(modGain);
      modGain.connect(osc.frequency);

      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1250, now);
      bp.frequency.exponentialRampToValueAtTime(1650, now + 0.4);
      bp.frequency.exponentialRampToValueAtTime(980, now + 1.38);
      bp.Q.setValueAtTime(3.8, now);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.24, now + 0.1);
      gain.gain.setValueAtTime(0.2, now + 1.05);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 1.45);

      osc.connect(bp);
      bp.connect(gain);
      gain.connect(this.ctx.destination);

      mod.start(now);
      osc.start(now);
      mod.stop(now + 1.5);
      osc.stop(now + 1.5);
    },

    // 5. Beluga
    _beluga() {
      const now = this.ctx.currentTime;
      const chirps = [
        { t: 0, f1: 1900, f2: 2800, d: 0.14 },
        { t: 0.18, f1: 2500, f2: 1850, d: 0.13 },
        { t: 0.35, f1: 2100, f2: 3300, d: 0.19 },
        { t: 0.6, f1: 2950, f2: 2300, d: 0.22 }
      ];
      chirps.forEach(c => {
        const start = now + c.t;
        const osc = this.ctx.createOscillator();
        const lfo = this.ctx.createOscillator();
        const lfoGain = this.ctx.createGain();
        const gain = this.ctx.createGain();

        osc.type = 'sine';
        osc.frequency.setValueAtTime(c.f1, start);
        osc.frequency.exponentialRampToValueAtTime(c.f2, start + c.d);

        lfo.frequency.setValueAtTime(42, start);
        lfoGain.gain.setValueAtTime(75, start);
        lfo.connect(lfoGain);
        lfoGain.connect(osc.frequency);

        gain.gain.setValueAtTime(0.001, start);
        gain.gain.linearRampToValueAtTime(0.11, start + 0.025);
        gain.gain.exponentialRampToValueAtTime(0.001, start + c.d);

        osc.connect(gain);
        gain.connect(this.ctx.destination);
        lfo.start(start);
        osc.start(start);
        lfo.stop(start + c.d + 0.02);
        osc.stop(start + c.d + 0.02);
      });
    },

    // 6. Foca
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

    // 7. Tricheco (doppio grugnito gutturale grave + colpi sordi)
    _walrus() {
      const now = this.ctx.currentTime;

      [
        { t: 0,    fStart: 138, fEnd: 92,  dur: 0.42 },
        { t: 0.52, fStart: 126, fEnd: 84,  dur: 0.46 }
      ].forEach(g => {
        const start = now + g.t;
        const osc = this.ctx.createOscillator();
        const growl = this.ctx.createOscillator();
        const growlGain = this.ctx.createGain();
        const lp = this.ctx.createBiquadFilter();
        const gain = this.ctx.createGain();

        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(g.fStart, start);
        osc.frequency.exponentialRampToValueAtTime(g.fEnd, start + g.dur);

        growl.type = 'sine';
        growl.frequency.setValueAtTime(36, start);
        growlGain.gain.setValueAtTime(22, start);
        growl.connect(growlGain);
        growlGain.connect(osc.frequency);

        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(340, start);
        lp.Q.setValueAtTime(2.2, start);

        gain.gain.setValueAtTime(0.001, start);
        gain.gain.linearRampToValueAtTime(0.38, start + 0.04);
        gain.gain.exponentialRampToValueAtTime(0.001, start + g.dur);

        osc.connect(lp);
        lp.connect(gain);
        gain.connect(this.ctx.destination);

        growl.start(start);
        osc.start(start);
        growl.stop(start + g.dur + 0.03);
        osc.stop(start + g.dur + 0.03);
      });

      [1.08, 1.32].forEach(offset => {
        const t = now + offset;
        const knock = this.ctx.createOscillator();
        const bp = this.ctx.createBiquadFilter();
        const kGain = this.ctx.createGain();

        knock.type = 'triangle';
        knock.frequency.setValueAtTime(310, t);
        knock.frequency.exponentialRampToValueAtTime(115, t + 0.055);

        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(260, t);
        bp.Q.setValueAtTime(2.5, t);

        kGain.gain.setValueAtTime(0.001, t);
        kGain.gain.linearRampToValueAtTime(0.32, t + 0.006);
        kGain.gain.exponentialRampToValueAtTime(0.001, t + 0.08);

        knock.connect(bp);
        bp.connect(kGain);
        kGain.connect(this.ctx.destination);
        knock.start(t);
        knock.stop(t + 0.09);
      });
    },

    // 8. Cernia
    _grouper() {
      const now = this.ctx.currentTime;
      [0, 0.38].forEach((offset, idx) => {
        const t = now + offset;
        const osc = this.ctx.createOscillator();
        const filter = this.ctx.createBiquadFilter();
        const gain = this.ctx.createGain();

        osc.type = 'triangle';
        osc.frequency.setValueAtTime(idx === 0 ? 148 : 132, t);
        osc.frequency.exponentialRampToValueAtTime(76, t + 0.22);

        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(280, t);

        gain.gain.setValueAtTime(0.001, t);
        gain.gain.linearRampToValueAtTime(idx === 0 ? 0.42 : 0.3, t + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.3);

        osc.connect(filter);
        filter.connect(gain);
        gain.connect(this.ctx.destination);
        osc.start(t);
        osc.stop(t + 0.34);
      });
    },

    // 9. Branzino che scatta
    _seabass() {
      const now = this.ctx.currentTime;

      const thump = this.ctx.createOscillator();
      const thumpFilter = this.ctx.createBiquadFilter();
      const thumpGain = this.ctx.createGain();

      thump.type = 'triangle';
      thump.frequency.setValueAtTime(235, now);
      thump.frequency.exponentialRampToValueAtTime(58, now + 0.085);

      thumpFilter.type = 'lowpass';
      thumpFilter.frequency.setValueAtTime(480, now);
      thumpFilter.frequency.exponentialRampToValueAtTime(140, now + 0.09);

      thumpGain.gain.setValueAtTime(0.001, now);
      thumpGain.gain.linearRampToValueAtTime(0.45, now + 0.008);
      thumpGain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);

      thump.connect(thumpFilter);
      thumpFilter.connect(thumpGain);
      thumpGain.connect(this.ctx.destination);
      thump.start(now);
      thump.stop(now + 0.14);

      const noiseBuf = this.getNoiseBuffer();
      if (noiseBuf) {
        const src = this.ctx.createBufferSource();
        src.buffer = noiseBuf;

        const bp = this.ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(760, now + 0.01);
        bp.frequency.exponentialRampToValueAtTime(175, now + 0.24);
        bp.Q.setValueAtTime(1.4, now);

        const nGain = this.ctx.createGain();
        nGain.gain.setValueAtTime(0.001, now + 0.01);
        nGain.gain.linearRampToValueAtTime(0.32, now + 0.032);
        nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.26);

        src.connect(bp);
        bp.connect(nGain);
        nGain.connect(this.ctx.destination);
        src.start(now + 0.01);
        src.stop(now + 0.28);
      }
    },

    // 10. Sonar grave ("plump" + doppio eco ovattato)
    _sonarDeep() {
      const now = this.ctx.currentTime;
      const echoes = [
        { delay: 0,    vol: 0.34, cutoff: 480, dur: 0.95 },
        { delay: 0.62, vol: 0.14, cutoff: 340, dur: 0.85 },
        { delay: 1.24, vol: 0.055, cutoff: 250, dur: 0.75 }
      ];

      echoes.forEach(e => {
        const t = now + e.delay;
        const osc = this.ctx.createOscillator();
        const sub = this.ctx.createOscillator();
        const lp = this.ctx.createBiquadFilter();
        const gain = this.ctx.createGain();

        osc.type = 'sine';
        osc.frequency.setValueAtTime(305, t);
        osc.frequency.exponentialRampToValueAtTime(228, t + 0.12);

        sub.type = 'sine';
        sub.frequency.setValueAtTime(152, t);
        sub.frequency.exponentialRampToValueAtTime(114, t + 0.12);

        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(e.cutoff, t);

        gain.gain.setValueAtTime(0.001, t);
        gain.gain.linearRampToValueAtTime(e.vol, t + 0.025);
        gain.gain.exponentialRampToValueAtTime(0.001, t + e.dur);

        osc.connect(lp);
        sub.connect(lp);
        lp.connect(gain);
        gain.connect(this.ctx.destination);

        osc.start(t);
        sub.start(t);
        osc.stop(t + e.dur + 0.04);
        sub.stop(t + e.dur + 0.04);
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
      if (!SOUND_LABELS[settings.cueSound]) settings.cueSound = 'whale';
      const adv = parseInt(settings.cueAdvanceSec, 10);
      settings.cueAdvanceSec = Number.isFinite(adv) ? Math.max(5, Math.min(60, adv)) : 20;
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

  function syncSettingsUI() {
    el.currentSoundLabel.textContent = SOUND_LABELS[settings.cueSound] || 'Balena';
    el.soundOpts.forEach(opt => {
      const isSelected = opt.dataset.sound === settings.cueSound;
      opt.classList.toggle('selected', isSelected);
      opt.setAttribute('aria-checked', String(isSelected));
    });
    el.cueAdvanceVal.value = settings.cueAdvanceSec;
    el.cueAdvanceBadge.textContent = settings.cueSound === 'none'
      ? 'Disattivato'
      : `−${settings.cueAdvanceSec}s`;
    if (el.appVersionInfo) {
      el.appVersionInfo.textContent = `Versione ${APP_VERSION} · Aggiornata il ${APP_UPDATED}`;
    }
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

    const safeTotal = Math.max(1, totalSec);
    const firstRest = reps > 1 ? MIN_REST + STEP_REST * (reps - 2) : 0;
    const defaultDetail = reps > 1
      ? `Recuperi ${formatShortTime(firstRest)} → 0:15 · Tocca una fase`
      : 'Tocca una fase per i dettagli';
    el.sequenceDetail.textContent = defaultDetail;

    const W = Math.max(280, Math.round((el.sequenceChartWrap && el.sequenceChartWrap.clientWidth) || 560));
    const H = 126;
    const padL = 12;
    const padR = 12;
    const plotW = W - padL - padR;
    const waterY = 48;
    const axisY = 102;

    el.sequenceSvg.setAttribute('viewBox', `0 0 ${W} ${H}`);

    const defsHtml = `
      <defs>
        <linearGradient id="seqPrepGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#67f3de" stop-opacity="0.92"/>
          <stop offset="100%" stop-color="#14b8a6" stop-opacity="0.72"/>
        </linearGradient>
        <linearGradient id="seqRestGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#fde68a" stop-opacity="0.92"/>
          <stop offset="100%" stop-color="#f59e0b" stop-opacity="0.76"/>
        </linearGradient>
        <linearGradient id="seqApneaGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#38bdf8" stop-opacity="0.92"/>
          <stop offset="100%" stop-color="#0369a1" stop-opacity="0.95"/>
        </linearGradient>
      </defs>
    `;

    const bgHtml = `
      <rect x="0" y="0" width="${W}" height="${waterY}" fill="rgba(103, 243, 222, 0.05)"/>
      <rect x="0" y="${waterY}" width="${W}" height="${axisY - waterY}" fill="rgba(2, 18, 34, 0.34)"/>
      <line x1="${padL}" y1="${waterY}" x2="${W - padR}" y2="${waterY}" stroke="rgba(186, 230, 253, 0.36)" stroke-dasharray="4 4"/>
      <line x1="${padL}" y1="${axisY}" x2="${W - padR}" y2="${axisY}" stroke="rgba(196, 246, 255, 0.14)"/>
    `;

    let cursorSec = 0;
    const segmentsMeta = [];
    let segsHtml = '';

    seq.forEach((p, idx) => {
      const startSec = cursorSec;
      const endSec = startSec + p.duration;
      cursorSec = endSec;

      const xRaw = padL + (startSec / safeTotal) * plotW;
      const wRaw = (p.duration / safeTotal) * plotW;
      const gap = wRaw > 6 ? 1.5 : 0.4;
      const x = xRaw + gap / 2;
      const w = Math.max(1.8, wRaw - gap);
      const cx = x + w / 2;

      let title;
      if (p.type === 'PREP') {
        title = `Preparazione · ${formatShortTime(p.duration)} (${formatShortTime(startSec)} → ${formatShortTime(endSec)})`;
      } else if (p.type === 'APNEA') {
        title = `Apnea #${p.rep} · ${formatShortTime(p.duration)} (${formatShortTime(startSec)} → ${formatShortTime(endSec)})`;
      } else {
        title = `Recupero ${p.rep} · ${formatShortTime(p.duration)} (${formatShortTime(startSec)} → ${formatShortTime(endSec)})`;
      }
      segmentsMeta.push(title);

      if (p.type === 'PREP') {
        const y = 22;
        const h = waterY - y;
        const label = w >= 34
          ? `<text x="${cx.toFixed(1)}" y="${(y + h / 2 + 3.5).toFixed(1)}" text-anchor="middle" fill="#032233" font-size="10" font-weight="750">${w >= 54 ? 'Prep ' + formatShortTime(p.duration) : formatShortTime(p.duration)}</text>`
          : '';
        segsHtml += `
          <g class="seq-seg" data-idx="${idx}" tabindex="0" role="button" aria-label="${title}">
            <rect class="seq-bar" x="${x.toFixed(1)}" y="${y}" width="${w.toFixed(1)}" height="${h}" rx="5" fill="url(#seqPrepGrad)"/>
            ${label}
          </g>`;
      } else if (p.type === 'REST') {
        const y = 26;
        const h = waterY - y;
        const label = w >= 26
          ? `<text x="${cx.toFixed(1)}" y="19" text-anchor="middle" fill="#fde68a" font-size="9.5" font-weight="700">${formatShortTime(p.duration)}</text>`
          : '';
        segsHtml += `
          <g class="seq-seg" data-idx="${idx}" tabindex="0" role="button" aria-label="${title}">
            <rect class="seq-bar" x="${x.toFixed(1)}" y="${y}" width="${w.toFixed(1)}" height="${h}" rx="4" fill="url(#seqRestGrad)"/>
            ${label}
          </g>`;
      } else {
        const y = waterY + 1;
        const h = 44;
        const repTxt = w >= 18
          ? `<text x="${cx.toFixed(1)}" y="${(y + (w >= 38 ? 20 : 26)).toFixed(1)}" text-anchor="middle" fill="#ffffff" font-size="10.5" font-weight="800">#${p.rep}</text>`
          : '';
        const durTxt = w >= 38
          ? `<text x="${cx.toFixed(1)}" y="${(y + 34).toFixed(1)}" text-anchor="middle" fill="#e0f7ff" font-size="9.5" font-weight="600">${formatShortTime(p.duration)}</text>`
          : '';
        segsHtml += `
          <g class="seq-seg" data-idx="${idx}" tabindex="0" role="button" aria-label="${title}">
            <rect class="seq-bar" x="${x.toFixed(1)}" y="${y}" width="${w.toFixed(1)}" height="${h}" rx="6" fill="url(#seqApneaGrad)"/>
            ${repTxt}
            ${durTxt}
          </g>`;
      }
    });

    // Asse temporale in basso
    const tickCount = W >= 420 ? 4 : 3;
    let ticksHtml = '';
    for (let i = 0; i <= tickCount; i++) {
      const frac = i / tickCount;
      const tx = padL + frac * plotW;
      const tSec = Math.round(frac * safeTotal);
      const anchor = i === 0 ? 'start' : i === tickCount ? 'end' : 'middle';
      ticksHtml += `
        <line x1="${tx.toFixed(1)}" y1="${axisY}" x2="${tx.toFixed(1)}" y2="${axisY + 4}" stroke="rgba(188, 234, 245, 0.4)"/>
        <text x="${tx.toFixed(1)}" y="${H - 7}" text-anchor="${anchor}" fill="#bceaf5" font-size="10">${formatShortTime(tSec)}</text>
      `;
    }

    el.sequenceSvg.innerHTML = defsHtml + bgHtml + segsHtml + ticksHtml;

    const segNodes = el.sequenceSvg.querySelectorAll('.seq-seg');
    const selectSeg = (node) => {
      const idx = Number(node.dataset.idx);
      const wasActive = node.classList.contains('active');
      segNodes.forEach(n => n.classList.remove('active'));
      if (wasActive) {
        el.sequenceDetail.textContent = defaultDetail;
      } else {
        node.classList.add('active');
        el.sequenceDetail.textContent = segmentsMeta[idx] || defaultDetail;
      }
    };

    segNodes.forEach(node => {
      node.addEventListener('click', (e) => {
        e.stopPropagation();
        selectSeg(node);
      });
      node.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          selectSeg(node);
        }
      });
    });
  }

  // =========================================================
  // 4. VITA MARINA & MOTORE CONTINUO DEL CAPODOGLIO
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
      { type: 'school', top: 18, size: 78, dir: 'right', dur: 34, delay: -6, op: 0.22 },
      { type: 'single', top: 36, size: 54, dir: 'left', dur: 27, delay: -14, op: 0.18 },
      { type: 'school', top: 58, size: 92, dir: 'left', dur: 42, delay: -22, op: 0.16 },
      { type: 'single', top: 76, size: 68, dir: 'right', dur: 31, delay: -4, op: 0.2 },
      { type: 'single', top: 47, size: 38, dir: 'right', dur: 24, delay: -19, op: 0.15 }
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

  function spawnColorfulFish() {
    if (isRunning || document.visibilityState === 'hidden') return;

    const palettes = [
      { body: '#ef4444', fin: '#991b1b', stripe: '#fecaca' },
      { body: '#f43f5e', fin: '#9f1239', stripe: '#ffe4e6' },
      { body: '#f97316', fin: '#c2410c', stripe: '#ffedd5' },
      { body: '#dc2626', fin: '#7f1d1d', stripe: '#fde047' }
    ];
    const pal = palettes[Math.floor(Math.random() * palettes.length)];
    const dir = Math.random() < 0.5 ? 'right' : 'left';
    const size = Math.round(44 + Math.random() * 26);
    const height = Math.round(size * 0.56);
    const top = Math.round(16 + Math.random() * 64);
    const dur = Math.round(16 + Math.random() * 8);

    const wrap = document.createElement('div');
    wrap.className = `fish-swimmer colorful-fish dir-${dir}`;
    wrap.style.top = `${top}%`;
    wrap.style.animationDuration = `${dur}s`;
    wrap.style.opacity = String((0.76 + Math.random() * 0.14).toFixed(2));
    wrap.innerHTML = `
      <svg width="${size}" height="${height}" viewBox="0 0 88 50" aria-hidden="true">
        <path d="M22,25 L5,10 L11,25 L5,40 Z" fill="${pal.fin}"/>
        <path d="M38,11 C46,3 58,4 64,13 L42,15 Z" fill="${pal.fin}"/>
        <path d="M40,39 C47,45 56,44 61,36 L44,35 Z" fill="${pal.fin}"/>
        <path d="M18,25 C30,8 58,7 82,25 C58,43 30,42 18,25 Z" fill="${pal.body}"/>
        <path d="M44,13 C48,21 48,29 44,37" fill="none" stroke="${pal.stripe}" stroke-width="3.2" stroke-linecap="round" opacity="0.72"/>
        <path d="M56,14 C59,21 59,29 56,36" fill="none" stroke="${pal.stripe}" stroke-width="2.4" stroke-linecap="round" opacity="0.58"/>
        <circle cx="69" cy="22" r="3" fill="#fff7ed"/>
        <circle cx="70" cy="22" r="1.5" fill="#1c1917"/>
      </svg>`;

    const cleanup = () => wrap.remove();
    wrap.addEventListener('animationend', cleanup, { once: true });
    setTimeout(cleanup, (dur + 2) * 1000);
    el.oceanLife.appendChild(wrap);
  }

  function startColorfulFishLoop() {
    const scheduleNext = (delayMs) => {
      setTimeout(() => {
        spawnColorfulFish();
        scheduleNext(10000 + Math.random() * 8000);
      }, delayMs);
    };
    scheduleNext(2500);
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

  function initWhaleState() {
    const W = window.innerWidth || 400;
    whaleState.x = W * (0.3 + Math.random() * 0.4);
    whaleState.y = 88;
    whaleState.dir = Math.random() < 0.5 ? 1 : -1;
    whaleState.flipY = whaleState.dir;
    whaleState.angle = whaleState.dir === 1 ? 0 : Math.PI;
    whaleState.targetY = 88;
  }

  function planDiveFromCurrentWhalePosition() {
    const W = window.innerWidth || 400;
    const H = window.innerHeight || 750;
    const margin = 74;

    whaleState.diveStartX = whaleState.x;
    whaleState.diveStartY = whaleState.y;

    const goRight = Math.cos(whaleState.angle) >= 0;
    const bottomMinX = goRight ? Math.max(margin, W * 0.48) : margin;
    const bottomMaxX = goRight ? (W - margin) : Math.min(W - margin, W * 0.52);
    whaleState.diveBottomX = bottomMinX + Math.random() * Math.max(30, bottomMaxX - bottomMinX);
    whaleState.diveBottomY = H * (0.78 + Math.random() * 0.09);

    const endMinX = goRight ? margin : Math.max(margin, W * 0.45);
    const endMaxX = goRight ? Math.min(W - margin, W * 0.55) : (W - margin);
    whaleState.diveEndX = endMinX + Math.random() * Math.max(30, endMaxX - endMinX);
    whaleState.diveEndY = 66;

    whaleState.diveWobbleAmp = 14 + Math.random() * 14;
    whaleState.diveWobbleFreq = 1.6 + Math.random() * 1.1;
    whaleState.breaching = false;
    el.whaleSpout.classList.remove('active');
  }

  function triggerWhaleSpout() {
    el.whaleSpout.classList.remove('active');
    void el.whaleSpout.offsetWidth;
    el.whaleSpout.classList.add('active');
  }

  function lerpAngle(a, b, t) {
    let diff = b - a;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    return a + diff * t;
  }

  function stepSurfaceWhale(dt, nowSec) {
    const W = window.innerWidth || 400;
    const margin = 84;
    const waterlineY = 56;

    whaleState.surfaceTimer -= dt;
    if (whaleState.surfaceTimer <= 0 && !whaleState.breaching) {
      whaleState.breaching = true;
      whaleState.breachTimer = 3.6;
      whaleState.spoutShown = false;
    }

    if (whaleState.breaching) {
      whaleState.breachTimer -= dt;
      whaleState.targetY = whaleState.breachTimer > 1.4 ? waterlineY : (86 + Math.random() * 14);
      if (!whaleState.spoutShown && whaleState.y <= waterlineY + 6) {
        whaleState.spoutShown = true;
        triggerWhaleSpout();
      }
      if (whaleState.breachTimer <= 0) {
        whaleState.breaching = false;
        whaleState.surfaceTimer = 11 + Math.random() * 8;
        whaleState.targetY = 82 + Math.random() * 22;
      }
    } else {
      whaleState.targetY = 86 + Math.sin(nowSec * 0.55) * 14;
    }

    if (whaleState.x > W - margin && whaleState.dir === 1) {
      whaleState.dir = -1;
    } else if (whaleState.x < margin && whaleState.dir === -1) {
      whaleState.dir = 1;
    }

    const speed = 34;
    const dyGoal = whaleState.targetY - whaleState.y;
    const desiredPitch = Math.max(-0.34, Math.min(0.34, dyGoal * 0.015)) + Math.sin(nowSec * 2.9) * 0.06;
    const desiredAngle = whaleState.dir === 1 ? desiredPitch : (Math.PI - desiredPitch);

    whaleState.angle = lerpAngle(whaleState.angle, desiredAngle, Math.min(1, dt * 2.6));
    whaleState.x += Math.cos(whaleState.angle) * speed * dt;
    whaleState.y += Math.sin(whaleState.angle) * speed * dt;
    whaleState.y = Math.max(waterlineY - 2, Math.min(132, whaleState.y));

    const targetFlip = Math.cos(whaleState.angle) >= 0 ? 1 : -1;
    whaleState.flipY += (targetFlip - whaleState.flipY) * Math.min(1, dt * 4.5);
  }

  function stepDiveWhale(dt, nowSec, u) {
    let targetX, targetY;
    if (u <= 0.5) {
      const k = u / 0.5;
      const easeK = 0.5 - 0.5 * Math.cos(Math.PI * k);
      targetX = whaleState.diveStartX + (whaleState.diveBottomX - whaleState.diveStartX) * easeK
                + Math.sin(k * Math.PI * whaleState.diveWobbleFreq) * whaleState.diveWobbleAmp;
      targetY = whaleState.diveStartY + (whaleState.diveBottomY - whaleState.diveStartY) * easeK;
    } else {
      const k = (u - 0.5) / 0.5;
      const easeK = 0.5 - 0.5 * Math.cos(Math.PI * k);
      targetX = whaleState.diveBottomX + (whaleState.diveEndX - whaleState.diveBottomX) * easeK
                + Math.sin(k * Math.PI * whaleState.diveWobbleFreq) * whaleState.diveWobbleAmp;
      targetY = whaleState.diveBottomY + (whaleState.diveEndY - whaleState.diveBottomY) * easeK;
    }

    const dx = targetX - whaleState.x;
    const dy = targetY - whaleState.y;
    whaleState.x = targetX;
    whaleState.y = targetY;

    if (Math.hypot(dx, dy) > 0.05) {
      const pathAngle = Math.atan2(dy, dx);
      const swimPitch = Math.sin(nowSec * 3.1) * 0.13;
      const desiredAngle = pathAngle + swimPitch;
      whaleState.angle = lerpAngle(whaleState.angle, desiredAngle, Math.min(1, dt * 4.5));
      whaleState.dir = Math.cos(whaleState.angle) >= 0 ? 1 : -1;
    }

    const targetFlip = Math.cos(whaleState.angle) >= 0 ? 1 : -1;
    whaleState.flipY += (targetFlip - whaleState.flipY) * Math.min(1, dt * 4.2);
  }

  function globalAnimationLoop(nowTs) {
    if (!lastGlobalTs) lastGlobalTs = nowTs;
    const dt = Math.min(0.1, (nowTs - lastGlobalTs) / 1000);
    lastGlobalTs = nowTs;
    const nowSec = nowTs / 1000;

    const p = isRunning ? phases[currentPhaseIdx] : null;
    const rem = isRunning ? (isPaused ? remainingMs : Math.max(0, phaseEndTime - Date.now())) : 0;
    const elapsedInPhase = isRunning ? Math.max(0, phaseDurationMs - rem) : 0;

    if (isRunning) {
      const isHiddenBlackout = el.diveOverlay.classList.contains('abyss-blackout') && !el.diveOverlay.classList.contains('abyss-peek');
      if (!isHiddenBlackout) {
        const totalElapsed = elapsedBeforePhaseMs + elapsedInPhase;
        const sessionProg = Math.max(0, Math.min(1, totalElapsed / totalSessionDurationMs));
        const octoY = -6 + sessionProg * 182;
        el.octopusMover.setAttribute('transform', `translate(0, ${octoY.toFixed(1)})`);
      }
    }

    if (!isPaused) {
      if (p && p.type === 'APNEA') {
        const u = Math.max(0, Math.min(1, elapsedInPhase / phaseDurationMs));
        stepDiveWhale(dt, nowSec, u);
      } else {
        stepSurfaceWhale(dt, nowSec);
      }
    }

    const isAbyssOled = isRunning && p && p.type === 'APNEA' && el.diveOverlay.classList.contains('abyss-blackout');
    const minPaintDelta = isAbyssOled ? 50 : 16;

    if (nowTs - lastWhalePaintTs >= minPaintDelta) {
      lastWhalePaintTs = nowTs;
      const deg = whaleState.angle * (180 / Math.PI);
      el.whaleMover.style.transform = `translate3d(${whaleState.x.toFixed(1)}px, ${whaleState.y.toFixed(1)}px, 0) rotate(${deg.toFixed(1)}deg) scaleY(${whaleState.flipY.toFixed(3)})`;
    }

    requestAnimationFrame(globalAnimationLoop);
  }

  // =========================================================
  // 5. FULLSCREEN NATIVO, BARRE DI SISTEMA, WAKE LOCK & TIMER
  // =========================================================
  function enterFullscreen() {
    const docEl = document.documentElement;
    const req = docEl.requestFullscreen || docEl.webkitRequestFullscreen;
    if (req && !document.fullscreenElement && !document.webkitFullscreenElement) {
      try {
        const res = req.call(docEl, { navigationUI: 'hide' });
        if (res && typeof res.catch === 'function') res.catch(() => {});
      } catch (_) {}
    }
  }

  function exitFullscreen() {
    const exit = document.exitFullscreen || document.webkitExitFullscreen;
    if (exit && (document.fullscreenElement || document.webkitFullscreenElement)) {
      try {
        const res = exit.call(document);
        if (res && typeof res.catch === 'function') res.catch(() => {});
      } catch (_) {}
    }
  }

  function setSystemBarsBlack(isBlack) {
    if (systemBarsAreBlack === isBlack) return;
    systemBarsAreBlack = isBlack;
    if (el.metaThemeColor) {
      el.metaThemeColor.setAttribute('content', isBlack ? '#000000' : '#1496ad');
    }
    document.documentElement.classList.toggle('abyss-bar', isBlack);
  }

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
      planDiveFromCurrentWhalePosition();
      // Fallback: barra di stato nera sincronizzata esattamente allo 00:00 dell'apnea
      setSystemBarsBlack(true);
      document.body.classList.add('diving-apnea');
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
      setSystemBarsBlack(false);
      document.body.classList.remove('diving-apnea');
      el.abyssHint.textContent = p.type === 'PREP'
        ? 'Rilassa il respiro in superficie.'
        : 'Recupero in superficie — respira con calma.';
      if (idx > 0) {
        whaleState.breaching = true;
        whaleState.breachTimer = 3.2;
        whaleState.spoutShown = false;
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

  function tickTimer() {
    if (!isRunning || isPaused) return;
    const now = Date.now();
    remainingMs = phaseEndTime - now;

    if (remainingMs <= 0) {
      const finishedPhase = phases[currentPhaseIdx];
      elapsedBeforePhaseMs += finishedPhase.duration * 1000;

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
          MarineAudio.playCountdownTick(secCeil);
        }
      } else {
        const adv = settings.cueAdvanceSec;
        if (!cueTriggered && settings.cueSound !== 'none' && p.duration >= adv + 5 && secCeil === adv) {
          cueTriggered = true;
          MarineAudio.playCue(settings.cueSound);
        }
      }
    }

    updateTimerVisuals(remainingMs);
  }

  async function startDive() {
    // Attiva subito il Fullscreen dentro il gesto diretto dell'utente
    enterFullscreen();
    MarineAudio.init();
    await requestMotionPermissionIfNeeded();
    await acquireWakeLock();

    phases = buildPhases(settings.prepSec, settings.apneaSec, settings.effectiveReps);
    totalSessionDurationMs = Math.max(1000, phases.reduce((acc, p) => acc + p.duration * 1000, 0));
    elapsedBeforePhaseMs = 0;

    completedRepsCount = 0;
    completedApneaSec = 0;
    completedRestSec = 0;
    isRunning = true;
    isPaused = false;
    el.btnPause.textContent = 'Pausa';
    el.diveOverlay.classList.remove('hidden');
    document.body.classList.add('diving-active');
    document.body.style.overflow = 'hidden';

    startAntiBurnInShift();
    window.addEventListener('devicemotion', handleDeviceMotion);
    enterPhase(0);
    timerInterval = setInterval(tickTimer, 100);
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
    clearTimeout(blackoutTimer);
    clearTimeout(peekTimer);
    stopAntiBurnInShift();
    releaseWakeLock();
    window.removeEventListener('devicemotion', handleDeviceMotion);

    exitFullscreen();
    setSystemBarsBlack(false);
    document.body.classList.remove('diving-active', 'diving-apnea');
    el.diveOverlay.classList.add('hidden');
    el.diveOverlay.classList.remove('phase-warn', 'phase-apnea', 'abyss-blackout', 'abyss-peek');
    el.depthVeil.style.opacity = '0';
    el.abortModal.classList.add('hidden');
    document.body.style.overflow = '';

    whaleState.targetY = 88;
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
  // 6. GRAFICO PROPORZIONATO ANIMATO (SVG) + FORMULE & STORICO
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
    const W = Math.max(280, Math.round(el.chartStage.clientWidth || 560));
    const H = Math.max(200, Math.round(el.chartStage.clientHeight || 240));
    el.progressSvg.setAttribute('viewBox', `0 0 ${W} ${H}`);

    const padL = 56, padR = 26, padT = 28, padB = 34;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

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
  // 7. EVENT LISTENERS
  // =========================================================
  function bindEvents() {
    el.btnSettings.addEventListener('click', (e) => {
      spawnTouchBubbles(e.clientX, e.clientY, 4, true);
      syncSettingsUI();
      el.settingsDialog.showModal();
    });

    if (!('closedBy' in HTMLDialogElement.prototype)) {
      const outside = (e, dialog) => {
        const r = dialog.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      let pressedOutside = false;
      el.settingsDialog.addEventListener('pointerdown', (e) => {
        pressedOutside = outside(e, el.settingsDialog);
      });
      el.settingsDialog.addEventListener('pointerup', (e) => {
        if (pressedOutside && outside(e, el.settingsDialog)) {
          el.settingsDialog.close();
        }
      });
    }

    el.soundOpts.forEach(opt => {
      opt.addEventListener('click', (e) => {
        e.stopPropagation();
        settings.cueSound = opt.dataset.sound;
        syncSettingsUI();
        saveSettings();

        if (settings.cueSound === 'random') {
          MarineAudio.playBubbles(7, true);
        } else {
          MarineAudio.playCue(settings.cueSound);
        }
      });
    });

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
          syncInputsFromSettings();
        } else if (target === 'apnea') {
          settings.apneaSec = Math.max(15, Math.min(900, settings.apneaSec + delta));
          syncInputsFromSettings();
        } else if (target === 'reps') {
          settings.reps = Math.max(1, Math.min(20, settings.reps + delta));
          syncInputsFromSettings();
        } else if (target === 'total') {
          const snapped = Math.round(settings.totalBudgetMin / 5) * 5;
          settings.totalBudgetMin = Math.max(5, Math.min(90, snapped + delta));
          syncInputsFromSettings();
        } else if (target === 'cueAdvance') {
          const snapped = Math.round(settings.cueAdvanceSec / 5) * 5;
          settings.cueAdvanceSec = Math.max(5, Math.min(60, snapped + delta));
          syncSettingsUI();
          saveSettings();
        }
      });
    });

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

    el.cueAdvanceVal.addEventListener('change', () => {
      const raw = parseInt(el.cueAdvanceVal.value, 10) || 20;
      settings.cueAdvanceSec = Math.max(5, Math.min(60, Math.round(raw / 5) * 5));
      syncSettingsUI();
      saveSettings();
    });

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

    if (typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(() => renderChart(false)).observe(el.chartStage);
      if (el.sequenceChartWrap) {
        new ResizeObserver(() => {
          if (settings.effectiveReps && settings.effectiveTotalSec) {
            renderSequencePreview(settings.effectiveReps, settings.effectiveTotalSec);
          }
        }).observe(el.sequenceChartWrap);
      }
    } else {
      window.addEventListener('resize', () => {
        renderChart(false);
        if (settings.effectiveReps && settings.effectiveTotalSec) {
          renderSequencePreview(settings.effectiveReps, settings.effectiveTotalSec);
        }
      });
    }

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
  // 8. AVVIO & SERVICE WORKER
  // =========================================================
  loadData();
  createMarineLife();
  startColorfulFishLoop();
  createAmbientBubbles();
  initWhaleState();
  bindEvents();
  syncSettingsUI();
  syncInputsFromSettings();
  updateMetricInfo();
  renderHistoryList();
  renderChart(false);
  requestAnimationFrame(globalAnimationLoop);

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    });
  }
})();
