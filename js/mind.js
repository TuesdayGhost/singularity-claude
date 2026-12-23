/* mind.js: the part that tries to know you.
 *
 * An online Bayesian mixture over small models of a 4-way choice. It starts
 * empty, so the first choice is worth exactly 2 bits, and it only ever learns
 * from the choices made on this page. Nothing is stored or sent.
 *
 *   absolute experts   "after up, left they go ..."        contexts of 0..5 choices
 *   relative experts   "they turn clockwise after ..."     contexts of 0..3 turns
 *   recency experts    "they go where they haven't been"   rank by time since used
 *   dodge experts      "they see my guess and avoid it"    rank in my own forecast
 *
 * The dodge layer sits on top of the others, so it models you modelling it.
 */
'use strict';
const Mind = (() => {
  const SMOOTH = [0.6, 0.03];            // cautious and credulous version of each expert
  const ABS = 6, REL = 4, REC = 3, DODGE = 2;
  const specs = [];                      // {kind, order, offset into counts}
  let size = 0;
  const add = (kind, order) => { specs.push({ kind, order, off: size }); size += 4 ** (order + 1); };
  for (let k = 0; k < ABS; k++) add(0, k);
  for (let k = 0; k < REL; k++) add(1, k);
  for (let k = 0; k < REC; k++) add(2, k);
  const BASE = specs.length;
  for (let k = 0; k < DODGE; k++) add(3, k);
  const NT = specs.length, NB = BASE * 2, ND = DODGE * 2;

  class State {                          // everything a context can depend on
    constructor() { this.h = 0; this.r = 0; this.c = 0; this.g = 0; this.last = 0; this.age = [0, 1, 2, 3]; this.n = 0; }
    copy() { const s = new State(); s.h = this.h; s.r = this.r; s.c = this.c; s.g = this.g; s.last = this.last; s.age = this.age.slice(); s.n = this.n; return s; }
  }

  class M {
    constructor() {
      this.counts = new Float64Array(size);
      this.wb = new Float64Array(NB).fill(1 / NB);
      this.wd = new Float64Array(1 + ND).fill(1 / (1 + ND));   // [plain forecast, dodgers...]
      this.s = new State();
      this.t = 1;
      this.pe = new Float64Array(NB * 4);   // each base expert's forecast
      this.pd = new Float64Array(ND * 4);
      this.p0 = new Float64Array(4);
      this.p = new Float64Array(4);
      this.rank = new Int32Array(4);        // rank of each direction in p0
    }
    snapshot() { return { counts: this.counts.slice(), wb: this.wb.slice(), wd: this.wd.slice(), s: this.s.copy(), t: this.t }; }
    restore(o) { this.counts.set(o.counts); this.wb.set(o.wb); this.wd.set(o.wd); this.s = o.s.copy(); this.t = o.t; }

    /* forecast for a state; the result stays in this.p */
    predict(s = this.s) {
      const { counts, pe, pd, wb, wd, p0, p, rank } = this;
      p0[0] = p0[1] = p0[2] = p0[3] = 0;
      for (let e = 0; e < BASE; e++) {
        const sp = specs[e], mask = 4 ** sp.order - 1;
        const ctx = (sp.kind === 0 ? s.h : sp.kind === 1 ? s.r : s.c) & mask;
        const o = sp.off + ctx * 4;
        const n = counts[o] + counts[o + 1] + counts[o + 2] + counts[o + 3];
        for (let a = 0; a < 2; a++) {
          const al = SMOOTH[a], i = e * 2 + a, inv = 1 / (n + 4 * al), w = wb[i];
          for (let d = 0; d < 4; d++) {
            const y = sp.kind === 0 ? d : sp.kind === 1 ? (d - s.last) & 3 : s.age[d];
            const q = (counts[o + y] + al) * inv;
            pe[i * 4 + d] = q; p0[d] += w * q;
          }
        }
      }
      for (let d = 0; d < 4; d++) {
        let r = 0;
        for (let j = 0; j < 4; j++) if (p0[j] > p0[d] + 1e-12 || (Math.abs(p0[j] - p0[d]) <= 1e-12 && j < d)) r++;
        rank[d] = r; p[d] = wd[0] * p0[d];
      }
      for (let e = 0; e < DODGE; e++) {
        const sp = specs[BASE + e], o = sp.off + (s.g & (4 ** sp.order - 1)) * 4;
        const n = counts[o] + counts[o + 1] + counts[o + 2] + counts[o + 3];
        for (let a = 0; a < 2; a++) {
          const al = SMOOTH[a], i = e * 2 + a, inv = 1 / (n + 4 * al);
          for (let d = 0; d < 4; d++) { const q = (counts[o + rank[d]] + al) * inv; pd[i * 4 + d] = q; p[d] += wd[1 + i] * q; }
        }
      }
      return p;
    }

    /* move a state forward by choice x; rank must be current for that state */
    step(s, x) {
      s.r = ((s.r << 2) | ((x - s.last) & 3)) & 0xffff;
      s.c = ((s.c << 2) | s.age[x]) & 0xffff;
      s.g = ((s.g << 2) | this.rank[x]) & 0xffff;
      s.h = ((s.h << 2) | x) & 0xffff;
      const was = s.age[x];
      for (let d = 0; d < 4; d++) if (s.age[d] < was) s.age[d]++;
      s.age[x] = 0; s.last = x; s.n++;
    }

    /* learn that x happened; returns the surprise in bits */
    learn(x) {
      this.predict();
      const { s, counts, pe, pd, wb, wd, p0 } = this;
      const bits = -Math.log2(this.p[x]);
      const share = 0.35 / (this.t + 6);      // weight that leaks back to losing experts
      let z = 0;
      const px0 = p0[x];
      for (let i = 0; i < NB; i++) z += (wb[i] *= pe[i * 4 + x]);
      for (let i = 0; i < NB; i++) wb[i] = wb[i] / z * (1 - share) + share / NB;
      z = (wd[0] *= px0);
      for (let i = 0; i < ND; i++) z += (wd[1 + i] *= pd[i * 4 + x]);
      for (let i = 0; i <= ND; i++) wd[i] = wd[i] / z * (1 - share) + share / (1 + ND);
      for (let e = 0; e < NT; e++) {
        const sp = specs[e], mask = 4 ** sp.order - 1, k = sp.kind;
        const ctx = (k === 0 ? s.h : k === 1 ? s.r : k === 2 ? s.c : s.g) & mask;
        const y = k === 0 ? x : k === 1 ? (x - s.last) & 3 : k === 2 ? s.age[x] : this.rank[x];
        counts[sp.off + ctx * 4 + y]++;
      }
      this.step(s, x); this.t++;
      return bits;
    }

    best() { const p = this.predict(); let b = 0; for (let d = 1; d < 4; d++) if (p[d] > p[b] + 1e-12) b = d; return b; }
  }
  return { create: () => new M(), State };
})();
if (typeof module !== 'undefined') module.exports = Mind;
