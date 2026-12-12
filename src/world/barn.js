import * as THREE from 'three';
import { BARN, EYE } from './layout.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { box, boxUV, mesh, instanceModel, rng } from './geom.js';
import { dopeTable } from '../sim/ballistics.js';

// The barn the player hides in: plank walls, corrugated roof, loft floor, beams,
// hay bales, the open hay door with its hoist beam, and the cards pinned by the
// window (range card and the rifle's data card).

export function createBarn(assets) {
  const g = new THREE.Group();
  g.name = 'barn';
  const W = BARN.width;
  const D = BARN.depth;
  const hw = W / 2;
  const env = 0.32; // interior is mostly shaded: keep sky light down

  const planks = assets.pbr('weathered_plank_siding', { scale: 2.4, envMapIntensity: env });
  planks.side = THREE.DoubleSide;
  const floorMat = assets.pbr('old_planks_02', { scale: 2.0, envMapIntensity: env });
  const beamMat = assets.pbr('rough_wood', { scale: 1.6, envMapIntensity: env, color: 0x9a8f80 });
  const roofMat = assets.pbr('rusty_corrugated_iron', { scale: 2.0, envMapIntensity: 0.5 });
  roofMat.side = THREE.DoubleSide;
  const hayMat = assets.pbr('withered_grass', { scale: 0.9, envMapIntensity: env, color: 0xe8d29a, normalScale: 1.5 });

  // --- Gable walls (front has the loft window opening) ---
  const gable = (withWindow) => {
    const s = new THREE.Shape();
    s.moveTo(-hw, 0);
    s.lineTo(hw, 0);
    s.lineTo(hw, BARN.eave);
    s.lineTo(0, BARN.ridge);
    s.lineTo(-hw, BARN.eave);
    s.lineTo(-hw, 0);
    if (withWindow) {
      const w = BARN.window;
      const hole = new THREE.Path();
      hole.moveTo(w.x0, w.y0);
      hole.lineTo(w.x0, w.y1);
      hole.lineTo(w.x1, w.y1);
      hole.lineTo(w.x1, w.y0);
      hole.lineTo(w.x0, w.y0);
      s.holes.push(hole);
    }
    return boxUV(new THREE.ExtrudeGeometry(s, { depth: 0.07, bevelEnabled: false }));
  };
  const front = mesh(gable(true), planks, { name: 'barn_front' });
  front.position.z = -0.035;
  g.add(front);
  const back = mesh(gable(false), planks);
  back.position.z = D - 0.035;
  g.add(back);

  // --- Side walls ---
  for (const sx of [-1, 1]) {
    const wall = mesh(box(0.07, BARN.eave, D), planks);
    wall.position.set(sx * hw, BARN.eave / 2, D / 2);
    g.add(wall);
  }

  // --- Roof ---
  const rise = BARN.ridge - BARN.eave;
  const slope = Math.atan2(rise, hw);
  const run = Math.hypot(hw + 0.55, rise + 0.55 * Math.tan(slope));
  for (const sx of [-1, 1]) {
    const r = mesh(box(run, 0.05, D + 0.9, { rotate90: true }), roofMat);
    r.position.set(sx * (hw / 2 + 0.05), BARN.eave + rise / 2 + 0.06, D / 2);
    r.rotation.z = -sx * slope;
    g.add(r);
  }

  // --- Loft floor with a hatch at the back ---
  const loftA = mesh(box(W - 0.1, 0.12, D - 3.2), floorMat);
  loftA.position.set(0, BARN.loftFloor - 0.06, (D - 3.2) / 2);
  g.add(loftA);
  const loftB = mesh(box(W / 2 - 1.2, 0.12, 3.2), floorMat);
  loftB.position.set(-(W / 4 + 0.6), BARN.loftFloor - 0.06, D - 1.6);
  g.add(loftB);
  const ground = mesh(box(W, 0.1, D), floorMat);
  ground.position.set(0, 0.0, D / 2);
  g.add(ground);

  // --- Frame: posts, tie beams, rafters ---
  const addBeam = (w, h, d, x, y, z, rz = 0, rx = 0) => {
    const b = mesh(box(w, h, d), beamMat);
    b.position.set(x, y, z);
    b.rotation.z = rz;
    b.rotation.x = rx;
    g.add(b);
    return b;
  };
  for (let z = 0.25; z <= D; z += D / 4) {
    for (const sx of [-1, 1]) addBeam(0.22, BARN.eave, 0.22, sx * (hw - 0.2), BARN.eave / 2, Math.min(z, D - 0.25));
    addBeam(W - 0.3, 0.24, 0.2, 0, BARN.eave - 0.15, Math.min(z, D - 0.25));
    addBeam(0.18, rise, 0.18, 0, BARN.eave + rise / 2 - 0.1, Math.min(z, D - 0.25));
  }
  for (let z = 0.6; z < D; z += 1.2) {
    for (const sx of [-1, 1]) {
      const rl = Math.hypot(hw, rise);
      addBeam(rl, 0.16, 0.08, sx * hw / 2, BARN.eave + rise / 2 - 0.12, z, -sx * slope);
    }
  }
  addBeam(0.18, 0.2, D, 0, BARN.ridge - 0.25, D / 2);
  // Loft joists visible from below are hidden; add the window posts and lintel.
  const w = BARN.window;
  addBeam(0.14, w.y1 - w.y0 + 0.3, 0.16, w.x0 - 0.07, (w.y0 + w.y1) / 2, 0.05);
  addBeam(0.14, w.y1 - w.y0 + 0.3, 0.16, w.x1 + 0.07, (w.y0 + w.y1) / 2, 0.05);
  addBeam(w.x1 - w.x0 + 0.4, 0.14, 0.18, 0, w.y1 + 0.07, 0.05);
  addBeam(w.x1 - w.x0 + 0.4, 0.1, 0.3, 0, w.y0 - 0.05, 0.05);
  // Hay hoist beam sticking out over the door.
  addBeam(0.2, 0.22, 2.6, 0, BARN.ridge - 1.15, -0.6);

  // Hay door swung open against the wall, hanging slightly off true.
  const doorMat = assets.pbr('weathered_plank_siding', { scale: 2.4, envMapIntensity: 0.6, color: 0xb8b0a4 });
  const door = mesh(box(w.x1 - w.x0, w.y1 - w.y0, 0.06), doorMat);
  door.position.set(w.x1 + (w.x1 - w.x0) / 2 + 0.12, (w.y0 + w.y1) / 2 - 0.05, -0.12);
  door.rotation.y = -0.12;
  door.rotation.z = 0.03;
  g.add(door);

  // --- Hay bales ---
  const bale = boxUV(new RoundedBoxGeometry(1.05, 0.42, 0.5, 3, 0.06));
  const twineMat = new THREE.MeshStandardMaterial({ color: 0x8a6d3a, roughness: 0.9, envMapIntensity: env });
  const twine = new THREE.BoxGeometry(0.025, 0.43, 0.505);
  const rand = rng(17);
  const addBale = (x, y, z, ry = 0) => {
    const b = mesh(bale, hayMat);
    b.position.set(x, y + 0.21, z);
    b.rotation.y = ry + (rand() - 0.5) * 0.08;
    for (const tx of [-0.26, 0.26]) {
      const t = mesh(twine, twineMat, { cast: false });
      t.position.x = tx;
      b.add(t);
    }
    g.add(b);
    return b;
  };
  const L = BARN.loftFloor;
  // The rest the rifle sits on, just behind the window.
  addBale(0, L, 0.5, Math.PI / 2 + 0.02);
  addBale(-1.45, L, 0.35, 0);
  addBale(1.75, L, 0.45, 0.05);
  addBale(1.75, L + 0.42, 0.45, -0.05);
  // Stacks along the walls.
  for (let i = 0; i < 9; i++) {
    for (let k = 0; k < 3; k++) {
      if (rand() < 0.15 && k === 2) continue;
      addBale(-hw + 0.8, L + k * 0.42, 3 + i * 0.52, Math.PI / 2);
      if (rand() > 0.3) addBale(-hw + 1.35, L + k * 0.42, 3.1 + i * 0.52, Math.PI / 2);
    }
  }
  for (let i = 0; i < 6; i++) {
    for (let k = 0; k < 2; k++) addBale(hw - 0.8, L + k * 0.42, 6 + i * 0.52, Math.PI / 2);
  }
  // Loose straw on the loft floor.
  const straw = new THREE.PlaneGeometry(1, 1);
  straw.rotateX(-Math.PI / 2);
  const strawMat = hayMat.clone();
  strawMat.transparent = false;
  for (let i = 0; i < 18; i++) {
    const s = mesh(boxUV(new THREE.BoxGeometry(0.6 + rand() * 1.4, 0.03, 0.5 + rand() * 1.2)), strawMat, { cast: false });
    s.position.set((rand() - 0.5) * (W - 3), L + 0.015, 0.6 + rand() * 9);
    s.rotation.y = rand() * Math.PI;
    g.add(s);
  }

  // --- Props ---
  const prop = (name, x, y, z, ry = 0, s = 1) => {
    const p = instanceModel(assets.models[name], { scale: s });
    p.position.set(x, y, z);
    p.rotation.y = ry;
    p.traverse((m) => { if (m.isMesh) m.material.envMapIntensity = env; });
    g.add(p);
    return p;
  };
  prop('ammo_box', 0.75, L, 1.35, 0.4);
  prop('ammo_box', 0.9, L, 1.55, 0.1);
  prop('metal_jerrycan_green', -1.4, L, 1.4, 0.6);
  prop('wooden_crate_01', -1.6, L, 2.4, 0.3);
  prop('Lantern_01', -1.1, L + 0.42, 0.42, 0.2);
  const ladder = prop('wooden_ladder', 3.0, 0, D - 1.6, Math.PI / 2, 2.1);
  ladder.rotation.z = 0.0;

  // --- Cards pinned to the post left of the window ---
  const card = createDataCards();
  card.position.set(w.x0 - 0.2, EYE.y - 0.05, 0.16);
  card.rotation.y = 0.0;
  g.add(card);

  return g;
}

function cardCanvas(draw, w = 512, h = 680) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const x = c.getContext('2d');
  // Weathered paper.
  const grd = x.createLinearGradient(0, 0, w, h);
  grd.addColorStop(0, '#e9e1cc');
  grd.addColorStop(1, '#d8cdb2');
  x.fillStyle = grd;
  x.fillRect(0, 0, w, h);
  const r = rng(3);
  for (let i = 0; i < 900; i++) {
    x.fillStyle = `rgba(90,70,40,${r() * 0.05})`;
    x.fillRect(r() * w, r() * h, 2 + r() * 6, 2 + r() * 6);
  }
  x.fillStyle = '#25231f';
  x.strokeStyle = '#3a3630';
  draw(x, w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function createDataCards() {
  const group = new THREE.Group();
  const hand = '"Segoe Print","Bradley Hand","Comic Sans MS",cursive';
  const dope = dopeTable([100, 200, 300, 400, 500, 600, 700, 800, 900]);

  const rangeTex = cardCanvas((x, w) => {
    x.font = `bold 40px ${hand}`;
    x.fillText('RANGE CARD', 28, 62);
    x.font = `28px ${hand}`;
    x.fillText('loft, facing N', 300, 60);
    x.lineWidth = 2;
    x.beginPath(); x.moveTo(24, 80); x.lineTo(w - 24, 80); x.stroke();
    const rows = [
      ['Hedge, gap', '150'],
      ['Fence gate (post)', '300'],
      ['Roadblock', '500'],
      ['Lone dead tree', '610'],
      ['Yard gate', '700'],
      ['Yard shed', '725'],
      ['Tree line', '~950'],
    ];
    x.font = `34px ${hand}`;
    rows.forEach(([a, b], i) => {
      x.fillText(a, 30, 140 + i * 66);
      x.fillText(b + ' m', 380, 140 + i * 66);
    });
    x.font = `26px ${hand}`;
    x.fillText('Zero 100 m. Wind mostly L->R.', 30, 640);
  });

  const dopeTex = cardCanvas((x, w) => {
    x.font = `bold 38px ${hand}`;
    x.fillText('DOPE  175gr', 28, 60);
    x.font = `26px ${hand}`;
    x.fillText('mil, 100 m zero', 300, 58);
    x.lineWidth = 2;
    x.beginPath(); x.moveTo(24, 78); x.lineTo(w - 24, 78); x.stroke();
    x.font = `26px ${hand}`;
    x.fillText('range   elev    1 m/s     tof', 30, 112);
    x.font = `33px ${hand}`;
    dope.forEach((d, i) => {
      const y = 162 + i * 52;
      x.fillText(String(d.range), 30, y);
      x.fillText(d.elevationMil.toFixed(1), 150, y);
      x.fillText(d.windMilPerMs.toFixed(2), 275, y);
      x.fillText(d.tof.toFixed(2) + 's', 400, y);
    });
    x.font = `24px ${hand}`;
    x.fillText('Wind = full value. Hold, dont dial.', 30, 645);
    x.fillText('Spin drift R: 0.1 @500, 0.2 @700', 30, 672);
  });

  const paper = (tex, x, y, rz) => {
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(0.2, 0.266),
      new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9, envMapIntensity: 0.5 }),
    );
    m.position.set(x, y, 0);
    m.rotation.z = rz;
    m.receiveShadow = true;
    group.add(m);
    // Drawing pin.
    const pin = new THREE.Mesh(
      new THREE.SphereGeometry(0.006, 8, 6),
      new THREE.MeshStandardMaterial({ color: 0x8a1a12, roughness: 0.4 }),
    );
    pin.position.set(x, y + 0.115, 0.004);
    group.add(pin);
  };
  // Both on the inside face of the window post, angled toward the player.
  paper(rangeTex, -0.02, 0.15, 0.02);
  paper(dopeTex, -0.02, -0.15, -0.03);
  group.rotation.y = 0.75;
  return group;
}

export { EYE };
