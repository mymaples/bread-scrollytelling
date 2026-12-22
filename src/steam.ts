import * as THREE from 'three';
import { NOISE_GLSL, type NoiseTextures } from './glsl/noise';
import { clamp01, type TearState } from './timeline';

export interface Steam {
  group: THREE.Group;
  update(s: Pick<TearState, 'steam' | 'flakes'>, time: number): void;
}

const FLAKES = 44;

interface Flake {
  from: THREE.Vector3;
  to: THREE.Vector3;
  delay: number;
  size: number;
  spin: THREE.Vector3;
  rest: number;
}

function makeFlakes(): { mesh: THREE.InstancedMesh; list: Flake[] } {
  let seed = 11;
  const rnd = (a = 0, b = 1) => a + (b - a) * ((seed = (seed * 48271) % 2147483647) / 2147483647);
  const shape = new THREE.BufferGeometry();
  // 一小片翘起的脆皮
  shape.setAttribute('position', new THREE.Float32BufferAttribute(
    [0, 0.12, 0, 1, 0, 0.1, 0.45, 0, 0.8, -0.5, 0.05, 0.7, -0.95, 0, -0.05, -0.3, 0.02, -0.75, 0.6, 0.06, -0.6], 3));
  shape.setIndex([0, 2, 1, 0, 3, 2, 0, 4, 3, 0, 5, 4, 0, 6, 5, 0, 1, 6]);
  const geo = shape.toNonIndexed();
  geo.computeVertexNormals();
  const mesh = new THREE.InstancedMesh(
    geo, new THREE.MeshStandardMaterial({ roughness: 0.75, side: THREE.DoubleSide }), FLAKES);
  mesh.frustumCulled = false;
  const color = new THREE.Color();
  const list = Array.from({ length: FLAKES }, (_, i): Flake => {
    const z = rnd(-0.6, 0.85);
    const side = rnd() < 0.5 ? -1 : 1;
    mesh.setColorAt(i, color.setHSL(rnd(0.065, 0.095), rnd(0.5, 0.65), rnd(0.06, 0.19)));
    return {
      from: new THREE.Vector3(side * 0.04, 0.95 * Math.sqrt(1 - (z * z) / 1.05), z),
      to: new THREE.Vector3(side * rnd(0.02, 0.75) * rnd(0.4, 1), 0.012, z * 0.5 + rnd(0.15, 0.95)),
      delay: rnd(0, 0.55), size: rnd(0.008, 0.04) * rnd(0.5, 1),
      spin: new THREE.Vector3(rnd(-9, 9), rnd(-6, 6), rnd(-9, 9)), rest: rnd(0, 6.28),
    };
  });
  return { mesh, list };
}

export function createSteam(noise: NoiseTextures, calm: boolean): Steam {
  const group = new THREE.Group();
  const geo = new THREE.PlaneGeometry(1, 1);
  const puffs = Array.from({ length: 5 }, (_, i) => {
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: {
        uN: { value: noise.gradient }, uW: { value: noise.pores },
        uTime: { value: 0 }, uAmount: { value: 0 }, uSeed: { value: i * 5.3 },
      },
      vertexShader: 'varying vec2 v;void main(){v=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader: NOISE_GLSL + /* glsl */ `varying vec2 v;uniform float uTime,uAmount,uSeed;void main(){
        float y=v.y,x=(v.x-.5)*2.;
        x+=.30*y*vn(vec3(y*2.2-uTime*.22,uSeed,uTime*.08));                  // 越往上越飘
        float width=mix(.34,.95,smoothstep(0.,.9,y));
        float body=(1.-smoothstep(.15,1.,abs(x)/width))*smoothstep(0.,.22,y)*(1.-smoothstep(.45,1.,y));
        vec3 p=vec3(x*1.5,y*2.1-uTime*.34,uSeed+uTime*.06);
        p.xy+=.35*vec2(vn(p*1.3+4.),vn(p*1.3+9.));
        float wisp=smoothstep(-.12,.62,fbm(p)+.5*fbm(p*2.1+3.));
        gl_FragColor=vec4(vec3(1.,.955,.90)*.95,body*wisp*uAmount*.34);}`,
    });
    const m = new THREE.Mesh(geo, mat);
    m.scale.set(1.7 + 0.25 * i, 2.1 + 0.2 * i, 1);
    m.position.set((i % 2 ? 1 : -1) * 0.1 * i, 0.28 + m.scale.y / 2, -0.75 + 0.26 * i);
    m.renderOrder = 10 + i;
    group.add(m);
    return m;
  });
  const { mesh, list } = makeFlakes();
  group.add(mesh);
  const o = new THREE.Object3D();

  return {
    group,
    update(s, time) {
      for (const m of puffs) {
        m.visible = s.steam > 0.002;
        m.material.uniforms.uTime.value = calm ? 4 : time;
        m.material.uniforms.uAmount.value = s.steam;
      }
      // 位置只由滚动决定：往回滚会倒着飞回去
      mesh.visible = s.flakes > 0;
      list.forEach((f, i) => {
        const t = clamp01((s.flakes - f.delay) / 0.45);
        o.position.lerpVectors(f.from, f.to, t);
        o.position.y = f.from.y * (1 - t * t) + 0.22 * t * (1 - t) + f.to.y * t;
        const air = 1 - t;
        o.rotation.set(f.spin.x * air, f.rest + f.spin.y * air, f.spin.z * air);
        o.scale.set(f.size, f.size, f.size * (0.45 + 0.1 * f.rest)).multiplyScalar(t > 0 ? 1 : 0);
        o.updateMatrix();
        mesh.setMatrixAt(i, o.matrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
    },
  };
}
