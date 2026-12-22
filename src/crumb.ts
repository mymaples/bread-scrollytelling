import * as THREE from 'three';
import { CRUMB_AREA, CRUMB_GLSL, FOAM_GLSL, FOAM_PASS, HOLES, SHADE_PASS } from './glsl/crumb';
import { drawWhenReady } from './bake';
import { NOISE_GLSL } from './glsl/noise';

type Uniforms = Record<string, THREE.IUniform>;

/** 大气孔：大小悬殊、彼此隔开、横向略扁。两半共用，掰开的两面才对得上 */
export function makeHoles(): { at: THREE.Vector4[]; shape: THREE.Vector4[] } {
  let seed = 23;
  const rnd = (a: number, b: number) => a + (b - a) * ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const at: THREE.Vector4[] = [], shape: THREE.Vector4[] = [];
  for (let i = 0; i < HOLES; i++) {
    const r = 0.026 + 0.062 * (1 - i / (HOLES - 1)) ** 2.4; // 由大到小，大的只有几个
    let best = new THREE.Vector4(), room = -Infinity;
    for (let k = 0; k < 24; k++) {
      const c = new THREE.Vector4(rnd(-0.5, 0.5) * r, rnd(0.14, 0.94), rnd(-0.86, 0.86), r);
      const gap = Math.min(...at.map((o) => Math.hypot(o.y - c.y, o.z - c.z) - o.w * 1.5 - r * 1.5), 0.1);
      if (gap + rnd(0, 0.07) > room) { room = gap; best = c; }
    }
    at.push(best);
    shape.push(new THREE.Vector4(rnd(0.8, 1.1), rnd(0.55, 0.85), rnd(1, 1.75), rnd(-0.55, 0.55)));
  }
  return { at, shape };
}

/** 把断面的朝向、受光、深度一次算成贴图：之后每帧只需查一次，远看也不闪 */
export async function bakeCrumb(renderer: THREE.WebGLRenderer, face: THREE.BufferGeometry, u: Uniforms): Promise<THREE.Texture> {
  const width = 2048, height = Math.round((width * CRUMB_AREA[2]) / CRUMB_AREA[3]);
  const target = (mips: boolean) => new THREE.WebGLRenderTarget(width, height, {
    type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: mips,
    minFilter: mips ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter,
    anisotropy: mips ? Math.min(8, renderer.capabilities.getMaxAnisotropy()) : 1,
  });
  const scene = new THREE.Scene();
  const pass = async (body: string, extra: Uniforms, to: THREE.WebGLRenderTarget) => {
    const material = new THREE.ShaderMaterial({
      uniforms: { ...u, ...extra }, side: THREE.DoubleSide, depthTest: false,
      // 把断面摊平画进贴图；边缘多画一圈，缩小时不会混进黑边
      vertexShader: `${NOISE_GLSL}${CRUMB_GLSL}attribute float aR;varying vec2 vQ;varying float vR;void main(){
        vec2 mid=vec2(.40,0.);vR=aR;vQ=mid+(position.yz-mid)*(aR>.999?1.04:1.);
        gl_Position=vec4(crumbUv(vQ)*2.-1.,0.,1.);}`,
      fragmentShader: `${NOISE_GLSL}${CRUMB_GLSL}${FOAM_GLSL}uniform sampler2D uFoam;varying vec2 vQ;varying float vR;void main(){${body}}`,
    });
    const mesh = new THREE.Mesh(face, material);
    mesh.frustumCulled = false;
    scene.add(mesh);
    await drawWhenReady(renderer, scene, to);
    scene.remove(mesh);
    material.dispose();
  };
  const foam = target(false), out = target(true);
  await pass(FOAM_PASS, {}, foam);
  await pass(SHADE_PASS, { uFoam: { value: foam.texture } }, out);
  foam.dispose();
  return out.texture;
}
