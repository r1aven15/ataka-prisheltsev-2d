/* АТАКА ПРИШЕЛЬЦЕВ: Оборона — браузерная аркада на Canvas 2D. Без зависимостей. */
(() => {
  'use strict';

  const $ = (s) => document.querySelector(s);
  const TAU = Math.PI * 2;
  const rand = (a, b) => a + Math.random() * (b - a);
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

  const LB_KEY = 'aliens_lb_v1';
  const PILOT_KEY = 'aliens_pilot';
  const SOUND_KEY = 'aliens_sound';

  const canvas = $('#game');
  const ctx = canvas.getContext('2d');

  let W = 0, H = 0, DPR = 1;

  /* ---------------- Сохранения ---------------- */
  const store = {
    get(k, def) { try { const v = localStorage.getItem(k); return v === null ? def : v; } catch (e) { return def; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* ok */ } }
  };
  let lead = [];
  try { lead = JSON.parse(store.get(LB_KEY, '[]')); if (!Array.isArray(lead)) lead = []; } catch (e) { lead = []; }
  function saveLead() { store.set(LB_KEY, JSON.stringify(lead)); }
  const bestScore = () => lead.reduce((m, e) => Math.max(m, e && e.score ? e.score : 0), 0);
  function pilotName() {
    const n = (store.get(PILOT_KEY, '') || '').trim();
    return n || 'Пилот';
  }

  /* ---------------- Звук ---------------- */
  let soundOn = store.get(SOUND_KEY, '1') !== '0';
  let actx = null, noiseBuf = null;
  function audio() {
    if (!soundOn) return null;
    if (!actx) {
      try { actx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { actx = null; }
    }
    if (actx && actx.state === 'suspended') actx.resume();
    return actx;
  }
  function tone(freq, dur, type, vol, delay, slideTo) {
    const c = audio();
    if (!c) return;
    const t0 = c.currentTime + (delay || 0);
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type || 'sine';
    o.frequency.setValueAtTime(freq, t0);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(30, slideTo), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol || 0.08, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g); g.connect(c.destination);
    o.start(t0); o.stop(t0 + dur + 0.03);
  }
  function noise(dur, vol, delay, cut) {
    const c = audio();
    if (!c) return;
    if (!noiseBuf) {
      const len = Math.floor(c.sampleRate * 1);
      noiseBuf = c.createBuffer(1, len, c.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    }
    const t0 = c.currentTime + (delay || 0);
    const src = c.createBufferSource();
    src.buffer = noiseBuf;
    const f = c.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(cut || 1800, t0);
    f.frequency.exponentialRampToValueAtTime(120, t0 + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(vol || 0.2, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(f); f.connect(g); g.connect(c.destination);
    src.start(t0); src.stop(t0 + dur + 0.03);
  }
  const sfx = {
    shoot:   () => tone(960, 0.055, 'sawtooth', 0.026, 0, 430),
    eshoot:  () => tone(340, 0.11, 'square', 0.02, 0, 170),
    explode: () => { noise(0.3, 0.2, 0, 1700); tone(140, 0.26, 'sine', 0.14, 0, 42); },
    bossBoom:() => { noise(0.75, 0.3, 0, 2300); tone(92, 0.6, 'sine', 0.2, 0, 30); noise(0.4, 0.2, 0.25, 1400); },
    hit:     () => { noise(0.42, 0.28, 0, 1200); tone(200, 0.32, 'sawtooth', 0.18, 0, 52); },
    power:   () => { [660, 880, 1175].forEach((f, i) => tone(f, 0.12, 'triangle', 0.1, i * 0.07)); },
    shield:  () => tone(1400, 0.18, 'sine', 0.1, 0, 520),
    wave:    () => { [440, 660].forEach((f, i) => tone(f, 0.16, 'triangle', 0.09, i * 0.1)); },
    boss:    () => { [110, 110, 82].forEach((f, i) => tone(f, 0.28, 'sawtooth', 0.09, i * 0.32)); },
    over:    () => { [440, 349, 294, 220, 165].forEach((f, i) => tone(f, 0.34, 'triangle', 0.1, i * 0.17)); }
  };

  /* ---------------- Состояние ---------------- */
  let state = 'menu'; // menu | playing | paused | over
  let gameTime = 0, lastT = 0;
  let score = 0, wave = 0;
  let enemies = [], pbullets = [], ebullets = [], powerups = [], particles = [], floaters = [];
  let waveQueue = [], waveTime = 0, waveGap = 0, banner = null;
  let shakeT = 0, shakeMag = 0, hudTimer = 0;
  let lastEntry = null;
  const player = { x: 0, y: 0, r: 13, lives: 3, inv: 0, fireCd: 0, rapid: 0, double: 0, shield: 0, tilt: 0 };

  const stars = [];
  const skyline = { cv: null, h: 0 };
  const moon = { x: 0, y: 0, r: 0 };

  /* ---------------- Размер и фон ---------------- */
  function resize() {
    W = window.innerWidth;
    H = window.innerHeight;
    DPR = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(W * DPR);
    canvas.height = Math.round(H * DPR);
    canvas.style.width = W + 'px';
    canvas.style.height = H + 'px';
    buildScene();
    if (player.x === 0) { player.x = W / 2; player.y = H - 110; }
    player.x = clamp(player.x, 22, W - 22);
    player.y = clamp(player.y, H * 0.3, H - 36);
  }

  function buildScene() {
    stars.length = 0;
    const count = Math.round((W * H) / 8500);
    for (let i = 0; i < count; i++) {
      stars.push({ x: Math.random() * W, y: Math.random() * H, r: rand(0.5, 1.8), sp: rand(8, 44), a: rand(0.3, 1), tw: rand(1, 3) });
    }
    moon.r = Math.min(W, H) * 0.13;
    moon.x = W * 0.78;
    moon.y = H * 0.14;

    // силуэт города
    const sh = Math.max(84, Math.round(H * 0.19));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(W * DPR));
    c.height = Math.round(sh * DPR);
    const g = c.getContext('2d');
    g.scale(DPR, DPR);
    let x = -4, seed = 7;
    const rnd = () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };
    while (x < W + 6) {
      const bw = 18 + rnd() * 42;
      const bh = (0.22 + rnd() * 0.78) * sh;
      const by = sh - bh;
      g.fillStyle = '#080d20';
      g.fillRect(x, by, bw, sh);
      if (rnd() > 0.6) g.fillRect(x + bw / 2 - 1, by - 7, 2, 8);
      g.fillStyle = 'rgba(255,200,90,.55)';
      for (let wy = by + 7; wy < sh - 4; wy += 8) {
        for (let wx = x + 4; wx < x + bw - 4; wx += 7) {
          if (rnd() > 0.7) {
            g.globalAlpha = 0.35 + rnd() * 0.5;
            g.fillRect(wx, wy, 3, 4);
            g.globalAlpha = 1;
          }
        }
      }
      x += bw + 2;
    }
    skyline.cv = c;
    skyline.h = sh;
  }

  function drawBg() {
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#070b1c');
    g.addColorStop(0.45, '#0e1c44');
    g.addColorStop(0.78, '#2a1d4e');
    g.addColorStop(1, '#3a1a34');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    // луна
    const mg = ctx.createRadialGradient(moon.x, moon.y, moon.r * 0.2, moon.x, moon.y, moon.r * 2.7);
    mg.addColorStop(0, 'rgba(255,150,120,.4)');
    mg.addColorStop(1, 'rgba(255,150,120,0)');
    ctx.fillStyle = mg;
    ctx.fillRect(moon.x - moon.r * 2.7, moon.y - moon.r * 2.7, moon.r * 5.4, moon.r * 5.4);
    const m2 = ctx.createRadialGradient(moon.x - moon.r * 0.3, moon.y - moon.r * 0.3, moon.r * 0.1, moon.x, moon.y, moon.r);
    m2.addColorStop(0, '#ffd9b8');
    m2.addColorStop(0.6, '#ff9d7a');
    m2.addColorStop(1, '#c9534a');
    ctx.fillStyle = m2;
    ctx.beginPath(); ctx.arc(moon.x, moon.y, moon.r, 0, TAU); ctx.fill();

    // звёзды
    ctx.fillStyle = '#dff1ff';
    for (const s of stars) {
      ctx.globalAlpha = clamp(s.a * (0.62 + 0.38 * Math.sin(gameTime * s.tw + s.x)), 0, 1);
      ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, TAU); ctx.fill();
    }
    ctx.globalAlpha = 1;

    // город
    if (skyline.cv) ctx.drawImage(skyline.cv, 0, H - skyline.h, W, skyline.h);

    // нижняя дымка
    const vg = ctx.createLinearGradient(0, H - 130, 0, H);
    vg.addColorStop(0, 'rgba(4,6,18,0)');
    vg.addColorStop(1, 'rgba(4,6,18,.7)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, H - 130, W, 130);
  }

  /* ---------------- Утилиты рисования ---------------- */
  function rr(x, y, w, h, r) {
    const rad = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.lineTo(x + w - rad, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
    ctx.lineTo(x + w, y + h - rad);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
    ctx.lineTo(x + rad, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
    ctx.lineTo(x, y + rad);
    ctx.quadraticCurveTo(x, y, x + rad, y);
    ctx.closePath();
  }
  const fmt = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');

  /* ---------------- Корабли и тарелки ---------------- */
  function drawPlayer() {
    const p = player;
    if (p.inv > 0 && state === 'playing' && Math.floor(gameTime * 18) % 2 === 0) return;
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.tilt * 0.2);

    // пламя двигателей
    const fl = 10 + Math.random() * 10;
    const fg = ctx.createLinearGradient(0, 14, 0, 20 + fl);
    fg.addColorStop(0, 'rgba(160,246,255,.95)');
    fg.addColorStop(0.5, 'rgba(60,150,255,.7)');
    fg.addColorStop(1, 'rgba(60,150,255,0)');
    ctx.fillStyle = fg;
    ctx.beginPath(); ctx.moveTo(-6, 14); ctx.lineTo(0, 19 + fl); ctx.lineTo(6, 14); ctx.closePath(); ctx.fill();

    // крылья
    ctx.fillStyle = '#2d6f8f';
    ctx.strokeStyle = '#081d2c';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(-7, -4); ctx.lineTo(-24, 12); ctx.lineTo(-20, 18); ctx.lineTo(-6, 13); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(7, -4); ctx.lineTo(24, 12); ctx.lineTo(20, 18); ctx.lineTo(6, 13); ctx.closePath(); ctx.fill(); ctx.stroke();

    // корпус
    const bg = ctx.createLinearGradient(-10, 0, 10, 0);
    bg.addColorStop(0, '#7fd0e8');
    bg.addColorStop(0.5, '#f2fbff');
    bg.addColorStop(1, '#6bb8d4');
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.moveTo(0, -28); ctx.lineTo(7, -8); ctx.lineTo(9, 10); ctx.lineTo(5, 16); ctx.lineTo(-5, 16); ctx.lineTo(-9, 10); ctx.lineTo(-7, -8);
    ctx.closePath(); ctx.fill(); ctx.stroke();

    // оранжевая полоса
    ctx.fillStyle = '#ff9a3c';
    ctx.fillRect(-8, 5, 16, 3.4);

    // кабина
    ctx.fillStyle = '#123a55';
    ctx.beginPath(); ctx.ellipse(0, -8, 4.2, 7.5, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = 'rgba(150,242,255,.85)';
    ctx.beginPath(); ctx.ellipse(-1.2, -10, 1.6, 3.2, -0.2, 0, TAU); ctx.fill();

    // огни на крыльях
    ctx.fillStyle = '#55ecff';
    ctx.beginPath(); ctx.arc(-20, 14, 2, 0, TAU); ctx.fill();
    ctx.beginPath(); ctx.arc(20, 14, 2, 0, TAU); ctx.fill();
    ctx.restore();

    // щит
    if (p.shield > 0) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = 'rgba(110,235,255,' + (0.5 + 0.3 * Math.sin(gameTime * 8)) + ')';
      ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.arc(p.x, p.y, 31 + Math.sin(gameTime * 6) * 2, 0, TAU); ctx.stroke();
      ctx.restore();
    }
  }

  function drawUfo(e) {
    const t = gameTime;
    ctx.save();
    ctx.translate(e.x, e.y);
    let s = e.type === 'scout' ? 0.72 : e.type === 'fighter' ? 1 : e.type === 'tank' ? 1.36 : 2.7;
    if (e.type === 'scout') s *= 1 + Math.sin(t * 3 + e.t) * 0.04;
    ctx.scale(s, s);
    const flash = e.hitT > 0;

    // корпус тарелки
    const body = ctx.createLinearGradient(0, -14, 0, 16);
    if (flash) { body.addColorStop(0, '#ffffff'); body.addColorStop(1, '#ffe7b0'); }
    else { body.addColorStop(0, '#93a8bd'); body.addColorStop(0.5, '#4c5d74'); body.addColorStop(1, '#222c40'); }
    ctx.fillStyle = body;
    ctx.strokeStyle = '#0a1120';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.ellipse(0, 2, 26, 10, 0, 0, TAU); ctx.fill(); ctx.stroke();

    // нижняя часть
    ctx.fillStyle = flash ? '#ffe1f0' : '#1d2940';
    ctx.beginPath(); ctx.ellipse(0, 8, 16, 6, 0, 0, TAU); ctx.fill(); ctx.stroke();

    // купол
    ctx.fillStyle = flash ? '#ffffff' : '#9be9ff';
    ctx.beginPath(); ctx.ellipse(0, -4, 13, 10, 0, Math.PI, TAU); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,.55)';
    ctx.beginPath(); ctx.ellipse(-4, -8, 4, 2.4, -0.5, 0, TAU); ctx.fill();

    // огни по краю
    const cols = e.type === 'tank' ? ['#ff5a5a', '#ffb648', '#ff5a5a']
      : e.type === 'boss' ? ['#ff3cdc', '#ff5a5a', '#ffb648']
      : ['#55ecff', '#ffd45e', '#ff7de5'];
    for (let i = -2; i <= 2; i++) {
      const on = Math.sin(t * 5 + i * 1.3 + e.t) > -0.2;
      ctx.fillStyle = on ? cols[(i + 2) % cols.length] : '#16223a';
      ctx.beginPath(); ctx.arc(i * 8, 3 + (i % 2 ? 0.5 : 0), 2.2, 0, TAU); ctx.fill();
    }

    if (e.type === 'boss') {
      ctx.fillStyle = '#16223a';
      for (const sx of [-30, 30]) {
        ctx.beginPath(); ctx.ellipse(sx, 6, 8, 6, 0, 0, TAU); ctx.fill(); ctx.stroke();
      }
      ctx.fillStyle = 'rgba(255,80,110,' + (0.6 + 0.4 * Math.sin(t * 6)) + ')';
      ctx.beginPath(); ctx.arc(0, 6, 7, 0, TAU); ctx.fill();
    }
    ctx.restore();

    if (e.type === 'tank' && state !== 'menu') {
      const w = 44;
      ctx.fillStyle = 'rgba(0,0,0,.45)';
      ctx.fillRect(e.x - w / 2, e.y - e.r - 14, w, 5);
      ctx.fillStyle = '#ff7a4d';
      ctx.fillRect(e.x - w / 2, e.y - e.r - 14, w * clamp(e.hp / e.maxhp, 0, 1), 5);
    }
  }

  function drawPowerups() {
    for (const p of powerups) {
      const col = p.type === 'rapid' ? '#ffd45e' : p.type === 'double' ? '#ff7de5' : p.type === 'shield' ? '#6fe6ff' : '#ff6b8a';
      const sym = p.type === 'rapid' ? '⚡' : p.type === 'double' ? '2×' : p.type === 'shield' ? '🛡' : '❤';
      ctx.save();
      ctx.translate(p.x, p.y + Math.sin(p.t * 3) * 3);
      ctx.globalCompositeOperation = 'lighter';
      const g = ctx.createRadialGradient(0, 0, 2, 0, 0, 26);
      g.addColorStop(0, col);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.globalAlpha = 0.55;
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(0, 0, 26, 0, TAU); ctx.fill();
      ctx.restore();

      ctx.save();
      ctx.translate(p.x, p.y + Math.sin(p.t * 3) * 3);
      ctx.fillStyle = 'rgba(8,14,34,.9)';
      ctx.strokeStyle = col;
      ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.arc(0, 0, 15, 0, TAU); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.font = '800 14px "Segoe UI", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(sym, 0, 1);
      ctx.restore();
    }
  }

  function drawBullets() {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const b of pbullets) {
      ctx.fillStyle = 'rgba(85,236,255,.32)';
      ctx.fillRect(b.x - 5, b.y - 12, 10, 24);
      ctx.fillStyle = 'rgba(190,250,255,.75)';
      ctx.fillRect(b.x - 2.5, b.y - 10, 5, 20);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(b.x - 1.2, b.y - 8, 2.4, 16);
    }
    for (const b of ebullets) {
      const g = ctx.createRadialGradient(b.x, b.y, 0, b.x, b.y, b.r * 3.2);
      g.addColorStop(0, '#ffffff');
      g.addColorStop(0.25, b.color || '#ff5a6a');
      g.addColorStop(1, 'rgba(255,60,90,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(b.x, b.y, b.r * 3.2, 0, TAU); ctx.fill();
    }
    ctx.restore();
  }

  function drawParticles() {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const p of particles) {
      const a = clamp(p.life / p.max, 0, 1);
      ctx.globalAlpha = a;
      if (p.ring) {
        ctx.strokeStyle = p.color;
        ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(p.x, p.y, p.size * (1.6 - a), 0, TAU); ctx.stroke();
      } else {
        ctx.fillStyle = p.color;
        ctx.beginPath(); ctx.arc(p.x, p.y, p.size * (0.4 + 0.6 * a), 0, TAU); ctx.fill();
      }
    }
    ctx.restore();
    ctx.globalAlpha = 1;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.font = '900 16px "Segoe UI", system-ui, sans-serif';
    for (const f of floaters) {
      ctx.globalAlpha = clamp(f.life / 0.8, 0, 1);
      ctx.fillStyle = f.color || '#ffe28a';
      ctx.fillText(f.text, f.x, f.y - (1 - f.life / 0.8) * 26);
    }
    ctx.restore();
    ctx.globalAlpha = 1;
  }

  function drawBossBar() {
    const b = enemies.find((e) => e.type === 'boss');
    if (!b) return;
    const bw = Math.min(Math.max(170, W - 110), 420);
    const bx = (W - bw) / 2;
    const by = 100;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffd9b3';
    ctx.font = '800 10px "Segoe UI", system-ui, sans-serif';
    ctx.fillText('МАТЕРИНСКИЙ КОРАБЛЬ', W / 2, by - 3);
    ctx.fillStyle = 'rgba(6,10,26,.72)';
    rr(bx - 5, by, bw + 10, 16, 8); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.12)';
    rr(bx, by + 4, bw, 8, 4); ctx.fill();
    const g = ctx.createLinearGradient(bx, 0, bx + bw, 0);
    g.addColorStop(0, '#ff5a5a');
    g.addColorStop(1, '#ffb648');
    ctx.fillStyle = g;
    rr(bx, by + 4, Math.max(2, bw * clamp(b.hp / b.maxhp, 0, 1)), 8, 4); ctx.fill();
    ctx.restore();
  }

  function drawBanner() {
    if (!banner || banner.t <= 0) return;
    const a = clamp(Math.min(banner.t * 1.6, (banner.max - banner.t) * 4), 0, 1);
    ctx.save();
    ctx.globalAlpha = a;
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 clamp(30px, 9vw, 44px) "Segoe UI", system-ui, sans-serif';
    ctx.shadowColor = 'rgba(85,236,255,.75)';
    ctx.shadowBlur = 24;
    ctx.fillText(banner.text, W / 2, H * 0.36);
    if (banner.sub) {
      ctx.shadowBlur = 0;
      ctx.fillStyle = '#bfe9ff';
      ctx.font = '700 15px "Segoe UI", system-ui, sans-serif';
      ctx.fillText(banner.sub, W / 2, H * 0.36 + 30);
    }
    ctx.restore();
  }

  /* ---------------- Частицы и тряска ---------------- */
  function shake(t, mag) {
    shakeT = Math.max(shakeT, t);
    shakeMag = Math.max(shakeMag, mag);
  }
  function boom(x, y, power) {
    const n = Math.round(14 * power);
    const cols = ['#ffd45e', '#ff8a3d', '#ff5a5a', '#fff2c2', '#88ff9a'];
    for (let i = 0; i < n; i++) {
      const a = Math.random() * TAU;
      const sp = rand(40, 260) * power;
      particles.push({
        x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
        life: rand(0.3, 0.7), max: 0.7, color: cols[Math.floor(Math.random() * cols.length)], size: rand(2, 5) * power
      });
    }
    particles.push({ x, y, vx: 0, vy: 0, life: 0.22, max: 0.22, color: '#ffe9b0', size: 26 * power, ring: true });
  }
  function hitSpark(x, y) {
    for (let i = 0; i < 4; i++) {
      const a = Math.random() * TAU;
      particles.push({ x, y, vx: Math.cos(a) * rand(30, 120), vy: Math.sin(a) * rand(30, 120), life: 0.2, max: 0.2, color: '#aef6ff', size: 2 });
    }
  }

  /* ---------------- Враги ---------------- */
  function makeScout(x, y) {
    const n = wave;
    return {
      type: 'scout', x, baseX: x, y: y === undefined ? -40 : y, vy: 70 + n * 4, r: 20, hp: 1, maxhp: 1,
      score: 10, t: rand(0, 6), amp: rand(14, 34), sway: rand(1.2, 2.2), shootCd: rand(1.6, 3.2), hitT: 0
    };
  }
  function makeFighter(x) {
    const n = wave;
    const hp = 2 + Math.floor(n / 4);
    return {
      type: 'fighter', x, baseX: x, y: -50, vy: 95, r: 27, hp, maxhp: hp, score: 25, t: rand(0, 6),
      targetY: rand(H * 0.18, H * 0.34), dir: Math.random() < 0.5 ? -1 : 1, speed: 80 + Math.min(70, n * 5),
      shootCd: rand(0.8, 1.4), hitT: 0
    };
  }
  function makeTank(x) {
    const n = wave;
    const hp = 5 + Math.floor(n / 2);
    return {
      type: 'tank', x, baseX: x, y: -70, vy: 55, r: 38, hp, maxhp: hp, score: 50, t: rand(0, 6),
      targetY: Math.max(110, H * 0.17), dir: Math.random() < 0.5 ? -1 : 1, speed: 46, amp: Math.min(W * 0.22, 150),
      shootCd: rand(1.4, 2.2), hitT: 0
    };
  }
  function makeBoss() {
    const n = wave;
    const hp = 45 + n * 10;
    return {
      type: 'boss', x: W / 2, y: -130, vy: 95, r: 76, hp, maxhp: hp, score: 400 + n * 60,
      t: 0, targetY: Math.max(185, H * 0.23), dir: Math.random() < 0.5 ? -1 : 1, speed: 62 + Math.min(30, n * 2),
      mode: 0, shootCd: 1.4, hitT: 0
    };
  }

  function spawnEnemy(spec) {
    if (spec.type === 'scout') enemies.push(makeScout(clamp(spec.x, 34, W - 34)));
    else if (spec.type === 'fighter') enemies.push(makeFighter(clamp(spec.x, 60, W - 60)));
    else if (spec.type === 'tank') enemies.push(makeTank(clamp(spec.x, 90, W - 90)));
    else if (spec.type === 'boss') enemies.push(makeBoss());
  }

  function eShoot(x, y, angle, speed, color, r) {
    ebullets.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, r: r || 5, color: color || '#ff5a6a' });
    sfx.eshoot();
  }

  function makePowerup(x, y) {
    let type;
    const roll = Math.random();
    if (roll < 0.3) type = 'rapid';
    else if (roll < 0.6) type = 'double';
    else if (roll < 0.85) type = player.lives < 4 ? 'heart' : 'shield';
    else type = player.lives < 5 ? 'heart' : 'rapid';
    return { x: clamp(x, 26, W - 26), y, r: 15, vy: 78, t: rand(0, 6), type };
  }

  function startWave(n) {
    wave = n;
    waveQueue = [];
    waveTime = 0;
    if (n % 5 === 0) {
      banner = { text: 'ВОЛНА ' + n + ' · БОСС', sub: 'Материнский корабль', t: 2.4, max: 2.4 };
      waveQueue.push({ t: 0.7, type: 'boss', x: W / 2 });
      const extra = 2 + Math.floor(n / 5);
      for (let i = 0; i < extra; i++) waveQueue.push({ t: 3 + i * 2.6, type: 'scout', x: rand(50, W - 50) });
      sfx.boss();
      return;
    }
    banner = { text: 'ВОЛНА ' + n, sub: n === 1 ? 'Отрази атаку!' : 'Они не сдаются!', t: 1.8, max: 1.8 };
    sfx.wave();
    const scouts = 4 + Math.min(12, n * 2);
    const fighters = n >= 2 ? Math.floor(n / 2) : 0;
    const tanks = Math.floor((n - 1) / 3);
    let t = 1.4;
    for (let i = 0; i < scouts; i++) {
      waveQueue.push({ t, type: 'scout', x: rand(46, W - 46) });
      t += Math.max(0.28, 0.62 - n * 0.03);
      if (i % 4 === 3) t += 0.45;
    }
    for (let i = 0; i < fighters; i++) { waveQueue.push({ t, type: 'fighter', x: rand(70, W - 70) }); t += 0.85; }
    for (let i = 0; i < tanks; i++) { waveQueue.push({ t, type: 'tank', x: rand(90, W - 90) }); t += 1.3; }
    waveQueue.sort((a, b) => a.t - b.t);
  }

  function damageEnemy(e, dmg) {
    e.hp -= dmg;
    e.hitT = 0.08;
    if (e.hp <= 0) killEnemy(e);
  }

  function killEnemy(e) {
    const idx = enemies.indexOf(e);
    if (idx >= 0) enemies.splice(idx, 1);
    const gained = Math.round(e.score * (1 + (wave - 1) * 0.05));
    score += gained;
    floaters.push({ x: e.x, y: e.y - 12, text: '+' + gained, color: '#ffe28a', life: 0.8 });
    if (e.type === 'boss') {
      boom(e.x, e.y, 2.8);
      boom(e.x - 46, e.y + 22, 1.8);
      boom(e.x + 46, e.y + 22, 1.8);
      shake(0.5, 22);
      sfx.bossBoom();
      for (let i = 0; i < 3; i++) powerups.push(makePowerup(e.x + rand(-70, 70), e.y + rand(-10, 20)));
    } else {
      boom(e.x, e.y, e.type === 'tank' ? 1.8 : e.type === 'fighter' ? 1.2 : 0.9);
      shake(e.type === 'tank' ? 0.22 : 0.1, e.type === 'tank' ? 11 : 5);
      sfx.explode();
      const chance = e.type === 'tank' ? 0.5 : e.type === 'fighter' ? 0.2 : 0.08;
      if (Math.random() < chance) powerups.push(makePowerup(e.x, e.y));
    }
  }

  function hurtPlayer() {
    if (player.inv > 0 || state !== 'playing') return;
    if (player.shield > 0) {
      player.shield = 0;
      player.inv = 1;
      sfx.shield();
      boom(player.x, player.y, 0.8);
      floaters.push({ x: player.x, y: player.y - 30, text: 'Щит сбит', color: '#8ef0ff', life: 0.8 });
      return;
    }
    player.lives -= 1;
    player.inv = 1.8;
    shake(0.35, 15);
    sfx.hit();
    boom(player.x, player.y, 1.1);
    if (player.lives <= 0) endGame();
  }

  /* ---------------- Игровой цикл ---------------- */
  function update(dt) {
    gameTime += dt;
    if (shakeT > 0) { shakeT = Math.max(0, shakeT - dt); if (shakeT === 0) shakeMag = 0; }

    // звёзды
    for (const s of stars) {
      s.y += s.sp * dt;
      if (s.y > H + 2) { s.y = -2; s.x = Math.random() * W; }
    }

    if (state !== 'playing') {
      // затухание эффектов после конца игры
      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i];
        p.life -= dt;
        p.x += p.vx * dt; p.y += p.vy * dt;
        if (p.life <= 0) particles.splice(i, 1);
      }
      return;
    }

    const p = player;
    if (p.inv > 0) p.inv = Math.max(0, p.inv - dt);
    if (p.rapid > 0) p.rapid = Math.max(0, p.rapid - dt);
    if (p.double > 0) p.double = Math.max(0, p.double - dt);
    p.tilt *= Math.max(0, 1 - dt * 7);

    // клавиатура
    let kx = 0, ky = 0;
    const k = keys;
    if (k.has('arrowleft') || k.has('a') || k.has('ф')) kx -= 1;
    if (k.has('arrowright') || k.has('d') || k.has('в')) kx += 1;
    if (k.has('arrowup') || k.has('w') || k.has('ц')) ky -= 1;
    if (k.has('arrowdown') || k.has('s') || k.has('ы')) ky += 1;
    if (kx || ky) {
      p.x += kx * 360 * dt;
      p.y += ky * 360 * dt;
      p.tilt = kx * 0.7;
    }
    p.x = clamp(p.x, 22, W - 22);
    p.y = clamp(p.y, H * 0.3, H - 36);

    // стрельба игрока
    p.fireCd -= dt;
    if (p.fireCd <= 0) {
      p.fireCd = p.rapid > 0 ? 0.085 : 0.15;
      const y = p.y - 26;
      if (p.double > 0) {
        pbullets.push({ x: p.x - 8, y, vy: -950, r: 4, dmg: 1 });
        pbullets.push({ x: p.x + 8, y, vy: -950, r: 4, dmg: 1 });
      } else {
        pbullets.push({ x: p.x, y, vy: -970, r: 4, dmg: 1 });
      }
      sfx.shoot();
      particles.push({ x: p.x, y: y - 2, vx: rand(-20, 20), vy: rand(-130, -40), life: 0.12, max: 0.12, color: '#9ff3ff', size: 2.4 });
    }

    // баннер и волны
    if (banner) { banner.t -= dt; if (banner.t <= 0) banner = null; }
    if (waveQueue.length) {
      waveTime += dt;
      while (waveQueue.length && waveQueue[0].t <= waveTime) spawnEnemy(waveQueue.shift());
    } else if (enemies.length === 0) {
      if (waveGap <= 0) waveGap = 1.25;
      waveGap -= dt;
      if (waveGap <= 0) { waveGap = 0; startWave(wave + 1); }
    }

    // враги
    for (let i = enemies.length - 1; i >= 0; i--) {
      const e = enemies[i];
      if (e.hitT > 0) e.hitT = Math.max(0, e.hitT - dt);
      e.t += dt;
      const aim = () => Math.atan2(p.y - e.y, p.x - e.x);

      if (e.type === 'scout') {
        e.y += e.vy * dt;
        e.x = clamp(e.baseX + Math.sin(e.t * e.sway) * e.amp, 26, W - 26);
        if (e.y > 30 && e.y < H * 0.62) {
          e.shootCd -= dt;
          if (e.shootCd <= 0) {
            eShoot(e.x, e.y + 10, aim() + rand(-0.15, 0.15), 170 + Math.min(80, wave * 5), '#ff8a6a', 5);
            e.shootCd = rand(2.3, 3.9) / (1 + Math.min(1, wave * 0.04));
          }
        }
      } else if (e.type === 'fighter') {
        if (e.y < e.targetY) {
          e.y += e.vy * dt;
          e.x += (e.baseX - e.x) * Math.min(1, dt * 2);
        } else {
          e.y = e.targetY + Math.sin(e.t * 2) * 8;
          e.x += e.dir * e.speed * dt;
          if (e.x < 46) { e.x = 46; e.dir = 1; }
          if (e.x > W - 46) { e.x = W - 46; e.dir = -1; }
        }
        e.shootCd -= dt;
        if (e.y > 20 && e.shootCd <= 0) {
          eShoot(e.x, e.y + 12, aim(), 210 + Math.min(90, wave * 6), '#ff5a6a', 5.5);
          e.shootCd = Math.max(0.75, 1.7 - wave * 0.04) * rand(0.85, 1.15);
        }
      } else if (e.type === 'tank') {
        if (e.y < e.targetY) e.y += e.vy * dt;
        else {
          e.y = e.targetY + Math.sin(e.t * 1.3) * 6;
          e.x += e.dir * e.speed * dt;
          if (e.x < e.baseX - e.amp) e.dir = 1;
          if (e.x > e.baseX + e.amp) e.dir = -1;
        }
        e.shootCd -= dt;
        if (e.y > 20 && e.shootCd <= 0) {
          const base = aim();
          for (const off of [-0.3, 0, 0.3]) eShoot(e.x, e.y + 16, base + off, 180 + Math.min(70, wave * 5), '#ffb648', 6);
          e.shootCd = Math.max(1.3, 2.4 - wave * 0.05);
        }
      } else if (e.type === 'boss') {
        if (e.y < e.targetY) {
          e.y += e.vy * dt;
        } else {
          e.y = e.targetY + Math.sin(e.t * 1.2) * 10;
          e.x += e.dir * e.speed * dt;
          if (e.x < 122) { e.x = 122; e.dir = 1; }
          if (e.x > W - 122) { e.x = W - 122; e.dir = -1; }
          e.shootCd -= dt;
          if (e.shootCd <= 0) {
            const low = e.hp < e.maxhp * 0.5;
            if (e.mode === 0) {
              const n = low ? 9 : 7;
              for (let q = 0; q < n; q++) {
                const a = Math.PI / 2 - 0.95 + (1.9 * q) / (n - 1);
                eShoot(e.x, e.y + 42, a, 200 + wave * 3, '#ff5a6a', 6);
              }
              e.mode = 1;
              e.shootCd = low ? 1.15 : 1.5;
            } else if (e.mode === 1) {
              const base = aim();
              for (const off of [-26, 0, 26]) {
                eShoot(e.x + off, e.y + 30, base, 280 + wave * 3, '#ff9a5a', 6);
              }
              e.mode = 2;
              e.shootCd = low ? 0.95 : 1.3;
            } else {
              if (enemies.length < 16) {
                enemies.push(makeScout(clamp(e.x - 70, 30, W - 30), e.y + 20));
                enemies.push(makeScout(clamp(e.x + 70, 30, W - 30), e.y + 20));
              }
              eShoot(e.x, e.y + 36, Math.PI / 2, 255, '#ff5a6a', 6);
              e.mode = 0;
              e.shootCd = low ? 1.2 : 1.6;
            }
          }
        }
      }

      if (e.y > H + 90 && e.type !== 'boss') { enemies.splice(i, 1); }
    }

    // пули игрока
    for (let i = pbullets.length - 1; i >= 0; i--) {
      const b = pbullets[i];
      b.y += b.vy * dt;
      if (b.y < -24) { pbullets.splice(i, 1); continue; }
      for (let j = enemies.length - 1; j >= 0; j--) {
        const e = enemies[j];
        const er = e.type === 'boss' ? e.r * 0.9 : e.r * 0.82;
        const dx = b.x - e.x, dy = b.y - e.y;
        if (dx * dx + dy * dy < (er + b.r) * (er + b.r)) {
          hitSpark(b.x, b.y);
          pbullets.splice(i, 1);
          damageEnemy(e, b.dmg);
          break;
        }
      }
    }

    // пули врагов
    for (let i = ebullets.length - 1; i >= 0; i--) {
      const b = ebullets[i];
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      if (b.y > H + 30 || b.y < -30 || b.x < -30 || b.x > W + 30) { ebullets.splice(i, 1); continue; }
      const dx = b.x - p.x, dy = b.y - p.y;
      const rr2 = p.r + b.r;
      if (dx * dx + dy * dy < rr2 * rr2) {
        ebullets.splice(i, 1);
        hurtPlayer();
        if (state !== 'playing') return;
      }
    }

    // столкновение с корпусами врагов
    for (let i = enemies.length - 1; i >= 0; i--) {
      const e = enemies[i];
      const rr2 = e.r * 0.62 + p.r;
      const dx = e.x - p.x, dy = e.y - p.y;
      if (dx * dx + dy * dy < rr2 * rr2) {
        if (e.type !== 'boss') {
          damageEnemy(e, 3);
        } else {
          e.hp -= 1; e.hitT = 0.08;
          if (e.hp <= 0) killEnemy(e);
        }
        hurtPlayer();
        if (state !== 'playing') return;
      }
    }

    // бонусы
    for (let i = powerups.length - 1; i >= 0; i--) {
      const u = powerups[i];
      u.t += dt;
      u.y += u.vy * dt;
      if (u.y > H + 30) { powerups.splice(i, 1); continue; }
      const dx = u.x - p.x, dy = u.y - p.y;
      if (dx * dx + dy * dy < 32 * 32) {
        powerups.splice(i, 1);
        applyPowerup(u.type);
      }
    }

    // частицы и всплывающий текст
    for (let i = particles.length - 1; i >= 0; i--) {
      const q = particles[i];
      q.life -= dt;
      q.x += q.vx * dt; q.y += q.vy * dt;
      q.vx *= (1 - dt * 2.2); q.vy *= (1 - dt * 2.2);
      if (q.life <= 0) particles.splice(i, 1);
    }
    for (let i = floaters.length - 1; i >= 0; i--) {
      const f = floaters[i];
      f.life -= dt;
      if (f.life <= 0) floaters.splice(i, 1);
    }

    // HUD
    hudTimer -= dt;
    if (hudTimer <= 0) { hudTimer = 0.15; updateHud(); }
  }

  function applyPowerup(type) {
    sfx.power();
    let msg = '';
    if (type === 'rapid') { player.rapid = Math.max(player.rapid, 8); msg = '⚡ Скорострельность!'; }
    else if (type === 'double') { player.double = Math.max(player.double, 10); msg = '2× Двойной выстрел!'; }
    else if (type === 'shield') { player.shield = 1; msg = '🛡️ Щит активен!'; }
    else if (type === 'heart') { player.lives = Math.min(5, player.lives + 1); msg = '❤️ +1 жизнь'; }
    floaters.push({ x: player.x, y: player.y - 34, text: msg, color: '#bfefff', life: 1.3 });
    updateHud();
  }

  function render() {
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    drawBg();

    let sx = 0, sy = 0;
    if (shakeT > 0) {
      const k = Math.min(1, shakeT * 3.5);
      sx = rand(-1, 1) * shakeMag * k;
      sy = rand(-1, 1) * shakeMag * k;
    }
    ctx.save();
    ctx.translate(sx, sy);
    if (state === 'menu') {
      drawMenuScene();
    } else {
      drawPowerups();
      for (const e of enemies) drawUfo(e);
      drawPlayer();
      drawBullets();
      drawParticles();
    }
    ctx.restore();

    drawBossBar();
    drawBanner();
  }

  // Живая сцена на фоне главного меню: тарелки кружат над городом, истребитель ждёт внизу.
  function drawMenuScene() {
    const t = gameTime;
    const s = Math.min(1.25, Math.max(0.72, W / 520));
    const defs = [
      { k: 0.78, ax: 0.24, ay: 0.2, sp: 0.55, ph: 0.4, rot: -0.08, type: 'tank' },
      { k: 0.55, ax: 0.72, ay: 0.16, sp: 0.75, ph: 2.1, rot: 0.07, type: 'fighter' },
      { k: 0.44, ax: 0.45, ay: 0.1, sp: 0.92, ph: 4.2, rot: -0.04, type: 'scout' },
      { k: 0.5, ax: 0.85, ay: 0.32, sp: 0.63, ph: 5.3, rot: 0.05, type: 'scout' },
      { k: 0.42, ax: 0.1, ay: 0.33, sp: 0.7, ph: 1.2, rot: -0.06, type: 'scout' }
    ];
    for (const d of defs) {
      const e = {
        type: d.type, x: W * d.ax + Math.sin(t * d.sp + d.ph) * 26, y: H * d.ay + Math.sin(t * d.sp * 1.3 + d.ph) * 12,
        r: 22, hp: 1, maxhp: 1, t: t + d.ph, hitT: 0
      };
      ctx.save();
      ctx.globalAlpha = 0.92;
      drawUfo(e);
      ctx.restore();
    }
    ctx.save();
    ctx.translate(0, -H * 0.06);
    player.inv = 0; player.shield = 0; player.tilt = Math.sin(t * 0.8) * 0.12;
    drawPlayer();
    ctx.restore();
    // редкие искры-звёздочки вокруг тарелок
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 5; i++) {
      const a = t * 0.5 + i * 1.3;
      const x = W * 0.35 + Math.sin(a) * W * 0.4;
      const y = H * 0.16 + Math.cos(a * 1.4) * H * 0.12;
      ctx.globalAlpha = 0.3 + 0.3 * Math.sin(t * 2 + i);
      ctx.fillStyle = '#9becff';
      ctx.beginPath(); ctx.arc(x, y, 1.6 + (i % 2), 0, TAU); ctx.fill();
    }
    ctx.restore();
  }

  let rafId = 0;
  function frame(now) {
    const dt = Math.min(0.045, Math.max(0.001, (now - lastT) / 1000));
    lastT = now;
    if (state !== 'paused') update(dt);
    render();
    rafId = requestAnimationFrame(frame);
  }

  /* ---------------- HUD и оверлеи ---------------- */
  function updateHud() {
    $('#score').textContent = fmt(score);
    $('#wave').textContent = Math.max(1, wave);
    const slots = Math.max(3, player.lives);
    let html = '';
    for (let i = 0; i < slots; i++) html += '<span class="' + (i < player.lives ? '' : 'dead') + '">❤</span>';
    $('#lives').innerHTML = html;
    let buffs = '';
    if (player.rapid > 0) buffs += '<span class="buff rapid">⚡ ' + Math.ceil(player.rapid) + ' с</span>';
    if (player.double > 0) buffs += '<span class="buff double">2× ' + Math.ceil(player.double) + ' с</span>';
    if (player.shield > 0) buffs += '<span class="buff shield">🛡️ щит</span>';
    $('#buffs').innerHTML = buffs;
  }

  function hideOverlays() {
    ['menu', 'howto', 'top', 'pause', 'over'].forEach((id) => $('#' + id).classList.add('hidden'));
  }
  function toMenu() {
    state = 'menu';
    hideOverlays();
    $('#hud').classList.add('hidden');
    $('#menu').classList.remove('hidden');
    refreshMenu();
  }
  function refreshMenu() {
    $('#bestMenu').innerHTML = '🏆 Рекорд: <b>' + fmt(bestScore()) + '</b>';
    $('#soundBtn2').textContent = soundOn ? '🔊' : '🔇';
  }
  function startGame() {
    state = 'playing';
    score = 0; wave = 0;
    enemies = []; pbullets = []; ebullets = []; powerups = []; particles = []; floaters = [];
    waveQueue = []; waveTime = 0; waveGap = 0; banner = null;
    shakeT = 0; shakeMag = 0;
    player.x = W / 2; player.y = H - 110; player.lives = 3; player.inv = 2;
    player.fireCd = 0.25; player.rapid = 0; player.double = 0; player.shield = 0; player.tilt = 0;
    lastEntry = null;
    hideOverlays();
    $('#hud').classList.remove('hidden');
    updateHud();
    startWave(1);
    lastT = performance.now();
  }
  function pauseGame() {
    if (state !== 'playing') return;
    state = 'paused';
    $('#pause').classList.remove('hidden');
  }
  function resumeGame() {
    if (state !== 'paused') return;
    state = 'playing';
    $('#pause').classList.add('hidden');
    lastT = performance.now();
  }

  function renderTopList(el, highlight) {
    el.innerHTML = '';
    if (!lead.length) {
      el.innerHTML = '<div class="top-empty">Рекордов пока нет. Сыграйте первым!</div>';
      return;
    }
    lead.slice(0, 5).forEach((e, i) => {
      const row = document.createElement('div');
      row.className = 'top-row' + (e === highlight ? ' me' : '');
      row.innerHTML =
        '<span class="place">' + (i + 1) + '</span>' +
        '<span class="tname"></span>' +
        '<span class="twave">волна ' + (e.wave || 1) + '</span>' +
        '<span class="tscore">' + fmt(e.score || 0) + '</span>';
      row.querySelector('.tname').textContent = e.name || 'Пилот';
      el.appendChild(row);
    });
  }

  function endGame() {
    state = 'over';
    sfx.over();
    boom(player.x, player.y, 1.6);
    shake(0.5, 18);
    const prevBest = bestScore();
    const isBest = score > prevBest && score > 0;
    const entry = { name: pilotName(), score, wave: Math.max(1, wave), date: Date.now() };
    lead.push(entry);
    lead.sort((a, b) => (b.score || 0) - (a.score || 0));
    lead = lead.slice(0, 7);
    saveLead();
    lastEntry = entry;

    $('#hud').classList.add('hidden');
    setTimeout(() => {
      if (state !== 'over') return;
      $('#finalScore').textContent = fmt(score);
      $('#finalWave').textContent = Math.max(1, wave);
      $('#finalBest').textContent = fmt(bestScore());
      $('#newRecord').classList.toggle('hidden', !isBest);
      $('#pilotName').value = store.get(PILOT_KEY, '');
      renderTopList($('#overTop'), lastEntry);
      $('#over').classList.remove('hidden');
    }, 750);
  }

  function share() {
    const text = 'Я набрал ' + fmt(score) + ' очков и дошёл до волны ' + Math.max(1, wave) +
      ' в игре «Атака пришельцев: Оборона»! Побей мой рекорд: ' + location.href;
    if (navigator.share) {
      navigator.share({ title: 'Атака пришельцев: Оборона', text, url: location.href }).catch(() => {});
      return;
    }
    const done = () => toast('Результат скопирован — отправьте другу');
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(() => window.prompt('Скопируйте текст:', text));
    } else {
      window.prompt('Скопируйте текст:', text);
    }
  }

  let toastTimer = 0;
  function toast(text) {
    const el = $('#toast');
    el.textContent = text;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2400);
  }

  /* ---------------- Ввод ---------------- */
  const keys = new Set();
  const pointer = { down: false, lx: 0, ly: 0 };

  function bind() {
    canvas.addEventListener('pointerdown', (e) => {
      if (state !== 'playing') return;
      pointer.down = true;
      pointer.lx = e.clientX;
      pointer.ly = e.clientY;
      try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* ok */ }
    });
    canvas.addEventListener('pointermove', (e) => {
      if (state !== 'playing') return;
      if (pointer.down) {
        const dx = e.clientX - pointer.lx;
        const dy = e.clientY - pointer.ly;
        pointer.lx = e.clientX;
        pointer.ly = e.clientY;
        player.x = clamp(player.x + dx, 22, W - 22);
        player.y = clamp(player.y + dy, H * 0.3, H - 36);
        player.tilt = clamp(dx * 0.06, -1, 1);
      } else if (e.pointerType === 'mouse') {
        const dx = (e.clientX - player.x) * 0.32;
        player.x = clamp(player.x + dx, 22, W - 22);
        player.y = clamp(player.y + (e.clientY - player.y) * 0.32, H * 0.3, H - 36);
        player.tilt = clamp(dx * 0.05, -1, 1);
      }
    });
    const up = () => { pointer.down = false; };
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);

    window.addEventListener('keydown', (e) => {
      const key = e.key.toLowerCase();
      if (['arrowleft', 'arrowright', 'arrowup', 'arrowdown', ' '].includes(key)) e.preventDefault();
      keys.add(key);
      if (key === 'escape' || key === 'p' || key === 'з') {
        if (state === 'playing') pauseGame();
        else if (state === 'paused') resumeGame();
      }
    });
    window.addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
    window.addEventListener('blur', () => { keys.clear(); if (state === 'playing') pauseGame(); });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && state === 'playing') pauseGame();
    });

    $('#playBtn').addEventListener('click', () => { audio(); startGame(); });
    $('#againBtn').addEventListener('click', () => startGame());
    $('#resumeBtn').addEventListener('click', resumeGame);
    $('#pauseBtn').addEventListener('click', pauseGame);
    $('#pauseMenuBtn').addEventListener('click', toMenu);
    $('#overMenuBtn').addEventListener('click', toMenu);
    $('#over').addEventListener('click', () => {});
    $('#howBtn').addEventListener('click', () => $('#howto').classList.remove('hidden'));
    $('#topBtn').addEventListener('click', () => { renderTopList($('#topList'), null); $('#top').classList.remove('hidden'); });
    document.querySelectorAll('.close-overlay').forEach((b) => {
      b.addEventListener('click', () => $('#' + b.dataset.close).classList.add('hidden'));
    });
    $('#soundBtn2').addEventListener('click', () => {
      soundOn = !soundOn;
      store.set(SOUND_KEY, soundOn ? '1' : '0');
      refreshMenu();
      if (soundOn) tone(660, 0.1, 'triangle', 0.08);
      updateHud();
    });
    $('#shareBtn').addEventListener('click', share);
    $('#shareBtn2').addEventListener('click', () => {
      const text = 'Играю в «Атака пришельцев: Оборона» — браузерная аркада о защите города от тарелок. Мой рекорд: ' +
        fmt(bestScore()) + ' очков. Попробуй и ты: ' + location.href;
      if (navigator.share) navigator.share({ title: 'Атака пришельцев: Оборона', text, url: location.href }).catch(() => {});
      else if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(() => toast('Ссылка скопирована')).catch(() => {});
      else window.prompt('Скопируйте текст:', text);
    });
    $('#pilotName').addEventListener('input', (e) => {
      const name = e.target.value.replace(/\s+/g, ' ').trim().slice(0, 14);
      store.set(PILOT_KEY, name);
      if (lastEntry) {
        lastEntry.name = name || 'Пилот';
        saveLead();
        renderTopList($('#overTop'), lastEntry);
      }
    });
    window.addEventListener('resize', resize);
    window.addEventListener('orientationchange', () => setTimeout(resize, 150));
  }

  /* ---------------- Старт ---------------- */
  function init() {
    resize();
    bind();
    lastT = performance.now();
    $('#hud').classList.add('hidden');
    $('#menu').classList.remove('hidden');
    refreshMenu();
    rafId = requestAnimationFrame(frame);
  }

  init();
  if (location.search.indexOf('debug') !== -1) {
    window.__game = {
      start: startGame,
      get: () => ({
        state, score, wave, lives: player.lives, enemies: enemies.length, ebullets: ebullets.length,
        pbullets: pbullets.length, powerups: powerups.length, px: player.x, py: player.y,
        boss: enemies.some((e) => e.type === 'boss'), lead: lead.length
      }),
      hurt: hurtPlayer,
      addScore: (n) => { score += n; },
      end: (s, w) => { score = s; wave = w; endGame(); },
      give: (t) => applyPowerup(t),
      skipWave: () => { waveQueue = []; enemies = []; ebullets = []; }
    };
  }
})();
