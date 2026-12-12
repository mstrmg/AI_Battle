import * as THREE from 'three';
import { box, boxUV, mesh, instanceModel, rng, retint } from './geom.js';
import { FENCE_Z, SENTRY_POST, ROADBLOCK, ROAD_Z, YARD, SHED, TRACK } from './layout.js';

// Man-made things downrange: the fence and gate at 300 m, the roadblock and
// telegraph poles at 500 m, the supply yard and its shed at 700 m, a command
// tent at 900 m. Registers bullet colliders as it goes.

export function createProps(assets, colliders) {
  const g = new THREE.Group();
  g.name = 'props';
  const r = rng(21);
  const wood = assets.pbr('rough_wood', { scale: 1.2, color: 0x8c7f6c });
  const darkWood = assets.pbr('rough_wood', { scale: 1.2, color: 0x5e5446 });
  const sackMat = assets.pbr('withered_grass', { scale: 0.6, color: 0x9d8a62, normalScale: 0.6 });

  // Stock oil drums are bright blue: repaint them olive drab.
  assets.models.barrel_03?.scene.traverse((o) => {
    if (o.isMesh && !o.material.userData.retinted) {
      retint(o.material, [0.55, 0.62, 0.42], 'drum');
      o.material.userData.retinted = true;
    }
  });

  const place = (name, x, y, z, ry = 0, s = 1, surface = 'wood') => {
    const o = instanceModel(assets.models[name], { scale: s });
    o.position.set(x, y, z);
    o.rotation.y = ry;
    g.add(o);
    if (surface) colliders.addObjectBounds(o, surface, 0.92);
    return o;
  };

  // ---- Fence line at 300 m with a gate by the sentry ----
  const postGeo = boxUV(new THREE.CylinderGeometry(0.06, 0.075, 1.45, 7));
  postGeo.translate(0, 0.72, 0);
  const posts = [];
  for (let x = -150; x <= 170; x += 3.2) {
    if (x > SENTRY_POST.x - 2.5 && x < SENTRY_POST.x + 2.5) continue;
    posts.push([x + (r() - 0.5) * 0.3, FENCE_Z + (r() - 0.5) * 0.2]);
  }
  const postIM = new THREE.InstancedMesh(postGeo, darkWood, posts.length);
  const m4 = new THREE.Matrix4();
  const e = new THREE.Euler();
  posts.forEach(([x, z], i) => {
    e.set((r() - 0.5) * 0.08, r() * 3, (r() - 0.5) * 0.08);
    m4.compose(new THREE.Vector3(x, 0, z), new THREE.Quaternion().setFromEuler(e), new THREE.Vector3(1, 0.9 + r() * 0.2, 1));
    postIM.setMatrixAt(i, m4);
    colliders.addCylinder(x, z, 0.07, 1.4, 'wood');
  });
  postIM.castShadow = true;
  postIM.receiveShadow = true;
  postIM.computeBoundingSphere();
  g.add(postIM);
  // Wire: three thin strands with a slight sag between posts.
  const wireMat = new THREE.MeshStandardMaterial({ color: 0x3a3632, metalness: 0.6, roughness: 0.6 });
  for (const h of [0.45, 0.8, 1.15]) {
    for (const [x0, x1] of [[-150, SENTRY_POST.x - 2.5], [SENTRY_POST.x + 2.5, 170]]) {
      const w = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, x1 - x0, 4), wireMat);
      w.rotation.z = Math.PI / 2;
      w.position.set((x0 + x1) / 2, h, FENCE_Z);
      g.add(w);
    }
  }
  // Gate posts and a gate swung half open.
  for (const sx of [-1, 1]) {
    const gp = mesh(box(0.2, 1.9, 0.2), darkWood);
    gp.position.set(SENTRY_POST.x + sx * 2.4, 0.95, FENCE_Z);
    g.add(gp);
    colliders.addObjectBounds(gp, 'wood', 1);
  }
  const gate = new THREE.Group();
  for (const h of [0.3, 0.75, 1.2]) {
    const bar = mesh(box(2.3, 0.1, 0.05), wood);
    bar.position.set(1.15, h, 0);
    gate.add(bar);
  }
  const brace = mesh(box(2.6, 0.08, 0.05), wood);
  brace.position.set(1.15, 0.75, 0.02);
  brace.rotation.z = 0.37;
  gate.add(brace);
  gate.position.set(SENTRY_POST.x - 2.3, 0, FENCE_Z);
  gate.rotation.y = 0.9;
  g.add(gate);

  // Sentry's sandbag nest behind the fence.
  const sandbag = box(0.62, 0.17, 0.34);
  const nest = (cx, cz, radius, arc, rows) => {
    for (let row = 0; row < rows; row++) {
      for (let a = -arc / 2; a <= arc / 2; a += 0.62 / radius) {
        const sb = mesh(sandbag, sackMat);
        const aa = a + (row % 2) * (0.31 / radius);
        sb.position.set(cx + Math.sin(aa) * radius, 0.085 + row * 0.16, cz - Math.cos(aa) * radius);
        sb.rotation.y = -aa + (r() - 0.5) * 0.1;
        sb.rotation.z = (r() - 0.5) * 0.05;
        sb.scale.set(1, 0.9 + r() * 0.2, 1);
        g.add(sb);
      }
    }
    colliders.addBox({ matrix: new THREE.Matrix4(), center: [cx, rows * 0.08, cz - radius * 0.8], size: [radius * 2, rows * 0.16, radius * 0.6], surface: 'sandbag' });
  };
  nest(SENTRY_POST.x + 5, FENCE_Z - 2.5, 1.6, 2.4, 4);
  place('metal_jerrycan_green', SENTRY_POST.x + 6.2, 0, FENCE_Z - 3.6, 0.4);
  place('ammo_box', SENTRY_POST.x + 4.2, 0, FENCE_Z - 3.9, 1.2, 1, null);

  // ---- Roadblock at 500 m ----
  const rb = ROADBLOCK;
  place('concrete_road_barrier', rb.x - 3, 0, ROAD_Z + 1.4, 0, 1.15, 'concrete');
  place('concrete_road_barrier', rb.x + 2.5, 0, ROAD_Z - 1.2, 0.08, 1.15, 'concrete');
  place('concrete_road_barrier', rb.x + 7, 0, ROAD_Z + 1.6, -0.05, 1.15, 'concrete');
  place('barrel_03', rb.x - 6.5, 0, ROAD_Z - 4.4, 0.3, 1, 'metal');
  place('barrel_03', rb.x - 5.8, 0, ROAD_Z - 5.1, 1.2, 1, 'metal');
  place('old_tyre', rb.x - 4.8, 0.3, ROAD_Z - 4.2, 1.57, 1, null).rotation.x = Math.PI / 2;
  nest(rb.x + 4, ROAD_Z - 6, 1.8, 2.0, 3);

  // Flag on a pole at the roadblock: flaps with the wind at 500 m.
  const pole = mesh(boxUV(new THREE.CylinderGeometry(0.03, 0.04, 5, 6)), darkWood);
  pole.position.set(rb.x - 8, 2.5, ROAD_Z - 3.5);
  g.add(pole);
  const flagGeo = new THREE.PlaneGeometry(1.2, 0.75, 16, 8);
  flagGeo.translate(0.6, 0, 0);
  const flagMat = new THREE.MeshStandardMaterial({ color: 0x6a1d18, roughness: 0.9, side: THREE.DoubleSide });
  const flag = new THREE.Mesh(flagGeo, flagMat);
  flag.position.set(rb.x - 8, 4.55, ROAD_Z - 3.5);
  flag.castShadow = true;
  g.add(flag);
  const flagBase = flagGeo.attributes.position.array.slice();

  // Telegraph poles along the north side of the road.
  const tPoleGeo = boxUV(new THREE.CylinderGeometry(0.11, 0.14, 7.5, 7));
  tPoleGeo.translate(0, 3.75, 0);
  const armGeo = box(1.4, 0.1, 0.1);
  for (let x = -1500; x <= 1500; x += 52) {
    const p = mesh(tPoleGeo, darkWood);
    p.position.set(x, 0, ROAD_Z - 8);
    p.rotation.z = (r() - 0.5) * 0.04;
    g.add(p);
    const arm = mesh(armGeo, darkWood);
    arm.position.set(x, 7.1, ROAD_Z - 8);
    arm.rotation.y = Math.PI / 2;
    g.add(arm);
    colliders.addCylinder(x, ROAD_Z - 8, 0.13, 7.5, 'wood');
  }

  // ---- Supply yard at 700 m ----
  const ironMat = assets.pbr('corrugated_iron_02', { scale: 1.6, envMapIntensity: 0.8 });
  ironMat.side = THREE.DoubleSide;
  const shed = new THREE.Group();
  const S = SHED;
  // Back and side walls (open front faces the track/east).
  const back = mesh(box(S.w, S.h, 0.05, { rotate90: false }), ironMat);
  back.position.set(0, S.h / 2, -S.d / 2);
  shed.add(back);
  for (const sx of [-1, 1]) {
    const side = mesh(box(0.05, S.h, S.d), ironMat);
    side.position.set((sx * S.w) / 2, S.h / 2, 0);
    shed.add(side);
  }
  const roof = mesh(box(S.w + 0.8, 0.05, S.d + 0.8), ironMat);
  roof.position.set(0, S.h + 0.25, 0);
  roof.rotation.x = 0.07;
  shed.add(roof);
  for (const sx of [-1, 0, 1]) {
    const post = mesh(box(0.15, S.h + 0.3, 0.15), darkWood);
    post.position.set((sx * S.w) / 2 * 0.98, (S.h + 0.3) / 2, S.d / 2);
    shed.add(post);
  }
  shed.position.set(S.x, 0, S.z);
  g.add(shed);
  colliders.addBox({ matrix: new THREE.Matrix4(), center: [S.x, S.h / 2, S.z - S.d / 2], size: [S.w, S.h, 0.3], surface: 'metal' });
  colliders.addBox({ matrix: new THREE.Matrix4(), center: [S.x - S.w / 2, S.h / 2, S.z], size: [0.3, S.h, S.d], surface: 'metal' });
  colliders.addBox({ matrix: new THREE.Matrix4(), center: [S.x + S.w / 2, S.h / 2, S.z], size: [0.3, S.h, S.d], surface: 'metal' });

  // Stores inside and around the shed.
  place('wooden_military_crate', S.x - 3, 0, S.z - 2.2, 0.05);
  place('wooden_military_crate', S.x - 3, 0.47, S.z - 2.2, -0.04);
  place('wooden_military_crate', S.x - 1.6, 0, S.z - 2.4, 0.1);
  place('old_military_crate', S.x + 2.2, 0, S.z - 2.0, 0.2);
  place('barrel_03', S.x + 3.8, 0, S.z - 2.7, 0, 1, 'metal');
  place('barrel_03', S.x + 4.4, 0, S.z - 1.9, 0.5, 1, 'metal');
  place('metal_jerrycan_green', S.x + 1, 0, S.z + 1.5, 0.3);
  place('metal_jerrycan_green', S.x + 1.4, 0, S.z + 1.6, 0.1);
  place('wooden_crate_01', YARD.x1 - 6, 0, YARD.z0 + 6, 0.4);
  place('wooden_crate_01', YARD.x1 - 6.8, 0, YARD.z0 + 6.3, 0.1);
  place('wooden_crate_01', YARD.x1 - 6.3, 0.42, YARD.z0 + 6.1, 0.7);
  place('barrel_03', YARD.x0 + 8, 0, YARD.z1 - 6, 0, 1, 'metal');
  place('barrel_03', YARD.x0 + 8.7, 0, YARD.z1 - 5.6, 0, 1, 'metal');
  place('barrel_03', YARD.x0 + 8.2, 0, YARD.z1 - 5.0, 0, 1, 'metal');
  nest(YARD.x0 + 22, YARD.z1 + 3, 1.7, 2.2, 3);

  // Yard gate posts where the track comes in.
  for (const sx of [-1, 1]) {
    const gp = mesh(box(0.22, 2.0, 0.22), darkWood);
    gp.position.set(TRACK.x + sx * 3.2, 1.0, YARD.z1 + 1);
    g.add(gp);
    colliders.addObjectBounds(gp, 'wood', 1);
  }
  // Yard fence posts.
  for (let x = YARD.x0; x <= YARD.x1; x += 3.5) {
    if (Math.abs(x - TRACK.x) < 4) continue;
    const p = mesh(postGeo, darkWood);
    p.position.set(x, 0, YARD.z1 + 1);
    g.add(p);
  }

  // ---- Command tent at ~900 m (scenery for now) ----
  const canvasMat = assets.pbr('withered_grass', { scale: 1.5, color: 0x6a6a48, normalScale: 0.4 });
  const tentShape = new THREE.Shape();
  tentShape.moveTo(-2.5, 0);
  tentShape.lineTo(2.5, 0);
  tentShape.lineTo(2.5, 1.6);
  tentShape.lineTo(0, 2.9);
  tentShape.lineTo(-2.5, 1.6);
  tentShape.lineTo(-2.5, 0);
  const tent = mesh(boxUV(new THREE.ExtrudeGeometry(tentShape, { depth: 7, bevelEnabled: false })), canvasMat);
  tent.position.set(140, 0, -905);
  tent.rotation.y = 0.3;
  g.add(tent);

  return {
    group: g,
    update(time, wind) {
      // Flag: travelling wave whose amplitude and lift follow the wind speed.
      const w = wind.sample(flag.position.x, flag.position.y, flag.position.z, time);
      const sp = Math.hypot(w.x, w.z);
      flag.rotation.y = Math.atan2(-w.z, w.x);
      const pos = flagGeo.attributes.position;
      const droop = THREE.MathUtils.clamp(1 - sp / 7, 0, 1);
      for (let i = 0; i < pos.count; i++) {
        const x0 = flagBase[i * 3];
        const y0 = flagBase[i * 3 + 1];
        const f = x0 / 1.2;
        const wave = Math.sin(x0 * 5 - time * (4 + sp * 1.4)) * 0.08 * f * (0.4 + sp * 0.12);
        const hang = droop * f;
        pos.setXYZ(i, x0 * (1 - hang * 0.55), y0 - hang * x0 * 0.85, wave);
      }
      pos.needsUpdate = true;
      flagGeo.computeVertexNormals();
    },
  };
}
