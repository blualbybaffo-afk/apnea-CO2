(() => {
  'use strict';

  const STEP_REST = 15; // passo fisso di discesa recuperi (secondi)
  const MIN_REST = 15;  // ultimo recupero fisso (secondi)
  const STORAGE_SETTINGS = 'apnea_co2_settings_v1';
  const STORAGE_HISTORY = 'apnea_co2_history_v1';

  // --- STATO APPLICAZIONE ---
  let settings = {
    prepSec: 60,
    apneaSec: 120,
    mode: 'reps',      // 'reps' | 'time'
    reps: 6,
    totalBudgetSec: 900
  };

  let history = [];
  let activeMetric = 'apnea'; // 'apnea' | 'totalApnea' | 'density'
  let chartAnimValues = [];   // valori correnti per transizione fluida SVG
  let chartAnimFrame = null;

  // Stato Timer
  let phases = [];
  let currentPhaseIdx = 0;
  let phaseEndTime = 0;
  let phaseDurationMs = 0;
  let remainingMs = 0;
  let isRunning = false;
  let isPaused = false;
  let timerInterval = null;
  let lastBeepSec = null;
  let whaleTriggered = false;
  let wakeLock = null;
  let blackoutTimer = null;
  let peekTimer = null;
  let motionArmed = false;
  let lastAcc = null;
  let shiftInterval = null;
  let pendingSession = null;

  // --- ELEMENTI DOM ---
  const el = {
    prepMin: document.getElementById('prep-min'),
    prepSec: document.getElementById('prep-sec'),
    apneaMin: document.getElementById('apnea-min'),
    apneaSec: document.getElementById('apnea-sec'),
    repsVal: document.getElementById('reps-val'),
    totalMin: document.getElementById('total-min'),
    totalSec: document.getElementById('total-sec'),
    boxReps: document.getElementById('box-reps'),
    boxTime: document.getElementById('box-time'),
    modeReps: document.getElementById('mode-reps'),
    modeTime: document.getElementById('mode-time'),
    budgetWarning: document.getElementById('budget-warning'),
    previewSummary: document.getElementById('preview-summary'),
    sequenceChips: document.getElementById('sequence-chips'),
    btnStart: document.getElementById('btn-start'),
    btnTestAudio: document.getElementById('btn-test-audio'),

    // Grafico e Storico
    chartTitle: document.getElementById('chart-title'),
    chartCount: document.getElementById('chart-count'),
    btnChartInfo: document.getElementById('btn-chart-info'),
    chartInfoBox: document.getElementById('chart-info-box'),
    progressSvg: document.getElementById('progress-svg'),
    chartEmpty: document.getElementById('chart-empty'),
    chartTooltip: document.getElementById('chart-tooltip'),
    metricBtns: document.querySelectorAll('.metric-btn'),
    historyList: document.getElementById('history-list'),
    btnExport: document.getElementById('btn-export'),
    inputImport: document.getElementById('input-import'),

    // Timer Immersione
    diveOverlay: document.getElementById('dive-overlay'),
    depthVeil: document.getElementById('depth-veil'),
    timerCore: document.getElementById('timer-core'),
    phaseLabel: document.getElementById('dive-phase-label'),
    repLabel: document.getElementById('dive-rep-label'),
    ringBar: document.getElementById('ring-bar'),
    diveClock: document.getElementById('dive-clock'),
    diveNext: document.getElementById('dive-next'),
    abyssHint: document.getElementById('abyss-hint'),
    btnPause: document.getElementById('btn-pause'),
    btnStop: document.getElementById('btn-stop'),

    // Modale Fine
    finishModal: document.getElementById('finish-modal'),
    finishStats: document.getElementById('finish-stats'),
    sessionNote: document.getElementById('session-note'),
    btnDiscard: document.getElementById('btn-discard'),
    btnSaveSession: document.getElementById('btn-save-session'),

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

    // Bolle subacquee (-10s pre-apnea o risalita in superficie)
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

      // Frequenza leggermente crescente man mano che si arriva a 1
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

    // Easter Egg a -20s dalla fine dell'apnea: richiamo di balena + coda di capodoglio
    playWhaleCall() {
      this.init();
      if (!this.ctx) return;
      const now = this.ctx.currentTime;

      // 1) Breve coda di 3 click profondi stile capodoglio
      [0, 0.22, 0.48].forEach(offset => {
        const clickOsc = this.ctx.createOscillator();
        const clickGain = this.ctx.createGain();
        clickOsc.type = 'triangle';
        clickOsc.frequency.setValueAtTime(950, now + offset);
        clickOsc.frequency.exponentialRampToValueAtTime(140, now + offset + 0.035);
        clickGain.gain.setValueAtTime(0.001, now + offset);
        clickGain.gain.linearRampToValueAtTime(0.14, now + offset + 0.004);
        clickGain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.04);
        clickOsc.connect(clickGain);
        clickGain.connect(this.ctx.destination);
        clickOsc.start(now + offset);
        clickOsc.stop(now + offset + 0.045);
      });

      // 2) Canto armonico profondo e modulato di balena
      const start = now + 0.55;
      const osc1 = this.ctx.createOscillator();
      const osc2 = this.ctx.createOscillator();
      const filter = this.ctx.createBiquadFilter();
      const gain = this.ctx.createGain();

      osc1.type = 'sine';
      osc2.type = 'triangle';

      osc1.frequency.setValueAtTime(135, start);
      osc1.frequency.exponentialRampToValueAtTime(225, start + 0.9);
      osc1.frequency.exponentialRampToValueAtTime(160, start + 1.9);
      osc1.frequency.exponentialRampToValueAtTime(108, start + 3.0);

      osc2.frequency.setValueAtTime(272, start);
      osc2.frequency.exponentialRampToValueAtTime(452, start + 0.9);
      osc2.frequency.exponentialRampToValueAtTime(322, start + 1.9);
      osc2.frequency.exponentialRampToValueAtTime(215, start + 3.0);

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(480, start);
      filter.Q.setValueAtTime(3.2, start);

      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(0.24, start + 0.5);
      gain.gain.setValueAtTime(0.2, start + 1.8);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 3.15);

      osc1.connect(filter);
      osc2.connect(filter);
      filter.connect(gain);
      gain.connect(this.ctx.destination);

      osc1.start(start);
      osc2.start(start);
      osc1.stop(start + 3.2);
      osc2.stop(start + 3.2);
    },

    // Risalita in superficie: bolle vivaci + accordo morbido d'aria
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
    }
  };

  // =========================================================
  // 2. LOGICA MATEMATICA TABELLA CO2
  // =========================================================
  function calcRestSum(reps) {
    if (reps <= 1) return 0;
    // Recuperi: 15*(reps-1), ..., 30, 15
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
  // 3. PERSISTENZA & AGGIORNAMENTO INTERFACCIA CONFIGURATORE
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

  function syncInputsFromSettings() {
    el.prepMin.value = Math.floor(settings.prepSec / 60);
    el.prepSec.value = String(settings.prepSec % 60).padStart(2, '0');

    el.apneaMin.value = Math.floor(settings.apneaSec / 60);
    el.apneaSec.value = String(settings.apneaSec % 60).padStart(2, '0');

    const isRepsMode = settings.mode === 'reps';
    el.modeReps.classList.toggle('active', isRepsMode);
    el.modeTime.classList.toggle('active', !isRepsMode);

    el.boxReps.classList.toggle('locked', !isRepsMode);
    el.boxTime.classList.toggle('locked', isRepsMode);

    el.repsVal.disabled = !isRepsMode;
    el.boxReps.querySelectorAll('.step-btn').forEach(b => b.disabled = !isRepsMode);

    el.totalMin.disabled = isRepsMode;
    el.totalSec.disabled = isRepsMode;
    el.boxTime.querySelectorAll('.step-btn').forEach(b => b.disabled = isRepsMode);

    let activeReps = settings.reps;
    let computedTotal = calcTotalTime(settings.prepSec, settings.apneaSec, activeReps);
    el.budgetWarning.classList.add('hidden');

    if (isRepsMode) {
      el.repsVal.value = activeReps;
      el.totalMin.value = Math.floor(computedTotal / 60);
      el.totalSec.value = String(computedTotal % 60).padStart(2, '0');
    } else {
      const res = calcMaxRepsForBudget(settings.prepSec, settings.apneaSec, settings.totalBudgetSec);
      activeReps = res.reps;
      computedTotal = calcTotalTime(settings.prepSec, settings.apneaSec, activeReps);
      el.repsVal.value = activeReps;
      el.totalMin.value = Math.floor(settings.totalBudgetSec / 60);
      el.totalSec.value = String(settings.totalBudgetSec % 60).padStart(2, '0');

      if (res.exceeds) {
        el.budgetWarning.textContent = `Tempo insufficiente per 1 apnea + preparazione (minimo ${formatMMSS(computedTotal)}).`;
        el.budgetWarning.classList.remove('hidden');
      } else if (computedTotal < settings.totalBudgetSec) {
        el.budgetWarning.textContent = `Durata effettiva della tabella: ${formatMMSS(computedTotal)} su ${formatMMSS(settings.totalBudgetSec)} disponibili.`;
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
    el.previewSummary.textContent = `Totale ${formatMMSS(totalSec)} · Apnea ${formatMMSS(totalApnea)}`;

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
  // 4. ANIMAZIONE BOLLE (SFONDO + CLICK)
  // =========================================================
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

  function spawnTouchBubbles(x, y, count = 4) {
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
      setTimeout(() => b.remove(), 900);
    }
  }

  // =========================================================
  // 5. MOTORE TIMER, WAKE LOCK, DISCESA & ABISSO OLED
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
    whaleTriggered = false;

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

      // Dopo 1.2s spegne tutti i pixel (OLED zero-pixel), poi arma accelerometro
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
    const secCeil = Math.ceil(remMs / 1000);
    el.diveClock.textContent = formatMMSS(secCeil);

    const circumference = 2 * Math.PI * 108;
    const progress = Math.max(0, Math.min(1, remMs / phaseDurationMs));
    el.ringBar.style.strokeDashoffset = circumference * (1 - progress);

    // Discesa progressiva nel buio negli ultimi 10 secondi prima dell'apnea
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
      if (currentPhaseIdx + 1 < phases.length) {
        enterPhase(currentPhaseIdx + 1);
      } else {
        completeSession();
      }
      return;
    }

    const p = phases[currentPhaseIdx];
    const secCeil = Math.ceil(remainingMs / 1000);

    // Gestione segnali sonori
    if (secCeil !== lastBeepSec) {
      lastBeepSec = secCeil;

      if (p.type !== 'APNEA') {
        if (secCeil === 10) {
          MarineAudio.playBubbles(6, false);
        } else if (secCeil <= 5 && secCeil >= 1) {
          MarineAudio.playSonarTick(secCeil);
        }
      } else {
        // Easter Egg capodoglio/balena a -20s (solo se l'apnea dura almeno 25s)
        if (!whaleTriggered && p.duration >= 25 && secCeil === 20) {
          whaleTriggered = true;
          MarineAudio.playWhaleCall();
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
    isRunning = true;
    isPaused = false;
    el.btnPause.textContent = 'Pausa';
    el.diveOverlay.classList.remove('hidden');
    document.body.style.overflow = 'hidden';

    startAntiBurnInShift();
    window.addEventListener('devicemotion', handleDeviceMotion);
    enterPhase(0);
    timerInterval = setInterval(tickTimer, 100);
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

  function stopDive(aborted = true) {
    isRunning = false;
    isPaused = false;
    clearInterval(timerInterval);
    clearTimeout(blackoutTimer);
    clearTimeout(peekTimer);
    stopAntiBurnInShift();
    releaseWakeLock();
    window.removeEventListener('devicemotion', handleDeviceMotion);

    el.diveOverlay.classList.add('hidden');
    el.diveOverlay.classList.remove('phase-warn', 'phase-apnea', 'abyss-blackout', 'abyss-peek');
    el.depthVeil.style.opacity = '0';
    document.body.style.overflow = '';

    if (aborted) pendingSession = null;
  }

  function completeSession() {
    MarineAudio.playSurface();
    stopDive(false);

    const reps = settings.effectiveReps;
    const apneaSec = settings.apneaSec;
    const prepSec = settings.prepSec;
    const totalApneaSec = reps * apneaSec;
    const restSum = calcRestSum(reps);
    const workTimeSec = totalApneaSec + restSum;
    const density = workTimeSec > 0 ? Math.round((totalApneaSec / workTimeSec) * 1000) / 10 : 100;
    const firstRest = reps > 1 ? MIN_REST + STEP_REST * (reps - 2) : 0;

    pendingSession = {
      id: Date.now(),
      dateISO: new Date().toISOString(),
      prepSec,
      apneaSec,
      reps,
      firstRestSec: firstRest,
      totalApneaSec,
      totalDurationSec: prepSec + workTimeSec,
      density,
      note: ''
    };

    el.finishStats.innerHTML = `
      <div><strong>Schema:</strong> ${reps} × ${formatMMSS(apneaSec)} ${reps > 1 ? `(recuperi ${formatShortTime(firstRest)} → 0:15)` : ''}</div>
      <div><strong>Apnea totale:</strong> ${formatMMSS(totalApneaSec)}</div>
      <div><strong>Densità CO2:</strong> ${density}%</div>
    `;
    el.sessionNote.value = '';
    el.finishModal.classList.remove('hidden');
  }

  // =========================================================
  // 6. GRAFICO INTERATTIVO ANIMATO (SVG) & STORICO
  // =========================================================
  const METRIC_META = {
    apnea: {
      title: 'Durata singola apnea',
      info: 'Mostra la durata della singola apnea (Tapnea) mantenuta in ogni tabella completata. È l’indicatore diretto del tuo carico ipercapnico di base per ripetizione.',
      getValue: s => s.apneaSec,
      format: v => formatMMSS(v)
    },
    totalApnea: {
      title: 'Tempo totale in apnea',
      info: 'Somma dei minuti passati senza respirare nell’intera sessione (Ripetizioni × Apnea). Misura il volume complessivo di lavoro accumulato nella tabella.',
      getValue: s => s.totalApneaSec,
      format: v => formatMMSS(v)
    },
    density: {
      title: 'Densità CO2 (%)',
      info: 'Percentuale di tempo passato in apnea rispetto alla durata lavorativa della tabella (esclusa la preparazione iniziale). Sale quando allunghi l’apnea o quando aumenti il rapporto apnea/recupero.',
      getValue: s => s.density,
      format: v => `${v.toFixed(1)}%`
    }
  };

  function updateMetricInfo() {
    const meta = METRIC_META[activeMetric];
    el.chartTitle.textContent = meta.title;
    el.chartInfoBox.textContent = meta.info;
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
    // Ordine cronologico (max ultime 20 sessioni per leggibilità)
    const data = [...history].slice(-20);
    const targetVals = data.map(meta.getValue);

    const maxVal = Math.max(...targetVals);
    const minVal = Math.min(...targetVals);
    const padRange = maxVal === minVal ? (maxVal * 0.2 || 10) : (maxVal - minVal) * 0.18;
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
    const duration = 450;

    cancelAnimationFrame(chartAnimFrame);
    function step(now) {
      const t = Math.min(1, (now - startTime) / duration);
      // easeOutCubic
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
    const W = 600, H = 230;
    const padL = 54, padR = 24, padT = 22, padB = 34;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    const pts = normVals.map((nv, i) => {
      const x = data.length === 1 ? padL + plotW / 2 : padL + (i / (data.length - 1)) * plotW;
      const y = padT + plotH * (1 - nv);
      return { x, y, raw: rawVals[i], session: data[i] };
    });

    // Linee griglia orizzontali (3 livelli)
    let gridHtml = '';
    [0, 0.5, 1].forEach(frac => {
      const y = padT + plotH * (1 - frac);
      const val = yMin + (yMax - yMin) * frac;
      gridHtml += `
        <line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="rgba(148,232,245,0.12)" stroke-dasharray="4 4"/>
        <text x="${padL - 8}" y="${y + 4}" text-anchor="end" fill="#9dd1e0" font-size="11">${meta.format(val)}</text>
      `;
    });

    // Linea e area sfumata
    let pathHtml = '';
    if (pts.length > 1) {
      const lineD = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
      const areaD = `${lineD} L ${pts[pts.length - 1].x.toFixed(1)} ${padT + plotH} L ${pts[0].x.toFixed(1)} ${padT + plotH} Z`;
      pathHtml = `
        <defs>
          <linearGradient id="seaArea" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#2dd4bf" stop-opacity="0.38"/>
            <stop offset="100%" stop-color="#0284c7" stop-opacity="0.02"/>
          </linearGradient>
        </defs>
        <path d="${areaD}" fill="url(#seaArea)"/>
        <path d="${lineD}" fill="none" stroke="#5eead4" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
      `;
    }

    // Punti ed etichette data asse X
    let dotsHtml = '';
    const stepLabel = Math.max(1, Math.ceil(pts.length / 5));
    pts.forEach((p, idx) => {
      const d = new Date(p.session.dateISO);
      const dateStr = `${d.getDate()}/${d.getMonth() + 1}`;
      if (idx % stepLabel === 0 || idx === pts.length - 1) {
        dotsHtml += `<text x="${p.x.toFixed(1)}" y="${H - 10}" text-anchor="middle" fill="#9dd1e0" font-size="11">${dateStr}</text>`;
      }
      dotsHtml += `
        <circle class="chart-dot" data-idx="${idx}" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="6"
          fill="#041c32" stroke="#5eead4" stroke-width="2.5" style="cursor:pointer"/>
      `;
    });

    el.progressSvg.innerHTML = gridHtml + pathHtml + dotsHtml;

    el.progressSvg.querySelectorAll('.chart-dot').forEach(dot => {
      dot.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const i = Number(dot.dataset.idx);
        const s = data[i];
        const dStr = new Date(s.dateISO).toLocaleDateString('it-IT', { day: '2-digit', month: 'short' });
        el.chartTooltip.innerHTML = `<strong>${dStr}</strong> · ${meta.format(rawVals[i])} <span style="opacity:.75">(${s.reps}×${formatShortTime(s.apneaSec)})</span>`;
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
    // Più recente in alto
    [...history].reverse().forEach(s => {
      const d = new Date(s.dateISO);
      const dateFormatted = d.toLocaleDateString('it-IT', {
        day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'
      });

      const item = document.createElement('div');
      item.className = 'history-item';
      item.innerHTML = `
        <div class="hist-main">
          <span class="hist-date">${dateFormatted}</span>
          <span class="hist-schema">${s.reps} × ${formatMMSS(s.apneaSec)} ${s.reps > 1 ? `· Rest ${formatShortTime(s.firstRestSec)} → 0:15` : ''}</span>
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
    // Pulsanti stepper (- / +)
    document.querySelectorAll('.step-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        if (btn.disabled) return;
        spawnTouchBubbles(e.clientX, e.clientY, 4);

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
          settings.totalBudgetSec = Math.max(60, Math.min(5400, settings.totalBudgetSec + delta));
        }
        syncInputsFromSettings();
      });
    });

    // Input diretti tastiera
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

    [el.totalMin, el.totalSec].forEach(inp => inp.addEventListener('change', () => {
      settings.totalBudgetSec = readTimeInputs(el.totalMin, el.totalSec, 60, 5400);
      syncInputsFromSettings();
    }));

    // Commutatore modalità
    [el.modeReps, el.modeTime].forEach(btn => {
      btn.addEventListener('click', (e) => {
        spawnTouchBubbles(e.clientX, e.clientY, 5);
        settings.mode = btn.dataset.mode;
        if (settings.mode === 'time') {
          settings.totalBudgetSec = settings.effectiveTotalSec;
        } else {
          settings.reps = settings.effectiveReps;
        }
        syncInputsFromSettings();
      });
    });

    // Test Audio
    el.btnTestAudio.addEventListener('click', (e) => {
      spawnTouchBubbles(e.clientX, e.clientY, 6);
      MarineAudio.playBubbles(6, false);
      setTimeout(() => MarineAudio.playWhaleCall(), 650);
    });

    // Avvio, Pausa, Stop Timer
    el.btnStart.addEventListener('click', (e) => {
      spawnTouchBubbles(e.clientX, e.clientY, 9);
      startDive();
    });

    el.btnPause.addEventListener('click', (e) => {
      e.stopPropagation();
      togglePause();
    });

    el.btnStop.addEventListener('click', (e) => {
      e.stopPropagation();
      if (confirm('Interrompere la tabella in corso?')) {
        stopDive(true);
      }
    });

    // Tap sullo schermo nero in apnea per sbirciare 4s
    el.diveOverlay.addEventListener('click', () => {
      if (el.diveOverlay.classList.contains('abyss-blackout')) {
        peekAbyssDisplay();
      }
    });

    // Ri-acquisisce Wake Lock se la scheda torna in primo piano
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && isRunning) {
        acquireWakeLock();
      }
    });

    // Modale fine sessione
    el.btnDiscard.addEventListener('click', () => {
      pendingSession = null;
      el.finishModal.classList.add('hidden');
    });

    el.btnSaveSession.addEventListener('click', () => {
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
        spawnTouchBubbles(e.clientX, e.clientY, 4);
        el.metricBtns.forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        activeMetric = btn.dataset.metric;
        updateMetricInfo();
        renderChart(true);
      });
    });

    el.btnChartInfo.addEventListener('click', () => {
      const hidden = el.chartInfoBox.classList.toggle('hidden');
      el.btnChartInfo.setAttribute('aria-expanded', String(!hidden));
    });

    // Export / Import JSON
    el.btnExport.addEventListener('click', () => {
      const payload = JSON.stringify({ version: 1, settings, history }, null, 2);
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
  // 8. AVVIO & SERVICE WORKER (OFFLINE PWA)
  // =========================================================
  loadData();
  createAmbientBubbles();
  bindEvents();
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
