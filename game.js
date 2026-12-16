/* Shooting Ball — PewPlay original. Defend the core in the centre:
   aim with the pointer, hold to shoot the shapes rushing in.
   Zero-bar shell in the game's own colours (midnight indigo arena,
   coral, teal, gold, cream panels): mode panel top-left, big score
   top-centre, red fullscreen + pause/sound top-right. The arena fills
   the whole screen; enemy speed scales with the smaller side so the
   time-to-core stays fair on a phone. Direct touch aim-and-hold, no
   extra buttons; desktop mouse aims, hold fires. */
(function () {
  'use strict';
  var W = 960, H = 600, CX = W / 2, CY = H / 2, CORE_R = 26;
  function arenaScale() { return Math.max(0.6, Math.min(1, Math.min(W, H) / 600)); }
  var STARS = [];
  for (var si = 0; si < 110; si++) STARS.push({ x: Math.random(), y: Math.random(), r: 0.8 + Math.random() * 1.7, ph: Math.random() * 6.28 });
  var canvas = document.getElementById('game');
  var ctx = canvas.getContext('2d');
  var $ = function (id) { return document.getElementById(id); };
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  var MODES = {
    gentle:    { label: 'Gentle',    hearts: 3, spawn: 1.25, spawnMin: 0.55, speed: 0.82, mult: 1 },
    classic:   { label: 'Classic',   hearts: 2, spawn: 0.95, spawnMin: 0.40, speed: 1.05, mult: 1 },
    overdrive: { label: 'Overdrive', hearts: 1, spawn: 0.92, spawnMin: 0.38, speed: 1.22, mult: 1.5 }
  };
  var TYPES = {
    orb:      { r: 16, hp: 1, speed: [54, 76],  score: 25,  color: '#ff6b5e', dark: '#c73e33' },
    shard:    { r: 15, hp: 1, speed: [96, 122], score: 40,  color: '#ffb454', dark: '#c47a1e' },
    brute:    { r: 31, hp: 4, speed: [33, 44],  score: 100, color: '#9b6bff', dark: '#6a3fd4' },
    splitter: { r: 20, hp: 2, speed: [48, 62],  score: 60,  color: '#2ee6c8', dark: '#12967f' },
    nova:     { r: 17, hp: 1, speed: [38, 46],  score: 150, color: '#ffe45e', dark: '#c9a227' }
  };

  function lsGet(k, d) { try { var v = localStorage.getItem('shooting-ball:' + k); return v === null ? d : v; } catch (e) { return d; } }
  function lsSet(k, v) { try { localStorage.setItem('shooting-ball:' + k, v); } catch (e) {} }

  var mode = lsGet('mode', 'classic');
  if (!MODES[mode]) mode = 'classic';
  var muted = lsGet('muted', '0') === '1';
  var best = {};
  Object.keys(MODES).forEach(function (m) { best[m] = parseInt(lsGet('best:' + m, '0'), 10) || 0; });

  var state = 'start'; // start | play | pause | over
  var score, hearts, streak, bestStreak, kills, shots, hits, time, spawnT, novaT, aim, firing, fireT;
  var enemies, bullets, parts, floaters, telegraphs, shake, invuln, milestone, keys;
  var lastTs = 0, acc = 0;

  /* ---------- sound (WebAudio, from code) ---------- */
  var AC = null;
  function beep(freq, dur, type, vol, slide) {
    if (muted) return;
    try {
      if (!AC) AC = new (window.AudioContext || window.webkitAudioContext)();
      if (AC.state === 'suspended') AC.resume();
      var o = AC.createOscillator(), g = AC.createGain(), t = AC.currentTime;
      o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t);
      if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, slide), t + dur);
      g.gain.setValueAtTime(vol || 0.08, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(AC.destination); o.start(t); o.stop(t + dur + 0.02);
    } catch (e) {}
  }
  var sShoot = function () { beep(880, 0.07, 'square', 0.025, 420); };
  var sPop = function () { beep(520, 0.12, 'triangle', 0.09, 140); };
  var sHit = function () { beep(300, 0.06, 'triangle', 0.05, 200); };
  var sHurt = function () { beep(160, 0.35, 'sawtooth', 0.11, 55); };
  var sNova = function () { beep(660, 0.4, 'sine', 0.1, 1320); setTimeout(function () { beep(990, 0.35, 'sine', 0.08, 1760); }, 90); };
  var sBonus = function () { beep(1046, 0.14, 'sine', 0.07); setTimeout(function () { beep(1568, 0.16, 'sine', 0.07); }, 80); };

  /* ---------- helpers ---------- */
  function rand(a, b) { return a + Math.random() * (b - a); }
  function log(msg) { $('log').textContent = msg; }
  function banner(msg) {
    var b = $('banner'); b.textContent = msg; b.classList.remove('hidden');
    clearTimeout(banner._t); banner._t = setTimeout(function () { b.classList.add('hidden'); }, 1600);
  }
  function addScore(n, x, y, label) {
    var v = Math.round(n * MODES[mode].mult);
    score += v;
    if (x !== undefined) floaters.push({ x: x, y: y, vy: -46, t: 0, text: (label || ('+' + v)) });
    return v;
  }
  function burst(x, y, color, n, spd) {
    if (reduced) n = Math.min(n, 4);
    for (var i = 0; i < n; i++) {
      var a = Math.random() * Math.PI * 2, s = rand(spd * 0.3, spd);
      parts.push({ x: x, y: y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, t: 0, life: rand(0.3, 0.65), color: color, r: rand(2, 4.5) });
    }
  }

  /* ---------- spawning ---------- */
  function edgePoint(angle) {
    var dx = Math.cos(angle), dy = Math.sin(angle);
    var t = Math.min(Math.abs((W / 2 + 40) / (dx || 1e-6)), Math.abs((H / 2 + 40) / (dy || 1e-6)));
    return { x: CX + dx * t, y: CY + dy * t };
  }
  function pickType() {
    var pool = [['orb', 10]];
    if (time > 18) pool.push(['shard', 3 + Math.min(4, time / 30)]);
    if (time > 30) pool.push(['brute', 2.2]);
    if (time > 48) pool.push(['splitter', 2]);
    var tot = 0, i;
    for (i = 0; i < pool.length; i++) tot += pool[i][1];
    var r = Math.random() * tot;
    for (i = 0; i < pool.length; i++) { r -= pool[i][1]; if (r <= 0) return pool[i][0]; }
    return 'orb';
  }
  function spawnEnemy(type, angle, dist) {
    var T = TYPES[type];
    var p = edgePoint(angle);
    var d = Math.hypot(p.x - CX, p.y - CY);
    if (dist !== undefined) { p = { x: CX + Math.cos(angle) * dist, y: CY + Math.sin(angle) * dist }; d = dist; }
    var speedScale = MODES[mode].speed * (1 + Math.min(0.7, time / 180));
    enemies.push({
      type: type, x: p.x, y: p.y, angle: angle, dist: d,
      r: T.r, hp: T.hp, maxHp: T.hp,
      speed: rand(T.speed[0], T.speed[1]) * speedScale * arenaScale(),
      wob: Math.random() * Math.PI * 2, rot: Math.random() * Math.PI * 2, flash: 0
    });
  }
  function queueSpawn(type) {
    var angle = Math.random() * Math.PI * 2;
    telegraphs.push({ type: type || pickType(), angle: angle, t: 0.55 });
  }

  /* ---------- game flow ---------- */
  function reset() {
    var M = MODES[mode];
    score = 0; hearts = M.hearts; streak = 0; bestStreak = 0; kills = 0;
    shots = 0; hits = 0; time = 0; spawnT = 0.7; novaT = 24;
    aim = -Math.PI / 2; firing = false; fireT = 0;
    enemies = []; bullets = []; parts = []; floaters = []; telegraphs = [];
    shake = 0; invuln = 0; milestone = 30; keys = {};
    queueSpawn('orb'); queueSpawn('orb');
  }
  function syncChrome() {
    var inGame = state !== 'start';
    $('hud-mode').classList.toggle('hidden', !inGame);
    $('scoreboard').classList.toggle('hidden', !inGame);
    $('log').classList.toggle('hidden', !inGame);
    $('btn-pause').classList.toggle('hidden', !(state === 'play' || state === 'pause'));
    if (!inGame) $('banner').classList.add('hidden');
  }
  function start() {
    reset();
    state = 'play';
    $('start').classList.add('hidden');
    $('overlay').classList.add('hidden');
    $('pause-overlay').classList.add('hidden');
    log('Aim with the pointer, hold to shoot. Do not let anything touch the core!');
    syncHud(); syncChrome(); resize();
  }
  function openMenu() {
    state = 'start'; firing = false;
    $('overlay').classList.add('hidden');
    $('pause-overlay').classList.add('hidden');
    $('start').classList.remove('hidden');
    syncRecord(); syncChrome();
  }
  function gameOver() {
    state = 'over'; firing = false;
    burst(CX, CY, '#f4f7ff', 42, 260); burst(CX, CY, '#ff6b5e', 26, 190);
    shake = reduced ? 0 : 14;
    var isBest = score > best[mode];
    if (isBest) { best[mode] = score; lsSet('best:' + mode, String(score)); }
    $('ov-title').textContent = MODES[mode].label + ' · ' + time.toFixed(1) + 's';
    $('ov-name').textContent = isBest ? 'New best defence!' : 'The core has fallen';
    $('ov-text').textContent = isBest
      ? 'The shapes got through in the end, but nobody has held the centre longer. The arena salutes you.'
      : 'A shape slipped past your fire and cracked the core. Shake it off — the next wave is already forming.';
    $('ov-stats').innerHTML =
      '<dt>Score</dt><dd>' + score + '</dd>' +
      '<dt>Best (' + MODES[mode].label + ')</dt><dd>' + best[mode] + '</dd>' +
      '<dt>Survived</dt><dd>' + time.toFixed(1) + 's</dd>' +
      '<dt>Popped</dt><dd>' + kills + '</dd>' +
      '<dt>Best streak</dt><dd>' + bestStreak + '</dd>' +
      '<dt>Accuracy</dt><dd>' + (shots ? Math.round(100 * hits / shots) : 0) + '%</dd>';
    $('overlay').classList.remove('hidden');
    log('Game over. Score ' + score + '.');
    syncRecord(); syncChrome();
  }
  function pause(on) {
    if (on && state === 'play') {
      state = 'pause'; firing = false;
      $('pause-text').textContent = 'Score ' + score + ' · ' + hearts + (hearts === 1 ? ' heart' : ' hearts') +
        ' · ' + time.toFixed(1) + 's held. The shapes are frozen mid-rush; Esc or P resumes too.';
      $('pause-overlay').classList.remove('hidden');
      log('Paused. Esc or P to resume.');
    } else if (!on && state === 'pause') {
      state = 'play';
      $('pause-overlay').classList.add('hidden');
      log('Back to the defence!');
    }
    syncChrome();
  }

  /* ---------- combat ---------- */
  function fire() {
    shots++;
    bullets.push({
      x: CX + Math.cos(aim) * (CORE_R + 8), y: CY + Math.sin(aim) * (CORE_R + 8),
      vx: Math.cos(aim) * 640, vy: Math.sin(aim) * 640, t: 0
    });
    sShoot();
  }
  function killEnemy(e, byNova) {
    kills++;
    burst(e.x, e.y, TYPES[e.type].color, e.type === 'brute' ? 26 : 14, 170);
    if (byNova) { addScore(10, e.x, e.y); return; }
    streak++; bestStreak = Math.max(bestStreak, streak);
    addScore(TYPES[e.type].score, e.x, e.y - e.r - 6);
    if (streak > 0 && streak % 10 === 0) {
      addScore(50, CX, CY - 64, 'Streak ' + streak + ' +' + Math.round(50 * MODES[mode].mult));
      banner('Streak ' + streak + '!');
      sBonus();
    }
    if (e.type === 'splitter') {
      [-0.55, 0.55].forEach(function (off) {
        var a = e.angle + off;
        var d = Math.max(120, e.dist - 6);
        enemies.push({
          type: 'orb', x: CX + Math.cos(a) * d, y: CY + Math.sin(a) * d, angle: a, dist: d,
          r: 12, hp: 1, maxHp: 1, speed: rand(66, 84) * MODES[mode].speed * arenaScale(),
          wob: Math.random() * 6.28, rot: 0, flash: 0
        });
      });
      log('The splitter burst into two orbs!');
    }
    sPop();
  }
  function novaBlast() {
    sNova();
    banner('★ Nova blast!');
    log('The nova touched the core and blasted every shape on screen!');
    burst(CX, CY, '#ffe45e', 46, 340);
    shake = reduced ? 0 : 10;
    var victims = enemies.slice();
    enemies = [];
    victims.forEach(function (e) { killEnemy(e, true); });
    telegraphs = [];
  }
  function hurt(e) {
    if (invuln > 0) return;
    hearts--; streak = 0; invuln = 1.6; shake = reduced ? 0 : 12;
    burst(CX, CY, '#ff6b5e', 30, 230);
    sHurt(); syncHud();
    if (hearts <= 0) { gameOver(); return; }
    // shockwave clears the neighbourhood so one slip is not a pile-up
    enemies = enemies.filter(function (o) {
      if (o.dist < 200) { burst(o.x, o.y, TYPES[o.type].color, 10, 140); return false; }
      return true;
    });
    banner('Core hit! ' + hearts + (hearts === 1 ? ' heart' : ' hearts') + ' left');
    log('A shape hit the core! ' + hearts + ' heart' + (hearts === 1 ? '' : 's') + ' left.');
  }

  /* ---------- update (fixed step 120/s) ---------- */
  function step(dt) {
    time += dt;
    if (invuln > 0) invuln -= dt;
    if (shake > 0) shake = Math.max(0, shake - dt * 42);
    if (time >= milestone) { banner(milestone + ' seconds held!'); log('You have held the centre for ' + milestone + ' seconds.'); milestone += 30; sBonus(); }

    // keyboard aim
    if (keys.ArrowLeft || keys.KeyA) aim -= 2.9 * dt;
    if (keys.ArrowRight || keys.KeyD) aim += 2.9 * dt;
    if (keys.ArrowUp || keys.KeyW) aim = -Math.PI / 2;
    if (keys.ArrowDown || keys.KeyS) aim = Math.PI / 2;
    if (keys.Space) firing = true; else if (keys._spaceUp) { firing = false; keys._spaceUp = false; }

    fireT -= dt;
    if (firing && fireT <= 0) { fire(); fireT = 0.16; }

    // spawning
    spawnT -= dt;
    if (spawnT <= 0) {
      queueSpawn();
      var M = MODES[mode];
      spawnT = Math.max(M.spawnMin, M.spawn - time * 0.0055) * rand(0.82, 1.18);
    }
    novaT -= dt;
    if (novaT <= 0) { queueSpawn('nova'); novaT = rand(22, 30); log('A gold nova is drifting in — shoot it, or let it touch you!'); }
    for (var i = telegraphs.length - 1; i >= 0; i--) {
      telegraphs[i].t -= dt;
      if (telegraphs[i].t <= 0) { spawnEnemy(telegraphs[i].type, telegraphs[i].angle); telegraphs.splice(i, 1); }
    }

    // bullets
    for (i = bullets.length - 1; i >= 0; i--) {
      var b = bullets[i];
      b.t += dt; b.x += b.vx * dt; b.y += b.vy * dt;
      if (b.x < -30 || b.x > W + 30 || b.y < -30 || b.y > H + 30) {
        bullets.splice(i, 1);
        if (streak >= 5) log('A miss breaks your streak of ' + streak + '.');
        streak = 0;
        continue;
      }
      for (var j = enemies.length - 1; j >= 0; j--) {
        var e = enemies[j];
        var rr = e.r + 5;
        if ((b.x - e.x) * (b.x - e.x) + (b.y - e.y) * (b.y - e.y) <= rr * rr) {
          bullets.splice(i, 1); hits++;
          e.hp--; e.flash = 0.12;
          if (e.type === 'brute') e.r = 16 + 15 * (e.hp / e.maxHp);
          if (e.hp <= 0) { enemies.splice(j, 1); killEnemy(e, false); }
          else { addScore(10, e.x, e.y - e.r - 6); sHit(); burst(b.x, b.y, TYPES[e.type].color, 5, 110); }
          break;
        }
      }
    }

    // enemies
    for (i = enemies.length - 1; i >= 0; i--) {
      e = enemies[i];
      if (!e) continue; // blast/hurt may have replaced the array mid-loop
      e.dist -= e.speed * dt;
      e.rot += dt * (e.type === 'shard' ? 3.2 : 1.1);
      if (e.flash > 0) e.flash -= dt;
      var wob = e.type === 'shard' ? Math.sin(time * 5 + e.wob) * 14 : 0;
      e.x = CX + Math.cos(e.angle) * e.dist - Math.sin(e.angle) * wob;
      e.y = CY + Math.sin(e.angle) * e.dist + Math.cos(e.angle) * wob;
      if (e.dist <= CORE_R + e.r * 0.72) {
        enemies.splice(i, 1);
        if (e.type === 'nova') novaBlast();
        else hurt(e);
        if (state !== 'play') return;
      }
    }

    // fx
    for (i = parts.length - 1; i >= 0; i--) {
      var p = parts[i]; p.t += dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 0.92; p.vy *= 0.92;
      if (p.t > p.life) parts.splice(i, 1);
    }
    for (i = floaters.length - 1; i >= 0; i--) {
      var f = floaters[i]; f.t += dt; f.y += f.vy * dt;
      if (f.t > 0.9) floaters.splice(i, 1);
    }
    syncHud();
  }

  /* ---------- drawing ---------- */
  function shapePath(type, r) {
    ctx.beginPath();
    if (type === 'orb') { ctx.arc(0, 0, r, 0, Math.PI * 2); return; }
    var sides = type === 'shard' ? 3 : type === 'splitter' ? 4 : type === 'brute' ? 6 : 5;
    for (var i = 0; i < sides; i++) {
      var a = -Math.PI / 2 + i * Math.PI * 2 / sides;
      var rad = type === 'nova' && i % 2 ? r * 0.55 : r;
      if (type === 'nova') { // 10-point star
        for (var k = 0; k < 10; k++) {
          var aa = -Math.PI / 2 + k * Math.PI / 5, rr = k % 2 ? r * 0.55 : r;
          if (k === 0) ctx.moveTo(Math.cos(aa) * rr, Math.sin(aa) * rr);
          else ctx.lineTo(Math.cos(aa) * rr, Math.sin(aa) * rr);
        }
        ctx.closePath(); return;
      }
      if (i === 0) ctx.moveTo(Math.cos(a) * rad, Math.sin(a) * rad);
      else ctx.lineTo(Math.cos(a) * rad, Math.sin(a) * rad);
    }
    ctx.closePath();
  }
  function drawEnemy(e) {
    var T = TYPES[e.type];
    ctx.save(); ctx.translate(e.x, e.y);
    if (e.type === 'shard' || e.type === 'splitter') ctx.rotate(e.rot);
    if (e.type === 'nova') ctx.rotate(reduced ? 0 : time * 1.6);
    ctx.shadowColor = T.color; ctx.shadowBlur = 14;
    shapePath(e.type, e.r);
    ctx.fillStyle = e.flash > 0 ? '#ffffff' : T.color; ctx.fill();
    ctx.shadowBlur = 0;
    ctx.lineWidth = 3; ctx.strokeStyle = T.dark; ctx.stroke();
    // pattern so shapes read without colour: dots / stripe / ring / cross
    ctx.fillStyle = 'rgba(16,20,46,.55)';
    if (e.type === 'orb') { ctx.beginPath(); ctx.arc(-e.r * 0.32, -e.r * 0.3, e.r * 0.18, 0, 7); ctx.arc(e.r * 0.3, e.r * 0.28, e.r * 0.14, 0, 7); ctx.fill(); }
    if (e.type === 'brute') { ctx.beginPath(); ctx.arc(0, 0, e.r * 0.42, 0, 7); ctx.lineWidth = 3.5; ctx.strokeStyle = 'rgba(16,20,46,.55)'; ctx.stroke(); }
    if (e.type === 'splitter') { ctx.fillRect(-2, -e.r * 0.62, 4, e.r * 1.24); ctx.fillRect(-e.r * 0.62, -2, e.r * 1.24, 4); }
    ctx.restore();
    if (e.maxHp > 1) { // hp pips
      for (var i = 0; i < e.maxHp; i++) {
        ctx.beginPath();
        ctx.arc(e.x + (i - (e.maxHp - 1) / 2) * 11, e.y - e.r - 11, 3.4, 0, 7);
        ctx.fillStyle = i < e.hp ? '#ffffff' : 'rgba(255,255,255,.25)';
        ctx.fill();
      }
    }
  }
  function draw() {
    var light = document.documentElement.getAttribute('data-theme') === 'light';
    ctx.clearRect(0, 0, W, H);
    var g = ctx.createRadialGradient(CX, CY, 40, CX, CY, Math.max(W, H) * 0.72);
    if (light) { g.addColorStop(0, '#2a3270'); g.addColorStop(1, '#171d4a'); }
    else { g.addColorStop(0, '#1e2456'); g.addColorStop(1, '#0b0f27'); }
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    /* faint coral / teal nebula in opposite corners + starfield */
    [[W * 0.12, H * 0.16, 'rgba(255,107,94,.13)'], [W * 0.88, H * 0.84, 'rgba(46,230,200,.11)']].forEach(function (nb) {
      var ng = ctx.createRadialGradient(nb[0], nb[1], 10, nb[0], nb[1], Math.min(W, H) * 0.55);
      ng.addColorStop(0, nb[2]); ng.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = ng; ctx.fillRect(0, 0, W, H);
    });
    STARS.forEach(function (st) {
      ctx.globalAlpha = reduced ? 0.5 : 0.3 + 0.35 * (0.5 + 0.5 * Math.sin(time * 1.7 + st.ph));
      ctx.fillStyle = '#dfe6ff';
      ctx.beginPath(); ctx.arc(st.x * W, st.y * H, st.r, 0, 7); ctx.fill();
    });
    ctx.globalAlpha = 1;

    ctx.save();
    if (shake > 0) ctx.translate(rand(-shake, shake) * 0.5, rand(-shake, shake) * 0.5);

    // range rings + spokes, scaled to the smaller side of the arena
    var rs = Math.max(0.5, Math.min(1.2, Math.min(W, H) / 600));
    [110, 210, 310].forEach(function (r0, idx) {
      var r = r0 * rs;
      ctx.beginPath(); ctx.arc(CX, CY, r, 0, 7);
      ctx.strokeStyle = idx === 0 && enemies.some(function (e) { return e.dist < 150 * rs + 30; })
        ? 'rgba(255,107,94,.9)' : idx === 0 ? 'rgba(255,107,94,.55)' : 'rgba(126,140,255,.34)';
      ctx.lineWidth = idx === 0 ? 2.4 : 1.6;
      ctx.setLineDash(idx === 0 ? [7, 7] : [3, 9]);
      ctx.stroke(); ctx.setLineDash([]);
    });
    ctx.strokeStyle = 'rgba(126,140,255,.15)'; ctx.lineWidth = 1.4;
    for (var i = 0; i < 12; i++) {
      var a = i * Math.PI / 6 + (reduced ? 0 : time * 0.02);
      ctx.beginPath();
      ctx.moveTo(CX + Math.cos(a) * 44, CY + Math.sin(a) * 44);
      ctx.lineTo(CX + Math.cos(a) * Math.max(W, H) * 0.75, CY + Math.sin(a) * Math.max(W, H) * 0.75);
      ctx.stroke();
    }

    // spawn telegraphs: chevron at the edge pointing in
    telegraphs.forEach(function (t) {
      var p = edgePoint(t.angle);
      var x = Math.max(18, Math.min(W - 18, p.x)), y = Math.max(18, Math.min(H - 18, p.y));
      var pulse = 0.55 + 0.45 * Math.sin(time * 16);
      ctx.save(); ctx.translate(x, y); ctx.rotate(t.angle + Math.PI / 2);
      ctx.globalAlpha = pulse;
      ctx.beginPath(); ctx.moveTo(0, 13); ctx.lineTo(10, -6); ctx.lineTo(-10, -6); ctx.closePath();
      ctx.fillStyle = TYPES[t.type].color; ctx.fill();
      ctx.restore(); ctx.globalAlpha = 1;
    });

    enemies.forEach(drawEnemy);

    // bullets
    bullets.forEach(function (b) {
      ctx.save();
      ctx.shadowColor = '#ffe45e'; ctx.shadowBlur = 10;
      ctx.beginPath(); ctx.arc(b.x, b.y, 4.6, 0, 7);
      ctx.fillStyle = '#ffe45e'; ctx.fill();
      ctx.restore();
    });

    // aim guide
    if (state === 'play') {
      ctx.beginPath();
      ctx.moveTo(CX + Math.cos(aim) * (CORE_R + 14), CY + Math.sin(aim) * (CORE_R + 14));
      ctx.lineTo(CX + Math.cos(aim) * (CORE_R + 58), CY + Math.sin(aim) * (CORE_R + 58));
      ctx.strokeStyle = 'rgba(255,228,94,.65)'; ctx.lineWidth = 2.4;
      ctx.setLineDash([5, 6]); ctx.stroke(); ctx.setLineDash([]);
    }

    // core ball + barrel + scarf
    ctx.save(); ctx.translate(CX, CY);
    if (invuln > 0 && Math.floor(time * 10) % 2 === 0) ctx.globalAlpha = 0.45;
    ctx.save(); ctx.rotate(aim);
    ctx.fillStyle = '#ff6b5e';
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(8, -6, 30, 12, 6); else ctx.rect(8, -6, 30, 12);
    ctx.fill();
    ctx.restore();
    ctx.shadowColor = '#2ee6c8'; ctx.shadowBlur = 22;
    ctx.beginPath(); ctx.arc(0, 0, CORE_R, 0, 7);
    ctx.fillStyle = '#f4f7ff'; ctx.fill();
    ctx.shadowBlur = 0;
    ctx.lineWidth = 4; ctx.strokeStyle = '#2ee6c8'; ctx.stroke();
    // scarf + eyes look along the aim
    ctx.beginPath(); ctx.arc(0, 0, CORE_R - 3, Math.PI * 0.55, Math.PI * 1.05);
    ctx.lineWidth = 8; ctx.strokeStyle = '#ff6b5e'; ctx.stroke();
    var ex = Math.cos(aim) * 7, ey = Math.sin(aim) * 7;
    ctx.fillStyle = '#10142e';
    ctx.beginPath();
    ctx.arc(ex - Math.sin(aim) * 7, ey + Math.cos(aim) * 7 - 2, 3.2, 0, 7);
    ctx.arc(ex + Math.sin(aim) * 7, ey - Math.cos(aim) * 7 - 2, 3.2, 0, 7);
    ctx.fill();
    ctx.restore();

    parts.forEach(function (p) {
      ctx.globalAlpha = 1 - p.t / p.life;
      ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 7);
      ctx.fillStyle = p.color; ctx.fill();
    });
    ctx.globalAlpha = 1;
    ctx.font = '800 17px system-ui, sans-serif'; ctx.textAlign = 'center';
    floaters.forEach(function (f) {
      ctx.globalAlpha = 1 - f.t / 0.9;
      ctx.fillStyle = '#ffe45e';
      ctx.fillText(f.text, f.x, f.y);
    });
    ctx.globalAlpha = 1;
    ctx.restore();

  }

  function syncHud() {
    $('stat-score').textContent = score;
    var maxH = MODES[mode].hearts;
    $('stat-hearts').textContent = hearts > 0
      ? new Array(hearts + 1).join('♥') + new Array(maxH - hearts + 1).join('♡') : '—';
    $('stat-streak').textContent = streak;
    $('stat-time').textContent = time.toFixed(1) + 's';
    $('hud-mode-name').textContent = MODES[mode].label + ' defence';
    $('hud-mode-sub').textContent = 'Hold the centre' +
      (best[mode] > 0 ? ' · best ' + best[mode] : '') +
      (MODES[mode].mult > 1 ? ' · score ×' + MODES[mode].mult : '');
  }
  function syncRecord() {
    var parts = Object.keys(MODES).filter(function (m) { return best[m] > 0; })
      .map(function (m) { return MODES[m].label + ' best ' + best[m]; });
    $('record').textContent = parts.length ? 'Best defences: ' + parts.join(' · ') : 'No defence on record yet — be the first legend of the centre.';
  }
  function syncModeButtons() {
    document.querySelectorAll('[data-mode]').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-mode') === mode);
      b.setAttribute('aria-pressed', b.getAttribute('data-mode') === mode ? 'true' : 'false');
    });
  }
  function syncSound() {
    var b = $('btn-sound');
    b.setAttribute('aria-pressed', muted ? 'false' : 'true');
    b.setAttribute('aria-label', muted ? 'Sound off' : 'Sound on');
    b.querySelector('.wave').style.opacity = muted ? '0.25' : '1';
  }

  /* ---------- input ---------- */
  function pointerPos(ev) {
    var r = canvas.getBoundingClientRect();
    return { x: (ev.clientX - r.left) * W / r.width, y: (ev.clientY - r.top) * H / r.height };
  }
  var activePointer = null;
  canvas.addEventListener('pointermove', function (ev) {
    if (activePointer !== null && ev.pointerId !== activePointer) return;
    var p = pointerPos(ev);
    if (Math.hypot(p.x - CX, p.y - CY) > 12) aim = Math.atan2(p.y - CY, p.x - CX);
  });
  canvas.addEventListener('pointerdown', function (ev) {
    if (state !== 'play' || activePointer !== null) return;
    ev.preventDefault();
    activePointer = ev.pointerId;
    try { canvas.setPointerCapture(ev.pointerId); } catch (e) {}
    var p = pointerPos(ev);
    if (Math.hypot(p.x - CX, p.y - CY) > 12) aim = Math.atan2(p.y - CY, p.x - CX);
    firing = true;
    fire(); fireT = 0.16; // a quick tap always shoots
  });
  ['pointerup', 'pointercancel'].forEach(function (t) {
    canvas.addEventListener(t, function (ev) {
      if (ev.pointerId !== activePointer) return;
      activePointer = null;
      if (!keys.Space) firing = false;
    });
  });
  document.addEventListener('keydown', function (ev) {
    if (ev.code === 'Space') { ev.preventDefault(); if (state === 'play') keys.Space = true; }
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].indexOf(ev.code) >= 0) ev.preventDefault();
    keys[ev.code] = true;
    if (ev.code === 'Escape' || ev.code === 'KeyP') {
      if (ev.code === 'Escape' && fsElement()) return;   // Esc leaves fullscreen, no pause
      if (state === 'play') pause(true); else if (state === 'pause') pause(false);
    }
    if (ev.code === 'KeyM') { muted = !muted; lsSet('muted', muted ? '1' : '0'); syncSound(); }
    if (ev.code === 'Enter' && state === 'start') start();
    if (ev.code === 'Enter' && state === 'over') start();
  });
  document.addEventListener('keyup', function (ev) {
    keys[ev.code] = false;
    if (ev.code === 'Space') keys._spaceUp = true;
  });
  document.addEventListener('visibilitychange', function () { if (document.hidden) pause(true); });

  document.querySelectorAll('[data-mode]').forEach(function (b) {
    b.addEventListener('click', function () {
      mode = b.getAttribute('data-mode');
      lsSet('mode', mode); syncModeButtons();
    });
  });
  $('btn-play').addEventListener('click', function (e) { e.currentTarget.blur(); start(); });
  $('ov-main').addEventListener('click', function (e) { e.currentTarget.blur(); start(); });
  $('ov-menu').addEventListener('click', function (e) { e.currentTarget.blur(); openMenu(); });
  $('pause-resume').addEventListener('click', function (e) { e.currentTarget.blur(); pause(false); });
  $('pause-menu').addEventListener('click', function (e) { e.currentTarget.blur(); openMenu(); });
  $('btn-pause').addEventListener('click', function (e) { e.currentTarget.blur(); if (state === 'play') pause(true); else if (state === 'pause') pause(false); });
  $('btn-sound').addEventListener('click', function (e) { e.currentTarget.blur(); muted = !muted; lsSet('muted', muted ? '1' : '0'); syncSound(); });

  /* fullscreen: red button in the game, also in the menu. Safari iPhone
     has no element fullscreen: button hidden. If the request is refused
     (iframe without allowfullscreen) it hides too. */
  var btnFs = $('btn-fullscreen');
  function fsElement() { return document.fullscreenElement || document.webkitFullscreenElement || null; }
  function fsSupported() {
    var el = document.documentElement;
    return !!((document.fullscreenEnabled || document.webkitFullscreenEnabled) &&
              (el.requestFullscreen || el.webkitRequestFullscreen));
  }
  function syncFs() { btnFs.setAttribute('aria-label', fsElement() ? 'Exit fullscreen' : 'Enter fullscreen'); }
  if (!fsSupported()) btnFs.classList.add('hidden');
  document.addEventListener('fullscreenchange', function () { syncFs(); resize(); });
  document.addEventListener('webkitfullscreenchange', function () { syncFs(); resize(); });
  btnFs.addEventListener('click', function (e) {
    e.currentTarget.blur();
    try {
      var pr;
      if (fsElement()) pr = document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen();
      else {
        var el = document.documentElement;
        pr = el.requestFullscreen ? el.requestFullscreen() : el.webkitRequestFullscreen();
      }
      if (pr && pr.catch) pr.catch(function () { btnFs.classList.add('hidden'); });
    } catch (err) { btnFs.classList.add('hidden'); }
  });

  /* the arena is the whole screen */
  function resize() {
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    W = canvas.clientWidth || window.innerWidth;
    H = canvas.clientHeight || window.innerHeight;
    CX = W / 2; CY = H / 2;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (state !== 'start' && enemies) draw();
  }
  window.addEventListener('resize', resize);

  /* ---------- main loop ---------- */
  function frame(ts) {
    requestAnimationFrame(frame);
    if (!lastTs) lastTs = ts;
    var dt = Math.min(0.1, (ts - lastTs) / 1000);
    lastTs = ts;
    if (state === 'play') {
      acc += dt;
      var h = 1 / 120, guard = 0;
      while (acc >= h && guard < 24) { step(h); acc -= h; guard++; if (state !== 'play') break; }
    }
    if (state !== 'start') draw();
  }

  reset();
  syncModeButtons(); syncSound(); syncRecord(); syncHud(); syncChrome(); resize();
  requestAnimationFrame(frame);

  /* hooks for screenshots/tests */
  window.ShootingBall = {
    arrange: function (m) {
      if (m && MODES[m]) { mode = m; syncModeButtons(); }
      start();
      enemies = []; telegraphs = []; bullets = []; parts = []; floaters = [];
      time = 52; milestone = 90; score = 640; streak = 7; kills = 21;
      spawnEnemy('orb', -2.5, 330); spawnEnemy('orb', 0.6, 250);
      spawnEnemy('shard', -0.7, 300); spawnEnemy('brute', 2.6, 360);
      spawnEnemy('splitter', 1.9, 290); spawnEnemy('nova', -2.2, 330);
      spawnEnemy('orb', 3.0, 150);
      aim = -0.7; firing = true;
      for (var i = 0; i < 3; i++) { fire(); bullets[bullets.length - 1].x += Math.cos(aim) * i * 40; bullets[bullets.length - 1].y += Math.sin(aim) * i * 40; }
      firing = false; shots = 40; hits = 31;
      syncHud(); draw();
    },
    state: function () {
      return { state: state, mode: mode, score: score, hearts: hearts, streak: streak,
        kills: kills, shots: shots, hits: hits, time: time,
        enemies: enemies.map(function (e) { return { type: e.type, dist: e.dist, angle: e.angle, hp: e.hp, x: e.x, y: e.y }; }),
        bullets: bullets.length, best: best[mode] };
    },
    spawn: function (type, angle, dist) { spawnEnemy(type, angle, dist); },
    aimAt: function (angle) { aim = angle; },
    setFiring: function (on) { firing = !!on; },
    start: start
  };
})();
