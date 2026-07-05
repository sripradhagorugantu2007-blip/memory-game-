/* ============================================================
   script.js — Memory Match Game
   Vanilla JS · Organised into clear, reusable functions
   ============================================================ */

'use strict';

/* ── 1. CONSTANTS & CONFIGURATION ── */

/** All available emoji symbols (8 base pairs; hard mode uses 18) */
const EMOJI_POOL = ['🐶','🐱','🍎','🍕','⚽','🎮','🚀','⭐','🦁','🦊','🦋','🎵','🏆','🍦','🌸','🎯','🦄','🐸'];

/** Difficulty → grid configuration */
const DIFFICULTIES = {
  easy:   { cols: 4, rows: 4, total: 16 }, // 8 pairs
  medium: { cols: 5, rows: 4, total: 20 }, // 10 pairs
  hard:   { cols: 6, rows: 6, total: 36 }, // 18 pairs
};

/** Star rating thresholds — multiplier of minimum possible moves */
const STAR_THRESHOLDS = [1.6, 2.5]; // ≤1.6× → 3 stars, ≤2.5× → 2 stars, else 1 star

/* ── 2. GAME STATE ── */
let state = {
  cards:        [],   // Array of { id, emoji, flipped, matched }
  flipped:      [],   // Indices of currently face-up (unmatched) cards
  moves:        0,
  matched:      0,
  totalPairs:   0,
  timerID:      null,
  seconds:      0,
  started:      false,
  locked:       false, // Prevent clicks during comparison
  difficulty:   'easy',
};

/* ── 3. DOM REFERENCES ── */
const $board        = document.getElementById('board');
const $timer        = document.getElementById('timer');
const $moves        = document.getElementById('moves');
const $matched      = document.getElementById('matched');
const $newGameBtn   = document.getElementById('new-game-btn');
const $playAgainBtn = document.getElementById('play-again-btn');
const $diffSelect   = document.getElementById('difficulty');
const $winOverlay   = document.getElementById('win-overlay');
const $winTime      = document.getElementById('win-time');
const $winMoves     = document.getElementById('win-moves');
const $winStars     = document.getElementById('win-stars');
const $winBest      = document.getElementById('win-best');
const $bestScore    = document.getElementById('best-score');
const $themeToggle  = document.getElementById('theme-toggle');
const $themeIcon    = $themeToggle.querySelector('.theme-icon');
const $stars        = document.querySelectorAll('.star');
const $canvas       = document.getElementById('confetti-canvas');

/* ── 4. AUDIO (Web Audio API — no external files needed) ── */

const AudioCtx = window.AudioContext || window.webkitAudioContext;
let audioCtx = null;

/** Lazily create AudioContext on first user gesture */
function getAudioCtx() {
  if (!audioCtx) audioCtx = new AudioCtx();
  return audioCtx;
}

/**
 * Play a simple synthesised tone.
 * @param {number} freq  - frequency in Hz
 * @param {string} type  - oscillator type ('sine','square','triangle','sawtooth')
 * @param {number} dur   - duration in seconds
 * @param {number} gain  - volume 0–1
 * @param {number} delay - start delay in seconds
 */
function playTone(freq, type = 'sine', dur = 0.18, gain = 0.18, delay = 0) {
  try {
    const ctx  = getAudioCtx();
    const osc  = ctx.createOscillator();
    const gainNode = ctx.createGain();
    osc.connect(gainNode);
    gainNode.connect(ctx.destination);

    osc.type      = type;
    osc.frequency.setValueAtTime(freq, ctx.currentTime + delay);

    gainNode.gain.setValueAtTime(0, ctx.currentTime + delay);
    gainNode.gain.linearRampToValueAtTime(gain, ctx.currentTime + delay + 0.02);
    gainNode.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + delay + dur);

    osc.start(ctx.currentTime + delay);
    osc.stop(ctx.currentTime + delay + dur + 0.05);
  } catch (_) { /* Audio unavailable — fail silently */ }
}

/** Card flip sound */
function sfxFlip()  { playTone(440, 'sine',     0.10, 0.12); }

/** Match success chord */
function sfxMatch() {
  playTone(523, 'sine', 0.22, 0.15, 0.00);
  playTone(659, 'sine', 0.22, 0.15, 0.06);
  playTone(784, 'sine', 0.22, 0.15, 0.12);
}

/** Game-won fanfare */
function sfxWin() {
  const notes = [523, 659, 784, 1047];
  notes.forEach((f, i) => playTone(f, 'triangle', 0.35, 0.18, i * 0.12));
}

/* ── 5. THEME TOGGLE ── */

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  $themeIcon.textContent = (theme === 'dark') ? '🌙' : '☀️';
  localStorage.setItem('mm-theme', theme);
}

function initTheme() {
  const saved = localStorage.getItem('mm-theme') || 'dark';
  applyTheme(saved);
}

$themeToggle.addEventListener('click', () => {
  const current = document.documentElement.getAttribute('data-theme');
  applyTheme(current === 'dark' ? 'light' : 'dark');
});

/* ── 6. TIMER HELPERS ── */

/** Format seconds → "MM:SS" */
function formatTime(s) {
  const m = Math.floor(s / 60).toString().padStart(2, '0');
  const sec = (s % 60).toString().padStart(2, '0');
  return `${m}:${sec}`;
}

function startTimer() {
  if (state.timerID) return; // Already running
  state.timerID = setInterval(() => {
    state.seconds++;
    $timer.textContent = formatTime(state.seconds);
  }, 1000);
}

function stopTimer() {
  clearInterval(state.timerID);
  state.timerID = null;
}

function resetTimer() {
  stopTimer();
  state.seconds = 0;
  $timer.textContent = '00:00';
}

/* ── 7. SHUFFLE (Fisher-Yates) ── */

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/* ── 8. BUILD CARD DATA ── */

function buildCards(difficulty) {
  const { total } = DIFFICULTIES[difficulty];
  const pairs = total / 2;
  const pool  = EMOJI_POOL.slice(0, pairs);
  // Duplicate each emoji to create a pair, then shuffle
  const doubled = shuffle([...pool, ...pool]);
  return doubled.map((emoji, idx) => ({
    id:      idx,
    emoji,
    flipped: false,
    matched: false,
  }));
}

/* ── 9. RENDER BOARD ── */

function renderBoard() {
  const { cols } = DIFFICULTIES[state.difficulty];

  // Set CSS grid columns
  $board.style.gridTemplateColumns = `repeat(${cols}, 1fr)`;

  // Clear old cards
  $board.innerHTML = '';

  state.cards.forEach((card, i) => {
    const li = document.createElement('li');
    li.className = 'card';
    li.setAttribute('role', 'button');
    li.setAttribute('aria-label', 'Memory card');
    li.setAttribute('tabindex', '0');
    li.dataset.index = i;
    li.style.setProperty('--i', i); // for stagger animation

    li.innerHTML = `
      <div class="card-inner">
        <div class="card-face card-back" aria-hidden="true"></div>
        <div class="card-face card-front" aria-hidden="true">${card.emoji}</div>
      </div>
    `;

    // Click handler
    li.addEventListener('click', () => onCardClick(i));

    // Keyboard accessibility (Enter / Space)
    li.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        onCardClick(i);
      }
    });

    $board.appendChild(li);
  });
}

/* ── 10. STATS UPDATE ── */

function updateStats() {
  $moves.textContent   = state.moves;
  $matched.textContent = state.matched;
}

/* ── 11. STAR RATING ── */

/**
 * Calculate star count (1–3) based on how many moves were used
 * vs the theoretical minimum (= number of pairs).
 */
function calcStars(moves, pairs) {
  const ratio = moves / pairs;
  if (ratio <= STAR_THRESHOLDS[0]) return 3;
  if (ratio <= STAR_THRESHOLDS[1]) return 2;
  return 1;
}

/** Illuminate n stars in the header */
function renderStars(n) {
  $stars.forEach((star, i) => {
    star.classList.toggle('lit', i < n);
  });
}

/* ── 12. BEST SCORE (Local Storage) ── */

function bestScoreKey() {
  return `mm-best-${state.difficulty}`;
}

/** Returns saved best { moves, time } or null */
function loadBest() {
  try {
    const raw = localStorage.getItem(bestScoreKey());
    return raw ? JSON.parse(raw) : null;
  } catch (_) { return null; }
}

function saveBest(moves, time) {
  const current = loadBest();
  // Lower moves wins; on tie, lower time wins
  if (!current || moves < current.moves || (moves === current.moves && time < current.time)) {
    localStorage.setItem(bestScoreKey(), JSON.stringify({ moves, time }));
    return true; // New record
  }
  return false;
}

function renderBestScore() {
  const best = loadBest();
  $bestScore.innerHTML = best
    ? `Best: <strong>${best.moves} moves</strong> in <strong>${formatTime(best.time)}</strong>`
    : '';
}

/* ── 13. CARD CLICK HANDLER ── */

function onCardClick(index) {
  const card = state.cards[index];
  const $el  = $board.children[index];

  // Guard: locked, already flipped, or already matched
  if (state.locked)    return;
  if (card.flipped)    return;
  if (card.matched)    return;

  // Start timer on first card click
  if (!state.started) {
    state.started = true;
    startTimer();
  }

  // Flip this card
  card.flipped = true;
  $el.classList.add('flipped');
  $el.setAttribute('aria-label', `Card: ${card.emoji}`);
  sfxFlip();

  state.flipped.push(index);

  // If only one card is flipped, wait for second
  if (state.flipped.length < 2) return;

  // Two cards flipped — compare
  state.moves++;
  updateStats();

  const [i1, i2]  = state.flipped;
  const [c1, c2]  = [state.cards[i1], state.cards[i2]];
  const [$e1, $e2] = [$board.children[i1], $board.children[i2]];

  if (c1.emoji === c2.emoji) {
    // ── MATCH ──
    c1.matched = c2.matched = true;
    $e1.classList.add('matched');
    $e2.classList.add('matched');
    $e1.setAttribute('aria-label', `Matched: ${c1.emoji}`);
    $e2.setAttribute('aria-label', `Matched: ${c2.emoji}`);

    state.matched++;
    state.flipped = [];
    updateStats();
    sfxMatch();

    // Update live star rating
    renderStars(calcStars(state.moves, state.totalPairs));

    // Check win condition
    if (state.matched === state.totalPairs) {
      setTimeout(onGameWon, 500);
    }
  } else {
    // ── NO MATCH — flip back after delay ──
    state.locked = true;

    // Show wrong-shake animation
    $e1.classList.add('wrong');
    $e2.classList.add('wrong');

    setTimeout(() => {
      // Remove flip
      c1.flipped = c2.flipped = false;
      $e1.classList.remove('flipped', 'wrong');
      $e2.classList.remove('flipped', 'wrong');
      $e1.setAttribute('aria-label', 'Memory card');
      $e2.setAttribute('aria-label', 'Memory card');

      state.flipped = [];
      state.locked  = false;
    }, 1000);
  }
}

/* ── 14. WIN HANDLER ── */

function onGameWon() {
  stopTimer();
  sfxWin();

  const stars   = calcStars(state.moves, state.totalPairs);
  const isNew   = saveBest(state.moves, state.seconds);
  const starStr = '⭐'.repeat(stars);

  // Fill overlay
  $winTime.textContent  = formatTime(state.seconds);
  $winMoves.textContent = state.moves;
  $winStars.textContent = starStr;
  $winBest.innerHTML    = isNew
    ? '<strong>🏆 New best score!</strong>'
    : '';

  // Show overlay
  $winOverlay.hidden = false;
  $winOverlay.focus();

  // Confetti!
  launchConfetti();

  // Update header best score display
  renderBestScore();
}

/* ── 15. INIT / RESTART GAME ── */

function initGame() {
  // Read difficulty
  state.difficulty = $diffSelect.value;
  const { total } = DIFFICULTIES[state.difficulty];
  state.totalPairs = total / 2;

  // Reset state
  stopTimer();
  state.cards   = buildCards(state.difficulty);
  state.flipped = [];
  state.moves   = 0;
  state.matched = 0;
  state.seconds = 0;
  state.started = false;
  state.locked  = false;

  // Reset UI
  resetTimer();
  updateStats();
  renderStars(0);
  renderBestScore();
  $winOverlay.hidden = true;

  // Render board
  renderBoard();
}

/* ── 16. CONFETTI ── */

/**
 * Pure-canvas confetti — no libraries.
 * Spawns coloured particles that fall with physics.
 */
function launchConfetti() {
  const canvas = $canvas;
  const ctx    = canvas.getContext('2d');
  canvas.width  = window.innerWidth;
  canvas.height = window.innerHeight;

  const COLORS   = ['#7c4dff','#448aff','#ff4081','#ffd700','#1cc97e','#ff9800'];
  const PARTICLES = 160;

  let particles = Array.from({ length: PARTICLES }, () => ({
    x:   Math.random() * canvas.width,
    y:   Math.random() * canvas.height * -0.5,
    r:   Math.random() * 7 + 4,
    color: COLORS[Math.floor(Math.random() * COLORS.length)],
    tilt:  Math.random() * 20 - 10,
    tiltSpeed: Math.random() * 0.08 + 0.02,
    speed: Math.random() * 3.5 + 1.5,
    opacity: 1,
  }));

  let frame;
  let elapsed = 0;
  const DURATION = 4500; // ms
  const start    = performance.now();

  function draw(now) {
    elapsed = now - start;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    particles.forEach(p => {
      // Update
      p.y     += p.speed;
      p.tilt  += p.tiltSpeed;
      p.x     += Math.sin(p.tilt) * 1.5;
      p.opacity = Math.max(0, 1 - elapsed / DURATION);

      // Draw
      ctx.save();
      ctx.globalAlpha = p.opacity;
      ctx.fillStyle   = p.color;
      ctx.beginPath();
      ctx.ellipse(p.x, p.y, p.r, p.r * 0.45, p.tilt, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // Recycle off-screen particles during first 2s
      if (p.y > canvas.height + 20 && elapsed < 2000) {
        p.y = -10;
        p.x = Math.random() * canvas.width;
      }
    });

    if (elapsed < DURATION) {
      frame = requestAnimationFrame(draw);
    } else {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
  }

  cancelAnimationFrame(frame);
  requestAnimationFrame(draw);
}

/* ── 17. EVENT LISTENERS ── */

$newGameBtn.addEventListener('click', initGame);
$playAgainBtn.addEventListener('click', initGame);

// Change difficulty → restart immediately
$diffSelect.addEventListener('change', initGame);

// Close overlay on backdrop click
$winOverlay.addEventListener('click', (e) => {
  if (e.target === $winOverlay) $winOverlay.hidden = true;
});

// Keyboard: Escape closes overlay
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$winOverlay.hidden) {
    $winOverlay.hidden = true;
  }
});

// Resize confetti canvas
window.addEventListener('resize', () => {
  $canvas.width  = window.innerWidth;
  $canvas.height = window.innerHeight;
});

/* ── 18. BOOTSTRAP ── */
initTheme();
initGame();