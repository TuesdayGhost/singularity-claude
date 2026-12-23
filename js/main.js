/* main.js: the piece itself. */
'use strict';
{
  const $ = id => document.getElementById(id);
  const { mul, boost, twist, tilt, inv } = Space;
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), mix = (a, b, t) => a + (b - a) * t;

  const LEARN = 36;                    // choices before it goes on without you
  const THETA = 1.5, TURN = .11, LEN = 1.34, FLAT = .07;
  const DEPTH = 5, RMAX = .225, HAIR = .015;
  const HUES = [[.95, .27, .12], [.13, .22, .86], [.98, .72, .02], [.86, .16, .50]];   // up, right, down, left
  const KEYS = { ArrowUp: 0, ArrowRight: 1, ArrowDown: 2, ArrowLeft: 3, w: 0, d: 1, s: 2, a: 3 };
  const NAMES = ['up', 'right', 'down', 'left'];

  let R;
  try { R = new Space.Renderer($('view')); }
  catch (e) { $('say').innerHTML = 'This piece needs WebGL 2.<small>Your browser or device has it switched off, so there is nothing to draw with.</small>'; throw e; }

  /* ---------- the tree ---------- */
  const node = (up, dir) => ({ up, dir, ch: null, m: 0, mt: 0, g: 0, col: up ? up.col.slice() : [1, 1, 1, 0], ct: [1, 1, 1, 0], lag: 0, k: 1, trunk: false });
  const fork = n => n.ch || (n.ch = [0, 1, 2, 3].map(d => node(n, d)));
  let mind, cur, anim, trace, phase, solo, flush, seq, saved, heard, flat = 0, haze = 0, gone, soloed;

  /* write the forecast into the tree: a branch's mass is the chance of that whole future */
  function foresee(pig, amount, blend = .16) {
    const walk = (n, st, mass, depth, col) => {
      const p = Float64Array.from(mind.predict(st)), rank = mind.rank.slice();
      fork(n);
      for (let d = 0; d < 4; d++) {
        const c = n.ch[d], h = HUES[d], tc = [mix(col[0], h[0], blend), mix(col[1], h[1], blend), mix(col[2], h[2], blend)];
        c.mt = mass * p[d]; c.lag = depth;
        c.ct = [...tc, amount * .86 ** depth];
        if (depth + 1 < DEPTH) { mind.rank.set(rank); const s = st.copy(); mind.step(s, d); walk(c, s, c.mt, depth + 1, tc); }
        else c.ch = null;
      }
    };
    walk(cur, mind.s, 1, 0, pig);
  }

  /* take a branch */
  function take(d, dur, own) {
    const bits = mind.learn(d), c = fork(cur)[d];
    const q = own ? clamp((bits - .35) / 2.1) : clamp((bits - .6) / 3) * .6;
    if (!own) for (const s of cur.ch) s.k = Math.max(.012, .93 ** solo.steps);   // drawn as long as it lasted
    c.trunk = true; c.mt = 1; c.own = own; c.bits = bits;
    c.ct = [...HUES[d], q]; c.lag = 0;
    cur = c;
    let far = c; for (let i = 0; i < 6 && far; i++) far = far.up;       // forget the detail of distant unlived futures
    if (far && far.ch) for (const s of far.ch) if (!s.trunk) s.ch = null;
    flush = own ? q : flush * .8;
    foresee(HUES[d], own ? (bits > 6 ? 1.25 : q * .92) : flush * .5);
    anim = { d, t: 0, dur };
    trace.push({ bits, d, own });
    return bits;
  }

  /* ---------- words ---------- */
  let sayT = 0;
  function say(a, b = '') {
    const el = $('say'); clearTimeout(sayT); el.classList.add('off');
    sayT = setTimeout(() => { el.textContent = a; if (b) { const s = document.createElement('small'); s.textContent = b; el.append(s); } el.classList.remove('off'); }, calm ? 0 : 320);
  }
  const num = n => Math.round(n).toLocaleString('en');
  const bitsOf = x => x >= 10 ? x.toFixed(1) : x.toFixed(2);

  /* the clearest true thing I can say about you, or that there isn't one */
  function notice(skip) {
    const n = seq.length, c = [];
    const test = (key, hits, of, p, text) => { const z = (hits - of * p) / Math.sqrt(of * p * (1 - p)); if (key !== skip) c.push({ key, z, text: text(hits, of) }); };
    const turn = k => seq.slice(1).filter((x, i) => ((x.d - seq[i].d) & 3) === k).length;
    test('dodge', seq.filter(x => x.rank === 3).length, n, .25, (h, o) => ['You’re avoiding my guesses.', `${h} of your ${o} choices were the branch I thought least likely. That is a habit too, so I’m learning it.`]);
    test('obey', seq.filter(x => x.rank === 0).length, n, .25, (h, o) => ['You keep going where I expect.', `${h} of ${o} times you took the thickest branch.`]);
    test('same', turn(0), n - 1, .25, (h, o) => ['You like to repeat yourself.', `${h} of ${o} times you went the same way twice running. Chance would be ${Math.round(o / 4)}.`]);
    test('flip', turn(2), n - 1, .25, (h, o) => ['You double back.', `${h} of ${o} times you went the opposite way to the move before. Chance would be ${Math.round(o / 4)}.`]);
    test('cw', turn(1), n - 1, .25, (h, o) => ['You turn clockwise.', `${h} of ${o} moves were one quarter-turn on from the last. Chance would be ${Math.round(o / 4)}.`]);
    test('ccw', turn(3), n - 1, .25, (h, o) => ['You turn anticlockwise.', `${h} of ${o} moves were one quarter-turn back from the last. Chance would be ${Math.round(o / 4)}.`]);
    test('norep', n - 1 - turn(0), n - 1, .75, (h, o) => ['You avoid repeating yourself.', `Only ${o - h} of ${o} moves matched the one before. Real randomness repeats more, about ${Math.round(o / 4)} times.`]);
    for (let d = 0; d < 4; d++) test('dir' + d, seq.filter(x => x.d === d).length, n, .25, (h, o) => [`You favour ${NAMES[d]}.`, `${h} of ${o} choices so far.`]);
    c.sort((a, b) => b.z - a.z);
    return c[0].z > 1.45 ? c[0] : { key: 'none', text: ['I can’t find your pattern.', 'I’ve looked at repeats, turns, favourites and whether you’re dodging me. Nothing holds yet.'] };
  }

  function afterYours(bits, rank) {
    const n = seq.length;
    if (phase === 'free') {
      if (n % 12 === 0) { const o = notice(heard); heard = o.key; say(...o.text); }
      return;
    }
    if (n === 1) say('That told me 2 bits.', 'I knew nothing about you, so all four branches were equally likely. That’s the most a fair choice between four can say.');
    if (n === 5) say('What I expect stays white.', 'A branch is as thick as I think it is likely. When I’m wrong, it takes colour.');
    if (n === 13) { const o = notice(); heard = o.key; say(...o.text); }
    if (n === 22) { const o = notice(heard === 'none' ? null : heard); heard = o.key; say(...o.text); }
    if (n === 30) { const h = seq.filter(x => x.rank === 0).length; say(`I’ve called ${h} of your 30.`, `Guessing blind would get about 7 or 8. ${h > 10 ? 'You are getting easier to see.' : 'You are still mostly out of sight.'}`); }
    if (n === LEARN) goAlone();
  }

  /* ---------- without you ---------- */
  function goAlone() {
    saved = mind.snapshot(); soloed = true;
    phase = 'alone';
    solo = { k: 0, wait: 2600, dt: 640, steps: 0, bits: 0, still: 0, win: [], shown: 0 };
    say('Now I’ll go on without you.', 'I’ll always take the branch I’m surest of.');
    if (calm) solo.dt = 0;
  }
  function runAlone(ms) {
    const s = solo;
    if ((s.wait -= ms) > 0) return;
    let budget = -s.wait; s.wait = 0;
    if (s.dt > 9) {                                  // each step takes 93% as long as the last
      s.left = (s.left || 0) + budget;
      while (s.left >= 0 && s.dt > 9) {
        s.bits += take(mind.best(), s.dt, false); s.steps++; s.left -= s.dt; s.dt *= .93;
        if (s.steps === 9) say('Each step is quicker than the last.', 'This is the part people call the explosion.');
        tick(s.dt);
      }
      return;
    }
    if (calm && s.steps < 60) { while (s.steps < 60) { s.bits += take(mind.best(), 1, false); s.steps++; } }
    /* past the frame rate: keep counting for real. 5040 divides evenly by every
       loop length up to 10, so a looping future is seen at the same phase and holds still */
    const t0 = performance.now(); let b = 0, n = 0;
    do { for (let i = 0; i < 5040; i++) b += mind.learn(mind.best()); n += 5040; } while (performance.now() - t0 < 7);
    s.steps += n; s.bits += b; s.win.push([n, b]);
    let W = s.win.reduce((a, x) => a + x[0], 0); while (W - s.win[0][0] >= 1e5) W -= s.win.shift()[0];
    s.still += ms; trace.alone = s.steps;
    if (s.still - s.shown > 200 || !s.shown) { s.shown = s.still; foresee([1, 1, 1], 0); }
    if (s.still > 2400 && !s.told && W >= 1e5) {
      s.told = true; const last = s.win.reduce((a, x) => a + x[1], 0);
      phase = 'still';
      say('It looks like stillness.', `${num(s.steps)} steps, and still going. The last hundred thousand told me ${last < .01 ? 'less than 0.01' : last.toFixed(2)} bits. I can go on like this forever. Only you can stop it: choose.`);
    }
  }

  function interrupt(d) {
    const p = mind.predict(), bits = -Math.log2(p[d]), n = solo.steps;
    if (d === mind.best()) { say('That’s where I was already going.', `${bits < .01 ? 'Less than 0.01' : bits.toFixed(2)} bits. Choose something else.`); return; }
    const guess = mind.best(), pg = p[guess];
    phase = 'broken'; gone = { steps: n, bits };
    /* score the choice against everything it had convinced itself of, then let that go */
    take(d, calm ? 1 : 900, true);
    mind.restore(saved); mind.learn(d); foresee(HUES[d], 1.25, .8);
    seq.push({ d, bits, rank: 3 }); bell(d); tick(0);
    $('yours').setAttribute('stroke', css(HUES[d]));
    say(`${bits.toFixed(1)} bits.`, `I was ${pg > .9999 ? 'more than 99.99' : (pg * 100).toFixed(2)}% sure you’d go ${NAMES[guess]}. In ${num(n)} steps alone, nothing surprised me like that.`);
    if (trace.slice(0, -1).some(x => x.bits > bits)) say(`${bits.toFixed(1)} bits.`, `I was sure you’d go ${NAMES[guess]}.`);
    const lines = [
      () => say('There it is.', 'You call it the singularity: the point past which nothing can be predicted. You look for it in the future, and in machines.'),
      () => say('Mine is closer.', 'It’s the moment before you choose. I can compute everything up to that edge, and nothing past it.'),
      unfold];
    const mine = gone; let timer, since;
    const queueNext = ms => { since = performance.now(); timer = setTimeout(gone.next, ms); };
    gone.next = quick => {                      // plays by itself; a key or tap moves it along
      if (gone !== mine || !lines.length || quick === true && performance.now() - since < 900) return;
      clearTimeout(timer); lines.shift()(); if (lines.length) queueNext(8000);
    };
    queueNext(6500);
  }
  function unfold() {
    phase = 'whole';
    const you = seq.reduce((a, x) => a + x.bits, 0);
    say('Colour is what I couldn’t have known.', `Your ${seq.length} choices told me ${bitsOf(you)} bits. The white stretch is me without you, each step drawn as long as it took: endless steps, running down to a point.`);
    $('acts').hidden = false;
  }

  /* ---------- input ---------- */
  const queue = [];
  function press(d) {
    wake();
    if (phase === 'alone') return;
    if (phase === 'still') return interrupt(d);
    if (phase === 'broken') return gone.next(true);
    if (phase === 'whole') resume();
    if (queue.length < 3) queue.push(d);
  }
  function resume() { phase = 'free'; $('acts').hidden = true; heard = null; say('I’m still guessing.', 'Thickness is what I expect. Colour is where I’m wrong.'); }
  function yours(d) {
    mind.predict(); const rank = mind.rank.slice(), p = [...mind.p];
    const place = p.filter((x, j) => x > p[d] + 1e-9 || (Math.abs(x - p[d]) <= 1e-9 && rank[j] < rank[d])).length;
    const bits = take(d, calm ? 1 : 420, true);
    seq.push({ d, bits, rank: place });
    note(d, bits); afterYours(bits, place);
  }
  function reset() {
    mind = Mind.create(); cur = node(null, 0); cur.m = cur.mt = cur.g = 1; cur.trunk = true;
    anim = null; trace = []; trace.alone = 0; seq = []; phase = 'learn'; solo = null; flush = 0; gone = null; soloed = false; heard = null; queue.length = 0;
    $('acts').hidden = true; $('yours').setAttribute('stroke', 'none');
    foresee([1, 1, 1], 0);
  }
  addEventListener('keydown', e => {
    if ($('about').open || e.metaKey || e.ctrlKey || e.altKey) return;
    const d = KEYS[e.key.length === 1 ? e.key.toLowerCase() : e.key];
    if (d === undefined) return;
    e.preventDefault(); if (!e.repeat) press(d);
  });
  const go = [0, 1, 2, 3].map(d => { const b = document.createElement('button'), s = document.createElement('span'); b.id = 'go' + d; b.append(s); b.onclick = () => press(d); $('go').append(b); return b; });
  let yaw = 0, pitch = 0, drag = null, near = -1;
  const pick = e => { let b = -1, m = 1e9; tips.forEach((t, d) => { const q = Math.hypot(t[0] - e.clientX, t[1] - e.clientY); if (q < m) { m = q; b = d; } }); return b; };
  const V = $('view');
  V.onpointerdown = e => { drag = { x: e.clientX, y: e.clientY, yaw, pitch, far: 0 }; try { V.setPointerCapture(e.pointerId); } catch (_) { } };
  V.onpointermove = e => {
    if (!drag) { near = e.pointerType === 'mouse' ? pick(e) : -1; return; }
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.far = Math.max(drag.far, Math.hypot(dx, dy));
    if (drag.far > 7) { yaw = drag.yaw - dx * .006; pitch = clamp(drag.pitch + dy * .006, -1.3, 1.1); }
  };
  V.onpointerup = e => { if (drag && drag.far <= 7 && phase !== 'whole') press(pick(e)); drag = null; };
  V.onpointercancel = () => { drag = null; };
  V.onpointerleave = () => { near = -1; };
  $('more').onclick = resume;
  $('again').onclick = () => { reset(); say('A blank page again.', 'I’ve forgotten you. Pick a branch.'); };
  $('abt').onclick = () => $('about').showModal(); $('shut').onclick = () => $('about').close();

  /* ---------- sound: loudness is surprise ---------- */
  let ac, out, pulse, sound = true;
  function wake() {
    if (ac) { if (ac.state === 'suspended') ac.resume(); return; }
    try {
      ac = new AudioContext(); out = ac.createGain(); out.gain.value = sound ? .8 : 0;
      const c = ac.createDynamicsCompressor(); out.connect(c).connect(ac.destination);
    } catch (_) { ac = null; }
  }
  $('snd').onclick = () => { sound = !sound; $('snd').textContent = sound ? 'Sound on' : 'Sound off'; $('snd').setAttribute('aria-pressed', sound); if (out) out.gain.setTargetAtTime(sound ? .8 : 0, ac.currentTime, .05); };
  const PITCH = [330, 293.33, 220, 247.5];
  function tone(f, g, len, type = 'sine', when = 0) {
    if (!ac) return; const t = ac.currentTime + when, o = ac.createOscillator(), a = ac.createGain();
    o.type = type; o.frequency.value = f; a.gain.setValueAtTime(0, t); a.gain.linearRampToValueAtTime(g, t + .008); a.gain.exponentialRampToValueAtTime(1e-4, t + len);
    o.connect(a).connect(out); o.start(t); o.stop(t + len + .05);
  }
  function note(d, bits) { const q = clamp(bits / 3.5); tone(PITCH[d], .05 + .13 * q, .5 + 1.2 * q); if (q > .3) { tone(PITCH[d] * 2.01, .05 * q, .9, 'triangle'); tone(PITCH[d] * 1.5, .06 * q, 1.4); } }
  function bell(d) { [.5, 1, 1.5, 2, 2.76, 4.07].forEach((k, i) => tone(PITCH[d] * k, .2 / (1 + i * .55), 7 - i * .8, 'sine', i * .035)); }
  /* the sound of my steps: clicks that crowd together until they are a pitch, then rise out of hearing */
  function tick(dt) {
    if (!ac) return; const t = ac.currentTime;
    if (!dt) { if (pulse) { pulse.g.gain.setTargetAtTime(0, t, .02); pulse.o.stop(t + .3); pulse = null; } return; }
    if (!pulse) {
      const n = 48, re = new Float32Array(n), im = new Float32Array(n); for (let i = 1; i < n; i++) re[i] = 1 / n;
      const o = ac.createOscillator(), g = ac.createGain(); o.setPeriodicWave(ac.createPeriodicWave(re, im, { disableNormalization: true }));
      o.connect(g).connect(out); g.gain.value = .3; o.frequency.value = 1000 / dt; o.start(); pulse = { o, g };
    }
    if (dt > 9) pulse.o.frequency.setTargetAtTime(1000 / dt, t, .03);
    else { pulse.o.frequency.cancelScheduledValues(t); pulse.o.frequency.setValueAtTime(110, t); pulse.o.frequency.exponentialRampToValueAtTime(19000, t + 3.2); pulse.g.gain.setValueAtTime(.3, t); pulse.g.gain.linearRampToValueAtTime(.02, t + 2.4); pulse.g.gain.linearRampToValueAtTime(0, t + 3.2); }
  }

  /* ---------- picture ---------- */
  const css = c => `rgb(${c.slice(0, 3).map(x => Math.round(x * 255)).join()})`;
  const tips = [[0, 0], [0, 0], [0, 0], [0, 0]];
  const near0 = [], cam = { eye: [0, 0, 5], shift: [0, 0], focal: 2.6, fit: [0, 0, 0, 1], haze: 0, flat: 0 };
  let fitR = 1, fitC = [0, 0, 0], spin = 0, scale = 1, slow = 0;

  function ease(n, dt) {                                 // mass flows, pigment soaks outward
    const k = 1 - Math.exp(-dt * 9), kc = 1 - Math.exp(-dt * 7 / (1 + n.lag * .9));
    n.m += (n.mt - n.m) * k; n.g += (1 - n.g) * (1 - Math.exp(-dt * 6));
    for (let i = 0; i < 4; i++) n.col[i] += (n.ct[i] - n.col[i]) * kc;
    if (n.col[3] < .02) for (let i = 0; i < 3; i++) n.col[i] = n.ct[i];
  }

  function build(L, dt) {
    R.begin();
    const thick = L / LEN * mix(1, 1.1, flat);
    const Rd = [0, 1, 2, 3].map(d => tilt(d, THETA)), W = twist(TURN), B1 = mul(boost(L), W);
    const T = Rd.map(r => mul(r, B1)), Ti = T.map(inv);
    /* in the flattened view each solo step is as long as the time it took */
    const size = n => mix(1, n.k, flat), hop1 = z => z === 1 ? B1 : mul(boost(L * z), W);
    const rad = n => n.g * (HAIR + RMAX * Math.sqrt(n.m)) * thick * size(n);
    let view = Space.eye();
    if (anim) {
      anim.t += dt * 1000 / anim.dur;
      if (anim.t >= 1) anim = null;
      else {
        const u = anim.t, s = anim.dur > 300 ? u * u * (3 - 2 * u) : mix(u, u * u * (3 - 2 * u), clamp(anim.dur / 300));
        const part = mul(mul(mul(Rd[anim.d], boost(s * L)), tilt(anim.d, -(1 - s) * THETA)), twist(s * TURN));
        view = mul(inv(part), T[anim.d]);
      }
    }
    const grow = (n, F, depth) => {                   // everything downstream of n
      if (!n.ch || depth <= 0) return;
      for (let d = 0; d < 4; d++) {
        const c = n.ch[d]; ease(c, dt);
        const E = mul(F, Rd[d]), r = rad(c);
        R.edge(E, r, L * size(c), c.col, c.col);
        if (depth > 1 && c.ch) grow(c, mul(E, hop1(size(c))), depth - 1);
      }
    };
    grow(cur, view, flat > .5 ? 2 : DEPTH);
    for (let d = 0; d < 4; d++) near0[d] = mul(view, T[d]);
    let n = cur, F = view, hop = 0; const pts = [[F[12] / (1 + F[15]), F[13] / (1 + F[15]), F[14] / (1 + F[15])]];
    while (n.up && L * hop < 13 && hop < 400) {
      const A = n.up; ease(n, dt);
      const z = size(n); F = mul(F, z === 1 ? Ti[n.dir] : inv(mul(Rd[n.dir], hop1(z)))); hop++;
      pts.push([F[12] / (1 + F[15]), F[13] / (1 + F[15]), F[14] / (1 + F[15])]);
      R.edge(mul(F, Rd[n.dir]), rad(n), L * z, n.col, n.col);
      if (A.ch) for (let d = 0; d < 4; d++) if (d !== n.dir) {
        const c = A.ch[d]; ease(c, dt);
        const E = mul(F, Rd[d]), r = rad(c);
        R.edge(E, r, L * size(c), c.col, c.col);
        const deep = flat > .3 ? (hop < 3 ? 1 : 0) : hop < 2 ? 3 : hop < 5 ? 2 : hop < 7 ? 1 : 0;
        if (deep) grow(c, mul(E, hop1(size(c))), deep);
      }
      n = A;
    }
    if (flat > .001) {
      const lo = [9, 9, 9], hi = [-9, -9, -9]; for (const p of pts) for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], p[i]); hi[i] = Math.max(hi[i], p[i]); }
      fitC = lo.map((x, i) => (x + hi[i]) / 2); fitR = Math.max(L * .8, ...pts.map(p => Math.hypot(p[0] - fitC[0], p[1] - fitC[1], p[2] - fitC[2])));
    }
  }

  function project(F) {
    const q = 1 + F[15], f = cam.fit, x = (F[12] / q - f[0]) * f[3], y = (F[13] / q - f[1]) * f[3], z = (F[14] / q - f[2]) * f[3], P = R.VP;
    const w = P[3] * x + P[7] * y + P[11] * z + P[15];
    return [((P[0] * x + P[4] * y + P[8] * z + P[12]) / w * .5 + .5) * innerWidth, (.5 - (P[1] * x + P[5] * y + P[9] * z + P[13]) / w * .5) * innerHeight];
  }

  const tx = $('trace').getContext('2d');
  function drawTrace() {
    const c = $('trace'), W = c.clientWidth, H = c.clientHeight, r = Math.min(2, devicePixelRatio || 1);
    if (c.width !== Math.round(W * r)) { c.width = Math.round(W * r); c.height = Math.round(H * r); }
    tx.setTransform(r, 0, 0, r, 0, 0); tx.clearRect(0, 0, W, H);
    const slot = clamp(W / Math.max(110, trace.length + 2), 2.2, 9), list = trace.slice(-Math.floor(W / slot)), y = b => Math.min(H - 2, b * (H - 4) / 22 + (b > .02 ? 1.5 : 0));
    tx.fillStyle = '#c9c7cc'; tx.fillRect(0, H - 1, W, 1);
    list.forEach((t, i) => { tx.fillStyle = t.own ? css(HUES[t.d]) : '#8d8a93'; const h = y(t.bits); tx.fillRect(i * slot, H - 1 - h, slot * .72, h); });
  }
  function tally() {
    const b = seq.reduce((a, x) => a + x.bits, 0);
    if (phase === 'alone' || phase === 'still') return solo.steps ? `${num(solo.steps)} steps without you, ${bitsOf(solo.bits)} bits` : `You: ${seq.length} choices, ${bitsOf(b)} bits`;
    return seq.length ? `${num(seq.length)} choice${seq.length > 1 ? 's' : ''}, ${bitsOf(b)} bits of surprise` : '';
  }

  let last = performance.now();
  function frame(now) {
    const ms = Math.min(60, now - last), dt = ms / 1000; last = now;
    if (!anim && queue.length && (phase === 'learn' || phase === 'free')) yours(queue.shift());
    if (phase === 'alone' || phase === 'still') runAlone(ms);

    /* drop resolution before dropping frames */
    slow = mix(slow, ms, .04); if (slow > 27 && scale > .55) { scale -= .15; slow = 16; }
    const dpr = Math.min(2, devicePixelRatio || 1) * scale;
    R.size(Math.max(2, Math.round(innerWidth * dpr)), Math.max(2, Math.round(innerHeight * dpr)));

    const toFlat = phase === 'whole' ? 1 : 0;
    flat = calm ? toFlat : clamp(flat + (toFlat ? dt / 4.5 : -dt / 1.6));
    const f = flat * flat * (3 - 2 * flat);
    const rush = phase === 'alone' && solo.steps ? clamp((420 - solo.dt) / 400) * (solo.still ? .9 : .78) : phase === 'still' ? .22 : 0;
    haze += (rush - haze) * (1 - Math.exp(-dt * (phase === 'broken' ? 12 : 2.2)));

    build(LEN * (FLAT / LEN) ** f, dt);
    spin = phase === 'whole' ? spin + (calm || drag ? 0 : dt * .16) : spin * Math.exp(-dt * 3);
    if (!drag && phase !== 'whole') { yaw *= Math.exp(-dt * 1.6); pitch *= Math.exp(-dt * 1.6); }
    const wide = innerWidth / innerHeight, sway = calm ? 0 : Math.sin(now / 5200) * .06;
    const a = .42 + yaw + spin + sway, b = clamp(.3 + pitch, -1.35, 1.35), D = 5;
    cam.eye = [Math.sin(a) * Math.cos(b) * D, Math.sin(b) * D, Math.cos(a) * Math.cos(b) * D];
    cam.focal = 4.3 * Math.min(1, wide * 1.13) * mix(1, .93, f);
    cam.shift = wide > 1.05 ? [clamp((wide - 1) * .34, 0, .27), .1] : [0, -.03];
    const S = mix(1, .86 / fitR, f);
    cam.fit = [fitC[0] * f, fitC[1] * f, fitC[2] * f, S]; cam.haze = haze; cam.flat = f;
    R.draw(cam);

    const pr = mind.predict(), show = (phase === 'learn' || phase === 'free' || phase === 'still') && flat < .05;
    $('go').classList.toggle('off', !show);
    for (let d = 0; d < 4; d++) {
      const t = project(near0[d]), g = go[d]; tips[d] = t;
      g.style.transform = `translate(${t[0].toFixed(1)}px,${t[1].toFixed(1)}px)`;
      const pc = pr[d] * 100, s = pc > 99.9 && pc < 100 ? '>99.9%' : pc < 1 ? '<1%' : Math.round(pc) + '%';
      if (g.firstChild.textContent !== s) { g.firstChild.textContent = s; g.setAttribute('aria-label', `${NAMES[d]}, expected ${s}`); }
      g.classList.toggle('near', near === d && show); g.tabIndex = show ? 0 : -1;
    }
    const t = tally(); if ($('tally').textContent !== t) $('tally').textContent = t;
    drawTrace();
    requestAnimationFrame(frame);
  }

  /* signature: a loop with one side missing */
  $('open').setAttribute('d', 'M-18-21.5V18H18V-21.5'); $('yours').setAttribute('d', 'M-14.6-18H14.6');

  V.addEventListener('webglcontextlost', e => { e.preventDefault(); location.reload(); });
  document.addEventListener('visibilitychange', () => { last = performance.now(); if (ac) document.hidden ? ac.suspend() : ac.resume(); });
  reset();
  requestAnimationFrame(frame);
  self.__piece = { press, get phase() { return phase; }, get solo() { return solo; }, get mind() { return mind; }, get ready() { return !anim && !queue.length; } };
}
