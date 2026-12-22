import * as THREE from 'three';
import { bakeFrames, bakePoints } from './bake';
import { CRUST_COLOR, CRUST_GLSL, CRUST_NORMAL, DOUGH_COLOR, DOUGH_GLOW, DOUGH_ROUGHNESS, LOAF_GLSL } from './glsl/loaf';
import { NOISE_GLSL, type NoiseTextures } from './glsl/noise';
import { makeShellGeometry } from './loaf';
import { blendKeys } from './motion';

type Uniforms = Record<string, THREE.IUniform>;

/** 决定外形的几个数，都在 0..1 */
export interface DoughShape {
  rise: number;
  open: number;
  crust: number;
  slack: number; // 1 = 没发起来
  uncut: number; // 1 = 没割
}

export interface DoughOptions {
  /** 预先算好这几个时刻的形状，中间的由相邻两个过渡；从小到大 */
  keys: number[];
  shapeAt(at: number): DoughShape;
  /** 从背后透过面团的光：颜色与方向 */
  through: THREE.Color;
  from: THREE.Vector3;
}

export interface Dough {
  mesh: THREE.Mesh;
  update(at: number, bake: number): void;
  /** 割口沿线在表皮上的位置，从右到左 */
  cutLine(points: number): Promise<THREE.Vector3[]>;
}

const SHAPE = NOISE_GLSL + LOAF_GLSL;

/** 会变形的面团：从松弛的生面团一路变成「掰开」那一幕的同一只面包 */
export async function createDough(renderer: THREE.WebGLRenderer, noise: NoiseTextures, o: DoughOptions): Promise<Dough> {
  const u: Uniforms = {
    uN: { value: noise.gradient }, uW: { value: noise.pores }, uThrough: { value: o.through }, uFrom: { value: o.from },
    uRise: { value: 1 }, uOpen: { value: 1 }, uBake: { value: 0 }, uCrust: { value: 1 }, uSlack: { value: 0 }, uUncut: { value: 0 },
  };
  const setShape = (at: number) => {
    const s = o.shapeAt(at);
    u.uRise.value = s.rise;
    u.uOpen.value = s.open;
    u.uCrust.value = s.crust;
    u.uSlack.value = s.slack;
    u.uUncut.value = s.uncut;
  };
  const geo = makeShellGeometry(96);
  const frames = await bakeFrames(
    renderer, geo.attributes.position.array, u, SHAPE, 'result=vec4(surf(point),0.);', o.keys.map((k) => () => setShape(k)));
  const keys = frames.map((f) => {
    const xyz = new Float32Array((f.length / 4) * 3);
    for (let i = 0; i < f.length / 4; i++) xyz.set(f.subarray(i * 4, i * 4 + 3), i * 3);
    return new THREE.BufferAttribute(xyz, 3);
  });
  // 最后的位置：撕裂面的纹理按它来取，面包鼓起时纹理才不会在表面滑动
  geo.setAttribute('aRest', keys[keys.length - 1]);
  const uMix = { value: new THREE.Vector4(0, 1, 0, 0) };
  const shapes = o.keys.map(o.shapeAt), pairs = shapes.slice(1).map((s, i) => [shapes[i], s]);
  const steady = pairs.map(([a, b]) => a.uncut !== b.uncut);
  const still = pairs.map(([a, b]) => JSON.stringify(a) === JSON.stringify(b));

  const displace = (sh: THREE.WebGLProgramParametersWithUniforms) => {
    Object.assign(sh.uniforms, u, { uMix });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aRest,aKey0,aKey1,aKey2,aKey3; uniform vec4 uMix; varying vec3 vD,vP;')
      .replace('#include <begin_vertex>', 'vD=normalize(position); vP=aRest; vec3 transformed=aKey0*uMix.x+aKey1*uMix.y+aKey2*uMix.z+aKey3*uMix.w;');
  };
  const skin = new THREE.MeshPhysicalMaterial({ roughness: 0.6, specularIntensity: 0.6 });
  skin.onBeforeCompile = (sh) => {
    displace(sh);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vD,vP;\nuniform mat3 normalMatrix; uniform vec3 uThrough,uFrom;\n${SHAPE}${CRUST_GLSL}`)
      .replace('#include <color_fragment>', CRUST_COLOR + DOUGH_COLOR)
      .replace('#include <roughnessmap_fragment>', DOUGH_ROUGHNESS)
      .replace('#include <normal_fragment_maps>', CRUST_NORMAL)
      .replace('#include <emissivemap_fragment>', DOUGH_GLOW);
  };
  const mesh = new THREE.Mesh(geo, skin);
  const shadow = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  shadow.onBeforeCompile = displace;
  mesh.customDepthMaterial = shadow;
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  mesh.renderOrder = -2; // 先画面包，被它挡住的背景就不用算了
  mesh.rotation.y = -0.16; // 与「掰开」开场的朝向一致

  return {
    mesh,
    update(at, bake) {
      setShape(at);
      u.uBake.value = bake;
      const { index, weight } = blendKeys(o.keys, at, steady, still);
      index.forEach((k, i) => geo.setAttribute(`aKey${i}`, keys[k]));
      uMix.value.fromArray(weight);
    },
    async cutLine(points) {
      const xs = new Float32Array(points * 3);
      for (let i = 0; i < points; i++) xs[i * 3] = 0.84 - (1.68 * i) / (points - 1);
      const still: Uniforms = { ...u, uRise: { value: 0 }, uOpen: { value: 0 }, uCrust: { value: 0 }, uSlack: { value: 0 }, uUncut: { value: 1 } };
      const line = await bakePoints(renderer, xs, still, SHAPE, /* glsl */ `
        float s,w,env,ins,z=0.; vec3 d;
        for(int i=0;i<4;i++){d=vec3(point.x,sqrt(1.-sq(point.x)-z*z),z);score(d,s,w,env,ins);z=min(z-s,.5);}
        result=vec4(surf(d),0.);`);
      return Array.from({ length: points }, (_, i) => new THREE.Vector3(line[i * 4], line[i * 4 + 1], line[i * 4 + 2]));
    },
  };
}
