import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

// The handheld wind meter: a vane-mounted impeller unit with a small LCD, held
// up in front of the face. Its readout is drawn on the device itself.

export class WindMeterModel {
  constructor() {
    this.group = new THREE.Group();
    const body = new THREE.Mesh(
      new RoundedBoxGeometry(0.046, 0.128, 0.019, 4, 0.007),
      new THREE.MeshStandardMaterial({ color: 0x4b4f38, roughness: 0.7, metalness: 0 }),
    );
    this.group.add(body);
    const bezel = new THREE.Mesh(
      new RoundedBoxGeometry(0.038, 0.05, 0.004, 2, 0.002),
      new THREE.MeshStandardMaterial({ color: 0x1b1c18, roughness: 0.4 }),
    );
    bezel.position.set(0, -0.012, 0.0095);
    this.group.add(bezel);
    this.canvas = document.createElement('canvas');
    this.canvas.width = 256;
    this.canvas.height = 320;
    this.ctx = this.canvas.getContext('2d');
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    const lcd = new THREE.Mesh(
      new THREE.PlaneGeometry(0.033, 0.0412),
      new THREE.MeshStandardMaterial({ map: this.tex, roughness: 0.25, metalness: 0, emissive: 0xffffff, emissiveMap: this.tex, emissiveIntensity: 0.25 }),
    );
    lcd.position.set(0, -0.012, 0.0118);
    this.group.add(lcd);
    // Buttons.
    for (let i = 0; i < 3; i++) {
      const b = new THREE.Mesh(new THREE.CylinderGeometry(0.0035, 0.0035, 0.002, 12), new THREE.MeshStandardMaterial({ color: 0x23241f, roughness: 0.6 }));
      b.rotation.x = Math.PI / 2;
      b.position.set(-0.011 + i * 0.011, -0.048, 0.0098);
      this.group.add(b);
    }
    // Impeller in its ring at the top.
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.019, 0.0035, 10, 32), new THREE.MeshStandardMaterial({ color: 0x3e422e, roughness: 0.6 }));
    ring.position.set(0, 0.078, 0);
    this.group.add(ring);
    this.impeller = new THREE.Group();
    const bladeMat = new THREE.MeshStandardMaterial({ color: 0x15150f, roughness: 0.5 });
    for (let i = 0; i < 5; i++) {
      const bl = new THREE.Mesh(new THREE.BoxGeometry(0.003, 0.016, 0.0008), bladeMat);
      bl.position.y = 0.008;
      const holder = new THREE.Group();
      holder.rotation.z = (i / 5) * Math.PI * 2;
      bl.rotation.y = 0.6;
      holder.add(bl);
      this.impeller.add(holder);
    }
    this.impeller.position.set(0, 0.078, 0);
    this.group.add(this.impeller);
    this.group.traverse((o) => { if (o.isMesh) { o.castShadow = false; o.receiveShadow = false; } });
    this.lastDraw = -1;
    this.spin = 0;
  }

  update(dt, meter, now) {
    this.spin += dt * meter.speed * 9;
    this.impeller.rotation.z = this.spin;
    if (now - this.lastDraw < 0.25) return;
    this.lastDraw = now;
    const x = this.ctx;
    const W = this.canvas.width;
    const H = this.canvas.height;
    x.fillStyle = '#9fa78e';
    x.fillRect(0, 0, W, H);
    const g = x.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, 'rgba(255,255,255,0.12)');
    g.addColorStop(1, 'rgba(0,0,0,0.12)');
    x.fillStyle = g;
    x.fillRect(0, 0, W, H);
    x.fillStyle = '#1a1d16';
    x.font = 'bold 26px monospace';
    x.fillText('WIND', 16, 36);
    x.font = '22px monospace';
    x.fillText('m/s', 186, 36);
    const d = meter.display();
    x.textAlign = 'right';
    if (!d) {
      x.font = 'bold 84px monospace';
      x.fillText('--.-', W - 16, 140);
    } else {
      x.font = 'bold 92px monospace';
      x.fillText(d.speed.toFixed(1), W - 16, 145);
      x.font = 'bold 30px monospace';
      x.fillText(d.avg != null ? `AVG ${d.avg.toFixed(1)}` : 'AVG --.-', W - 16, 205);
      const hrs = Math.floor(d.clock);
      const mins = Math.round((d.clock - hrs) * 60 / 30) * 30;
      const hh = mins === 60 ? (hrs % 12) + 1 : hrs || 12;
      const mm = mins === 60 ? 0 : mins;
      x.fillText(`FROM ${hh}:${String(mm).padStart(2, '0')}`, W - 16, 262);
    }
    x.textAlign = 'left';
    x.font = '20px monospace';
    x.fillText('VANE  AUTO', 16, 306);
    this.tex.needsUpdate = true;
  }
}
