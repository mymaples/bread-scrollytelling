import * as THREE from 'three';

export interface Knife {
  group: THREE.Group;
  /** k：0 还在画外，0.25..0.75 沿割口划过，1 离开 */
  update(k: number): void;
}

/** 割面包的刀：细木柄，顶端夹一片剃刀片。原点在刀尖，x 沿刀柄，y 沿刀片宽 */
function makeTool(environment: THREE.Texture): THREE.Group {
  const tool = new THREE.Group();
  const L = 0.4, W = 0.2, r = 0.03;
  const outline = new THREE.Shape();
  outline.moveTo(r, 0).lineTo(L - r, 0).lineTo(L - r, 0.03).lineTo(L, 0.03).lineTo(L, W - 0.03).lineTo(L - r, W - 0.03)
    .lineTo(L - r, W).lineTo(r, W).lineTo(r * 0.2, W - 0.03).lineTo(0, W - 0.04).lineTo(0, 0.02).lineTo(r * 0.4, 0);
  const slot = new THREE.Path();
  slot.absellipse(L / 2, W / 2, 0.12, 0.014, 0, Math.PI * 2, true);
  outline.holes.push(slot);
  for (const x of [0.07, L - 0.07]) {
    const hole = new THREE.Path();
    hole.absellipse(x, W / 2, 0.02, 0.02, 0, Math.PI * 2, true);
    outline.holes.push(hole);
  }
  const steel = new THREE.MeshStandardMaterial({ color: 0xd3deea, metalness: 0.5, roughness: 0.3, envMap: environment, envMapIntensity: 1.6 });
  const blade = new THREE.Mesh(new THREE.ExtrudeGeometry(outline, { depth: 0.005, bevelEnabled: false, curveSegments: 16 }), steel);
  const wood = new THREE.MeshStandardMaterial({ color: 0x6d4526, roughness: 0.55 });
  const handle = new THREE.Mesh(new THREE.CapsuleGeometry(0.028, 2.8, 6, 16), wood);
  handle.rotation.z = Math.PI / 2;
  handle.scale.z = 0.62;
  handle.position.set(L * 0.62 + 1.43, W * 0.5, 0);
  const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.05, 16), new THREE.MeshStandardMaterial({ color: 0x9c7a45, metalness: 1, roughness: 0.35, envMap: environment }));
  ring.rotation.z = Math.PI / 2;
  ring.scale.z = 0.68;
  ring.position.set(L * 0.62 + 0.06, W * 0.5, 0);
  tool.add(blade, handle, ring);
  tool.traverse((m) => { m.castShadow = true; m.frustumCulled = false; });
  return tool;
}

/** line 是割口沿线在表皮上的位置，从右到左 */
export function createKnife(line: THREE.Vector3[], environment: THREE.Texture): Knife {
  const group = makeTool(environment);
  // 握刀的角度：刀柄朝右上方和镜头这边
  const along = new THREE.Vector3(0.82, 0.5, 0.2).normalize();
  const across = new THREE.Vector3(-1, 0, 0).addScaledVector(along, along.x).normalize();
  group.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(along, across, new THREE.Vector3().crossVectors(along, across)));
  const curve = new THREE.CatmullRomCurve3(line);
  const ease = (x: number) => x * x * (3 - 2 * x);
  const away = new THREE.Vector3(1.3, 1.5, 0.5), gone = new THREE.Vector3(-0.6, 1.9, 0.4), p = new THREE.Vector3();
  return {
    group,
    update(k) {
      group.visible = k > 0 && k < 1;
      const t = Math.min(1, Math.max(0, (k - 0.25) / 0.5));
      curve.getPoint(t, p);
      p.y -= 0.035; // 刀尖陷进面皮
      if (k < 0.25) p.addScaledVector(away, ease(1 - k / 0.25));
      if (k > 0.75) p.addScaledVector(gone, ease((k - 0.75) / 0.25));
      group.position.copy(p);
    },
  };
}
