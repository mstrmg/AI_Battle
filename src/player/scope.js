import * as THREE from 'three';

// The rifle scope: a 5-25x first-focal-plane scope with a mil reticle, and an
// elevation turret (0.1 mil clicks, 10 mil per turn). The reticle and the
// turret's engraved scale are drawn on a 2D overlay. Mirage is a screen-space
// shimmer whose drift follows the real crosswind near the target.

export const SCOPE = {
  minMag: 5,
  maxMag: 25,
  // True field of view at 1x expressed as an angle: 4.3 deg at 5x.
  fovAt1x: THREE.MathUtils.degToRad(21.5),
  milPerClick: 0.1,
  maxClicks: 200,
};

export const LRF = { mag: 7, fov: THREE.MathUtils.degToRad(6.5) };

/** Circle radius in CSS px for the eyepiece. */
export function eyeRadius(w, h) {
  return Math.min(w, h) * 0.47;
}

/** Camera vertical FOV (deg) so the eyepiece circle spans the true field. */
export function cameraFovFor(trueFov, w, h) {
  const R = eyeRadius(w, h);
  return THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(trueFov / 2) * (h / (2 * R))));
}

export function scopeTrueFov(mag) {
  return SCOPE.fovAt1x / mag;
}

export class Overlay {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.resize();
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.dpr = dpr;
    this.w = window.innerWidth;
    this.h = window.innerHeight;
    this.canvas.width = Math.round(this.w * dpr);
    this.canvas.height = Math.round(this.h * dpr);
  }

  clear() {
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  fade(a) {
    if (a <= 0) return;
    const x = this.ctx;
    x.setTransform(1, 0, 0, 1, 0, 0);
    x.fillStyle = `rgba(0,0,0,${Math.min(1, a)})`;
    x.fillRect(0, 0, this.canvas.width, this.canvas.height);
  }

  _eyepiece(offX, offY, R, tint = 'rgba(0,0,0,1)') {
    const x = this.ctx;
    const cx = this.w / 2 + offX;
    const cy = this.h / 2 + offY;
    // Black outside the eyepiece with a soft edge (eye box).
    x.save();
    x.fillStyle = tint;
    x.beginPath();
    x.rect(-50, -50, this.w + 100, this.h + 100);
    x.arc(cx, cy, R, 0, Math.PI * 2, true);
    x.fill('evenodd');
    const g = x.createRadialGradient(cx, cy, R * 0.82, cx, cy, R);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(0.75, 'rgba(0,0,0,0.35)');
    g.addColorStop(1, 'rgba(0,0,0,1)');
    x.fillStyle = g;
    x.beginPath();
    x.arc(cx, cy, R + 1, 0, Math.PI * 2);
    x.fill();
    x.restore();
    return { cx, cy };
  }

  /**
   * Scope view. `pxPerMil` is reticle scale at the current magnification (FFP).
   * `shadow` shifts the eye box when the rifle moves (recoil, poor head position).
   */
  drawScope({ pxPerMil, mag, dialClicks, shadowX = 0, shadowY = 0, dark = 0 }) {
    const x = this.ctx;
    x.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const R = eyeRadius(this.w, this.h);
    const cx = this.w / 2;
    const cy = this.h / 2;
    x.save();
    x.beginPath();
    x.arc(cx + shadowX, cy + shadowY, R, 0, Math.PI * 2);
    x.clip();
    this._reticle(cx, cy, pxPerMil, R);
    x.restore();
    this._eyepiece(shadowX, shadowY, R);
    if (dark > 0) {
      x.fillStyle = `rgba(0,0,0,${dark})`;
      x.fillRect(0, 0, this.w, this.h);
    }
    this._turret(dialClicks);
    this._magRing(mag);
  }

  _reticle(cx, cy, k, R) {
    const x = this.ctx;
    const ink = 'rgba(8,8,8,0.95)';
    x.strokeStyle = ink;
    x.fillStyle = ink;
    const thin = Math.max(1, Math.min(1.6, k * 0.03));
    // Heavy posts from 8 mil out.
    const post = Math.max(3, k * 0.22);
    x.fillRect(cx - R, cy - post / 2, R - 8 * k, post);
    x.fillRect(cx + 8 * k, cy - post / 2, R - 8 * k, post);
    x.fillRect(cx - post / 2, cy + 8 * k, post, R - 8 * k);
    x.fillRect(cx - post / 2, cy - R, post, R - 8 * k);
    // Fine crosshair.
    x.lineWidth = thin;
    x.beginPath();
    x.moveTo(cx - 8 * k, cy);
    x.lineTo(cx + 8 * k, cy);
    x.moveTo(cx, cy - 8 * k);
    x.lineTo(cx, cy + 8 * k);
    x.stroke();
    // Hash marks every 1 mil, half marks between; numbers every 2.
    x.font = `${Math.max(9, Math.min(14, k * 0.28))}px sans-serif`;
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    for (let i = -8; i <= 8; i += 0.5) {
      if (i === 0) continue;
      const major = Number.isInteger(i);
      const len = (major ? 0.22 : 0.12) * k;
      x.beginPath();
      x.moveTo(cx + i * k, cy - len);
      x.lineTo(cx + i * k, cy + len);
      x.moveTo(cx - len, cy + i * k);
      x.lineTo(cx + len, cy + i * k);
      x.stroke();
      if (major && i % 2 === 0 && k > 22) {
        x.fillText(String(Math.abs(i)), cx + i * k, cy - 0.5 * k);
        if (i > 0) x.fillText(String(i), cx - 0.5 * k, cy + i * k);
      }
    }
    // Holdover tree below centre: dots every mil, widening rows.
    for (let row = 1; row <= 7; row++) {
      const half = Math.min(row + 1, 6);
      for (let c = -half; c <= half; c++) {
        if (c === 0) continue;
        x.beginPath();
        x.arc(cx + c * k, cy + row * k, Math.max(0.8, k * 0.035), 0, Math.PI * 2);
        x.fill();
      }
    }
    // Centre dot.
    x.beginPath();
    x.arc(cx, cy, Math.max(0.9, k * 0.04), 0, Math.PI * 2);
    x.fill();
  }

  _turret(clicks) {
    // The elevation turret seen from the shooter's position: an engraved drum
    // turning past a fixed index line, plus the revolution indicator.
    const x = this.ctx;
    const W = 250;
    const H = 64;
    const bx = this.w - W - 26;
    const by = this.h - H - 24;
    x.save();
    const body = x.createLinearGradient(bx, by, bx, by + H);
    body.addColorStop(0, '#0d0d0c');
    body.addColorStop(0.35, '#2a2a27');
    body.addColorStop(0.65, '#20201d');
    body.addColorStop(1, '#080807');
    x.fillStyle = body;
    x.beginPath();
    x.roundRect(bx, by, W, H, 8);
    x.fill();
    x.beginPath();
    x.roundRect(bx + 4, by + 4, W - 8, H - 8, 6);
    x.clip();
    const mil = clicks * SCOPE.milPerClick;
    const pxPerTenth = 9;
    const centerX = bx + W / 2;
    x.strokeStyle = '#cfcab8';
    x.fillStyle = '#cfcab8';
    x.lineWidth = 1.2;
    x.textAlign = 'center';
    x.font = 'bold 15px sans-serif';
    const turn = 10; // mil per revolution
    for (let t = Math.floor(mil * 10) - 16; t <= Math.floor(mil * 10) + 16; t++) {
      const px = centerX + (t - mil * 10) * pxPerTenth;
      // Cylinder foreshortening.
      const u = (px - centerX) / (W / 2);
      if (Math.abs(u) > 1) continue;
      const sx = centerX + Math.sin(u * Math.PI / 2) * (W / 2 - 6);
      const shade = Math.cos(u * Math.PI / 2);
      x.globalAlpha = 0.35 + 0.65 * shade;
      const v = ((t % (turn * 10)) + turn * 10) % (turn * 10);
      const major = v % 10 === 0;
      const half = v % 5 === 0;
      x.beginPath();
      x.moveTo(sx, by + 6);
      x.lineTo(sx, by + 6 + (major ? 16 : half ? 11 : 7));
      x.stroke();
      if (major) x.fillText(String(v / 10), sx, by + 38);
    }
    x.globalAlpha = 1;
    x.restore();
    // Index line and revolution window.
    x.fillStyle = '#d9a441';
    x.fillRect(centerX - 1, by - 6, 2, 14);
    const rev = Math.floor(mil / 10 + 1e-6);
    x.fillStyle = '#121211';
    x.beginPath();
    x.roundRect(bx + W + 4, by + 14, 18, 34, 4);
    x.fill();
    for (let i = 0; i < 2; i++) {
      x.fillStyle = i < rev ? '#d9a441' : '#2d2c28';
      x.fillRect(bx + W + 9, by + 20 + i * 13, 8, 8);
    }
    x.fillStyle = 'rgba(200,195,180,0.6)';
    x.font = '11px sans-serif';
    x.textAlign = 'left';
    x.fillText('ELEV  MIL  0.1/click', bx + 6, by + H + 14);
  }

  _magRing(mag) {
    const x = this.ctx;
    const bx = 26;
    const by = this.h - 70;
    x.fillStyle = '#121211';
    x.beginPath();
    x.roundRect(bx, by, 120, 44, 8);
    x.fill();
    x.fillStyle = '#cfcab8';
    x.font = 'bold 20px sans-serif';
    x.textAlign = 'center';
    x.fillText(`${Math.round(mag)}x`, bx + 60, by + 29);
    x.fillStyle = '#d9a441';
    x.fillRect(bx + 59, by - 6, 2, 10);
  }

  /** Laser rangefinder eyepiece with its LCD read-out inside the view. */
  drawRangefinder({ reading, lasing }) {
    const x = this.ctx;
    x.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const R = eyeRadius(this.w, this.h) * 0.92;
    const { cx, cy } = this._eyepiece(0, 0, R);
    const red = 'rgba(255,70,40,0.85)';
    x.strokeStyle = red;
    x.fillStyle = red;
    x.lineWidth = 1.5;
    const s = 16;
    x.strokeRect(cx - s, cy - s * 0.7, s * 2, s * 1.4);
    x.beginPath();
    x.arc(cx, cy, 1.5, 0, Math.PI * 2);
    x.fill();
    x.font = 'bold 30px monospace';
    x.textAlign = 'center';
    let text = '- - -';
    if (lasing) text = '. . .';
    else if (reading === 'none') text = '- - - m';
    else if (typeof reading === 'number') text = `${Math.round(reading)} m`;
    x.fillText(text, cx, cy + R * 0.55);
    x.font = '14px monospace';
    x.fillText('LRF  7x', cx, cy - R * 0.7);
  }
}

// ------------------------------------------------------------ mirage pass ----

export const MirageShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uStrength: { value: 0 },
    uFlow: { value: new THREE.Vector2(0, 0) },
    uRes: { value: new THREE.Vector2(1, 1) },
  },
  vertexShader: /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`,
  fragmentShader: /* glsl */ `
uniform sampler2D tDiffuse;
uniform float uTime;
uniform float uStrength;
uniform vec2 uFlow;
uniform vec2 uRes;
varying vec2 vUv;
float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float n(vec2 p){ vec2 i = floor(p), f = fract(p); vec2 u = f*f*(3.0-2.0*f);
  return mix(mix(h(i), h(i+vec2(1,0)), u.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), u.x), u.y); }
void main() {
  if (uStrength <= 0.0) { gl_FragColor = texture2D(tDiffuse, vUv); return; }
  vec2 px = vUv * uRes;
  // Heat waves: thin horizontal bands that drift with the crosswind and boil upward
  // when the air is still.
  vec2 p1 = vec2(px.x * 0.018 - uFlow.x * uTime * 3.0, px.y * 0.11 - uFlow.y * uTime * 2.0);
  vec2 p2 = vec2(px.x * 0.031 - uFlow.x * uTime * 4.2, px.y * 0.19 - uFlow.y * uTime * 3.1 + 7.0);
  float w = (n(p1) - 0.5) * 0.65 + (n(p2) - 0.5) * 0.35;
  float w2 = (n(p1.yx + 3.1) - 0.5);
  vec2 off = vec2(w2 * 0.35, w) * uStrength / uRes;
  gl_FragColor = texture2D(tDiffuse, vUv + off);
}
`,
};
