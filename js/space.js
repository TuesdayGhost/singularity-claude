/* space.js: hyperbolic geometry and the renderer.
 *
 * A tree with four futures at every node needs exponentially more room each
 * step out. Flat space doesn't have it; hyperbolic space does. So every node is
 * a 4x4 Lorentz matrix on the hyperboloid x²+y²+z²-w² = -1, each branch is a
 * square beam around a true geodesic, and the picture is the Poincaré ball. You are
 * always at its centre, and its edge is always equally far away.
 *
 * Turning the edge length L toward 0 flattens the space continuously.
 */
'use strict';
const Space = (() => {
  /* ---- Lorentz matrices, column-major, coordinates (x, y, z, w) ---- */
  const mul = (a, b, o = new Float64Array(16)) => {
    for (let c = 0; c < 16; c += 4) {
      const x = b[c], y = b[c + 1], z = b[c + 2], w = b[c + 3];
      o[c] = a[0] * x + a[4] * y + a[8] * z + a[12] * w;
      o[c + 1] = a[1] * x + a[5] * y + a[9] * z + a[13] * w;
      o[c + 2] = a[2] * x + a[6] * y + a[10] * z + a[14] * w;
      o[c + 3] = a[3] * x + a[7] * y + a[11] * z + a[15] * w;
    }
    return o;
  };
  const eye = () => Float64Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1);
  const boost = l => { const c = Math.cosh(l), s = Math.sinh(l); return Float64Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, c, s, 0, 0, s, c); };
  const twist = t => { const c = Math.cos(t), s = Math.sin(t); return Float64Array.of(c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1); };
  /* tilt +z toward screen direction d: 0 up, 1 right, 2 down, 3 left */
  const tilt = (d, a) => {
    const c = Math.cos(a), s = Math.sin(a) * (d === 0 || d === 1 ? 1 : -1);
    return d & 1 ? Float64Array.of(c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1)
                 : Float64Array.of(1, 0, 0, 0, 0, c, -s, 0, 0, s, c, 0, 0, 0, 0, 1);
  };
  const inv = m => Float64Array.of(m[0], m[4], m[8], -m[12], m[1], m[5], m[9], -m[13], m[2], m[6], m[10], -m[14], -m[3], -m[7], -m[11], m[15]);

  /* ---- shaders ---- */
  const VS = `#version 300 es
  precision highp float;
  layout(location=0) in vec4 a;            // t along, overrun at the ends, ring radius, angle
  layout(location=1) in mat4 M;            // edge frame
  layout(location=5) in vec4 R;            // half-width, L, -, -
  layout(location=6) in vec4 C0;           // pigment at the start, amount
  layout(location=7) in vec4 C1;           // pigment at the end, amount
  uniform mat4 VP; uniform vec4 fit;       // centre, scale
  out vec3 vP; out vec4 vC; out float vH;
  void main(){
    float s=a.x*R.y + a.y*R.x, r=a.z*R.x;  // overrun by one half-width, so joints close flush
    float sr=sinh(r), cr=cosh(r);
    vec4 h=M*vec4(sr*cos(a.w), sr*sin(a.w), cr*sinh(s), cr*cosh(s));
    vH=h.w;
    vP=(h.xyz/(1.+h.w)-fit.xyz)*fit.w;
    vC=mix(C0,C1,smoothstep(.0,.12,a.x));
    gl_Position=VP*vec4(vP,1.);
  }`;
  const FS = `#version 300 es
  precision highp float;
  in vec3 vP; in vec4 vC; in float vH;
  uniform vec3 eye, paper; uniform vec2 haze;   // white-out, flatness
  out vec4 o;
  void main(){
    vec3 n=normalize(cross(dFdx(vP),dFdy(vP))), v=normalize(eye-vP);
    if(dot(n,v)<0.) n=-n;
    vec3 l=normalize(vec3(-.45,.85,.5));
    float k=dot(n,l)*.5+.5, sky=n.y*.5+.5;
    vec3 clay=vec3(.955,.95,.94);
    vec3 col=mix(clay,vC.rgb,clamp(vC.a,0.,1.));
    float amt=clamp(vC.a,0.,1.);
    vec3 shade=mix(vec3(.60,.59,.64),vec3(1.06),smoothstep(.12,.92,k));
    shade*=mix(vec3(.90,.89,.93),vec3(1.02),sky);
    vec3 c=col*shade;
    c+=col*amt*.10*pow(1.-max(dot(n,v),0.),2.);          // pigment glows a little at grazing angles
    float far=1.-exp(-max(log(vH+1e-4)-2.0,0.)*.30);     // hyperbolic distance from you
    float w=clamp(far*(1.-haze.y)+haze.x*(1.-.75*amt),0.,1.);
    o=vec4(mix(c,paper,w),1.-w);
  }`;
  const QV = `#version 300 es
  out vec2 uv; void main(){ uv=vec2((gl_VertexID<<1)&2,gl_VertexID&2); gl_Position=vec4(uv*2.-1.,0.,1.); }`;
  const AO = `#version 300 es
  precision highp float; in vec2 uv; out vec4 o;
  uniform sampler2D D; uniform vec2 px, nf; uniform float focal, reach;
  float z(vec2 u){ float d=texture(D,u).r*2.-1.; return 2.*nf.x*nf.y/(nf.y+nf.x-d*(nf.y-nf.x)); }
  void main(){
    float d0=texture(D,uv).r;
    if(d0>=1.){o=vec4(1.);return;}
    float c=z(uv), occ=0.;
    float dzx=min(abs(z(uv+vec2(px.x,0.))-c),abs(z(uv-vec2(px.x,0.))-c));
    float dzy=min(abs(z(uv+vec2(0.,px.y))-c),abs(z(uv-vec2(0.,px.y))-c));
    float bias=.004+1.5*(dzx+dzy);
    float rot=6.2831*fract(52.9829189*fract(dot(floor(gl_FragCoord.xy),vec2(.06711056,.00583715))));
    float R=reach*focal/c;
    for(int i=0;i<14;i++){
      float f=(float(i)+.5)/14., th=rot+float(i)*2.39996;
      vec2 off=vec2(cos(th),sin(th))*sqrt(f)*R*vec2(px.x/px.y,1.);
      float dz=c-z(uv+off);
      occ+=smoothstep(bias,bias+reach*.35,dz)*(1.-smoothstep(reach*1.2,reach*3.,dz));
    }
    o=vec4(vec3(1.-occ/14.),1.);
  }`;
  const FIN = `#version 300 es
  precision highp float; in vec2 uv; out vec4 o;
  uniform sampler2D T, A; uniform vec2 apx; uniform vec3 paper;
  void main(){
    vec4 t=texture(T,uv); float a=0.;
    for(int y=-2;y<2;y++)for(int x=-2;x<2;x++) a+=texture(A,uv+(vec2(x,y)+.5)*apx).r;
    a=pow(a/16.,1.5); a=mix(1.,a,t.a);
    vec3 c=t.rgb*mix(vec3(.36,.32,.42)+.35*t.rgb,vec3(1.),a);
    o=vec4(c,1.);
  }`;

  const persp = (f, asp, n, r) => [f / asp, 0, 0, 0, 0, f, 0, 0, 0, 0, (r + n) / (n - r), -1, 0, 0, 2 * r * n / (n - r), 0];
  const look = (e, t) => {
    const N = v => { const l = Math.hypot(...v); return v.map(x => x / l); };
    const X = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const D = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const z = N(e.map((x, i) => x - t[i])), x = N(X([0, 1, 0], z)), y = X(z, x);
    return [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -D(x, e), -D(y, e), -D(z, e), 1];
  };

  const STRIDE = 28, MAX = 9000;

  class Renderer {
    constructor(canvas) {
      const gl = this.gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance' });
      if (!gl) throw new Error('no webgl2');
      this.canvas = canvas;
      const prog = (v, f) => {
        const p = gl.createProgram();
        for (const [t, s] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]]) {
          const h = gl.createShader(t); gl.shaderSource(h, s); gl.compileShader(h);
          if (!gl.getShaderParameter(h, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(h));
          gl.attachShader(p, h);
        }
        gl.linkProgram(p);
        const u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) || 0;
        for (let i = 0; i < n; i++) { const nm = gl.getActiveUniform(p, i).name; u[nm] = gl.getUniformLocation(p, nm); }
        return { p, u };
      };
      this.main = prog(VS, FS); this.ao = prog(QV, AO); this.fin = prog(QV, FIN);
      this.near = this.beam([0, .12, .25, .375, .5, .625, .75, .875, 1]);
      this.far = this.beam([0, .5, 1]);
      this.empty = gl.createVertexArray();
      this.paper = [.965, .965, .96];
    }
    beam(ts) {                                // one square beam with flat ends, instanced
      const gl = this.gl, sides = 4, Q = Math.SQRT2, rings = [[0, -1, 1e-3], [0, -1, Q], ...ts.map(t => [t, 0, Q]), [1, 1, Q], [1, 1, 1e-3]];
      const v = [], ix = [];
      rings.forEach((r, j) => { for (let i = 0; i < sides; i++) {
        v.push(...r, (i + .5) / sides * Math.PI * 2);
        if (j) { const a = (j - 1) * sides + i, b = (j - 1) * sides + (i + 1) % sides; ix.push(a, b, a + sides, b, b + sides, a + sides); }
      } });
      const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(ix), gl.STATIC_DRAW);
      const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, MAX * STRIDE * 4, gl.DYNAMIC_DRAW);
      for (let i = 0; i < 7; i++) { gl.enableVertexAttribArray(1 + i); gl.vertexAttribPointer(1 + i, 4, gl.FLOAT, false, STRIDE * 4, i * 16); gl.vertexAttribDivisor(1 + i, 1); }
      gl.bindVertexArray(null);
      return { vao, buf, n: ix.length, data: new Float32Array(MAX * STRIDE), count: 0 };
    }
    begin() { this.near.count = this.far.count = 0; }
    edge(M, r, L, a, b) {
      const w = M[15], t = w < 14 && r > .012 * L || w < 5 ? this.near : this.far;
      if (t.count >= MAX) return;
      const o = t.count++ * STRIDE, d = t.data;
      for (let i = 0; i < 16; i++) d[o + i] = M[i];
      d[o + 16] = r; d[o + 17] = L; d[o + 18] = d[o + 19] = 0;
      for (let i = 0; i < 4; i++) { d[o + 20 + i] = a[i]; d[o + 24 + i] = b[i]; }
    }
    size(w, h) {
      if (w === this.w && h === this.h) return;
      const gl = this.gl; this.w = this.canvas.width = w; this.h = this.canvas.height = h;
      for (const k of ['rc', 'rd']) this[k] && gl.deleteRenderbuffer(this[k]);
      for (const k of ['tc', 'td', 'ta']) this[k] && gl.deleteTexture(this[k]);
      for (const k of ['fm', 'ft', 'fa']) this[k] && gl.deleteFramebuffer(this[k]);
      const S = Math.min(4, gl.getParameter(gl.MAX_SAMPLES));
      const rb = f => { const r = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, r); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, S, f, w, h); return r; };
      const tx = (i, f, t, W, H, flt) => {
        const r = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, r); gl.texImage2D(gl.TEXTURE_2D, 0, i, W, H, 0, f, t, null);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, flt); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, flt);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); return r;
      };
      const fb = fn => { const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f); fn(); return f; };
      this.rc = rb(gl.RGBA8); this.rd = rb(gl.DEPTH_COMPONENT24);
      this.fm = fb(() => { gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, this.rc); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, this.rd); });
      this.tc = tx(gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, w, h, gl.LINEAR);
      this.td = tx(gl.DEPTH_COMPONENT24, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, w, h, gl.NEAREST);
      this.ft = fb(() => { gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.tc, 0); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.td, 0); });
      this.aw = Math.max(1, w >> 1); this.ah = Math.max(1, h >> 1);
      this.ta = tx(gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, this.aw, this.ah, gl.LINEAR);
      this.fa = fb(() => gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.ta, 0));
    }
    /* cam: {eye, shift:[x,y] in clip units, focal, fit:[cx,cy,cz,scale], haze, flat} */
    camera(cam) {
      const P = persp(cam.focal, this.w / this.h, .05, 30), V = look(cam.eye, [0, 0, 0]);
      P[8] = -cam.shift[0]; P[9] = -cam.shift[1];
      return this.VP = mul(P, V, new Float32Array(16));
    }
    draw(cam) {
      const gl = this.gl, { w, h, paper } = this;
      const VP = this.camera(cam);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fm); gl.viewport(0, 0, w, h);
      gl.enable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); gl.disable(gl.BLEND);
      gl.clearColor(...paper, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      const { p, u } = this.main; gl.useProgram(p);
      gl.uniformMatrix4fv(u.VP, false, VP); gl.uniform4fv(u.fit, cam.fit); gl.uniform3fv(u.eye, cam.eye); gl.uniform3fv(u.paper, paper); gl.uniform2f(u.haze, cam.haze, cam.flat);
      for (const t of [this.near, this.far]) if (t.count) {
        gl.bindVertexArray(t.vao); gl.bindBuffer(gl.ARRAY_BUFFER, t.buf);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, t.data, 0, t.count * STRIDE);
        gl.drawElementsInstanced(gl.TRIANGLES, t.n, gl.UNSIGNED_SHORT, 0, t.count);
      }
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.fm); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.ft);
      gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT, gl.NEAREST);
      gl.bindVertexArray(this.empty); gl.disable(gl.DEPTH_TEST);
      const tex = (i, t) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t); };
      gl.useProgram(this.ao.p); gl.bindFramebuffer(gl.FRAMEBUFFER, this.fa); gl.viewport(0, 0, this.aw, this.ah);
      tex(0, this.td); gl.uniform1i(this.ao.u.D, 0); gl.uniform2f(this.ao.u.px, 1 / w, 1 / h); gl.uniform2f(this.ao.u.nf, .05, 30);
      gl.uniform1f(this.ao.u.focal, cam.focal * .5); gl.uniform1f(this.ao.u.reach, .13);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.useProgram(this.fin.p); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, w, h);
      tex(0, this.tc); tex(1, this.ta); gl.uniform1i(this.fin.u.T, 0); gl.uniform1i(this.fin.u.A, 1);
      gl.uniform2f(this.fin.u.apx, 1 / this.aw, 1 / this.ah);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
  }
  return { mul, eye, boost, twist, tilt, inv, Renderer };
})();
if (typeof module !== 'undefined') module.exports = Space;
