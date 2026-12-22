import * as THREE from 'three';
import { bakePoints } from './bake';
import { bakeCrumb, makeHoles } from './crumb';
import { CRUMB_COLOR, CRUMB_GLOW, CRUMB_GLSL, CRUMB_NORMAL, CRUMB_ROUGHNESS, FOAM_GLSL } from './glsl/crumb';
import { CRUST_COLOR, CRUST_GLSL, CRUST_NORMAL, CRUST_ROUGHNESS, LOAF_GLSL } from './glsl/loaf';
import { NOISE_GLSL, type NoiseTextures } from './glsl/noise';
import type { TearState } from './timeline';

export interface Loaf {
  group: THREE.Group;
  update(s: TearState): void;
}

type Uniforms = Record<string, THREE.IUniform>;
type Shader = THREE.WebGLProgramParametersWithUniforms;

export const FOLD = THREE.MathUtils.degToRad(52); // 每半翻开的角度
const TILT = THREE.MathUtils.degToRad(4); // 刚裂开时向外倾
export const HINGE_Z = -0.8; // 铰链在背侧
const FOOT_X = 0.8; // 倾斜时着地的位置
export const SPREAD = 0.16;

const SHAPE = NOISE_GLSL + LOAF_GLSL + CRUMB_GLSL;
const CUT = `if(uSide*(vP.x-tearX(vP.yz))<0.) discard;\n#include <clipping_planes_fragment>`;

/** 均匀的立方体球：避免极点处三角形过密 */
export function makeShellGeometry(n: number): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(2, 2, 2, n, n, n);
  const a = g.attributes.position;
  const v = new THREE.Vector3();
  const even = (x: number) => Math.tan((x * Math.PI) / 4);
  for (let i = 0; i < a.count; i++) {
    v.fromBufferAttribute(a, i);
    v.set(even(v.x), even(v.y), even(v.z)).normalize();
    a.setXYZ(i, v.x, v.y, v.z);
  }
  return g;
}

/** 只留一侧的三角形；撕口最多越过中线约 0.1，多留一点余量 */
function keepSide(whole: THREE.BufferGeometry, side: number): THREE.BufferGeometry {
  const x = whole.attributes.position, src = whole.index!, kept: number[] = [];
  for (let i = 0; i < src.count; i += 3) {
    const tri = [src.getX(i), src.getX(i + 1), src.getX(i + 2)];
    if (tri.some((k) => x.getX(k) * side > -0.16)) kept.push(...tri);
  }
  // 重排顶点，丢掉用不到的
  const order = new Map<number, number>(), pos: number[] = [];
  const index = kept.map((k) => {
    let n = order.get(k);
    if (n === undefined) {
      order.set(k, (n = order.size));
      pos.push(x.getX(k), x.getY(k), x.getZ(k));
    }
    return n;
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(index);
  return g;
}

/** 断面网格：position 先存 (半径 0..1, 角度, 0)，随后由 FACE_BODY 换算成真正的位置 */
function makeFaceGeometry(rings: number, spokes: number): THREE.BufferGeometry {
  const pos: number[] = [], index: number[] = [];
  for (let i = 0; i <= rings; i++)
    for (let j = 0; j <= spokes; j++) pos.push(i / rings, (j / spokes) * Math.PI * 2, 0);
  const w = spokes + 1;
  for (let i = 0; i < rings; i++)
    for (let j = 0; j < spokes; j++) {
      const a = i * w + j;
      index.push(a, a + w, a + 1, a + 1, a + w, a + w + 1);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(pos.length).fill(1), 3));
  g.setIndex(index);
  return g;
}

/** 形状已经算好放进 position，这里只把它传给片元 */
const passThrough = (sh: Shader, u: Uniforms, extra: string, assign: string) => {
  Object.assign(sh.uniforms, u);
  sh.vertexShader = sh.vertexShader
    .replace('#include <common>', `#include <common>\nvarying vec3 vP; attribute ${extra}; varying ${extra.replace(' a', ' v')};`)
    .replace('#include <begin_vertex>', `vec3 transformed=position; vP=position; ${assign}`);
};
const shellVertex = (sh: Shader, u: Uniforms) => passThrough(sh, u, 'vec3 aD', 'vD=aD;');
const faceVertex = (sh: Shader, u: Uniforms) => passThrough(sh, u, 'float aR', 'vR=aR;');

/** 把算好的位置（xyz）和附带的一个数（w）装回网格 */
function applyBaked(g: THREE.BufferGeometry, baked: Float32Array, name: string, itemSize: 1 | 3): void {
  const n = baked.length / 4, pos = new Float32Array(n * 3), extra = new Float32Array(n * itemSize);
  for (let i = 0; i < n; i++) {
    pos.set(baked.subarray(i * 4, i * 4 + 3), i * 3);
    if (itemSize === 1) extra[i] = baked[i * 4 + 3];
  }
  g.setAttribute(name, itemSize === 1 ? new THREE.BufferAttribute(extra, 1) : g.attributes.position);
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
}

const FACE_BODY = /* glsl */ `
  vec3 ring=vec3(0.,cos(point.y),sin(point.y));
  vec3 rim=surf(normalize(vec3(tearX(surf(ring).yz)/1.36,ring.yz)));   // 断面与外壳的交线
  vec2 mid=vec2(.40,0.); float r=point.x;
  vec2 q=mid+(rim.yz-mid)*r*.994;
  float x=tearX(q),hole=-bigHoles(vec3(x,q),r)*(1.-crustBand(q,r)); // 网格只凹下大气孔，细节在贴图里
  result=vec4(x+uSide*clamp(hole*1.3,0.,.09),q,r);`;

function makeShellMaterials(u: Uniforms) {
  const skin = new THREE.MeshPhysicalMaterial({ roughness: 0.6, specularIntensity: 0.6 });
  skin.onBeforeCompile = (sh) => {
    shellVertex(sh, u);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vD,vP;\nuniform mat3 normalMatrix;\n${SHAPE}${CRUST_GLSL}`)
      .replace('#include <clipping_planes_fragment>', CUT)
      .replace('#include <color_fragment>', CRUST_COLOR)
      .replace('#include <roughnessmap_fragment>', CRUST_ROUGHNESS)
      .replace('#include <normal_fragment_maps>', CRUST_NORMAL);
  };
  const shadow = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  shadow.onBeforeCompile = (sh) => {
    shellVertex(sh, u);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vD,vP;\n${NOISE_GLSL}${CRUMB_GLSL}`)
      .replace('#include <clipping_planes_fragment>', CUT);
  };
  return { skin, shadow };
}

function makeFaceMaterials(u: Uniforms) {
  const crumb = new THREE.MeshPhysicalMaterial({ side: THREE.DoubleSide, specularIntensity: 0.35 });
  crumb.onBeforeCompile = (sh) => {
    faceVertex(sh, u);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vP; varying float vR;\nuniform mat3 normalMatrix;\n${NOISE_GLSL}${CRUMB_GLSL}\nvec3 lin(vec3 c){return pow(c,vec3(2.2));}\nuniform sampler2D uCrumb;\nfloat gLight,gSolid;`)
      .replace('#include <color_fragment>', CRUMB_COLOR)
      .replace('#include <roughnessmap_fragment>', CRUMB_ROUGHNESS)
      .replace('#include <normal_fragment_maps>', CRUMB_NORMAL)
      .replace('#include <emissivemap_fragment>', CRUMB_GLOW);
  };
  const shadow = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide });
  shadow.onBeforeCompile = (sh) => faceVertex(sh, u);
  return { crumb, shadow };
}

/** rough：1 撕开，0 刀切 */
export async function createLoaf(renderer: THREE.WebGLRenderer, noise: NoiseTextures, rough = 1): Promise<Loaf> {
  const group = new THREE.Group();
  const shellGeo = makeShellGeometry(96);

  const holes = makeHoles();

  const makeHalf = async (side: number) => {
    // uRise / uOpen / uBake / uCrust 固定为「刚出炉」
    const u: Uniforms = {
      uN: { value: noise.gradient }, uW: { value: noise.pores },
      uRise: { value: 1 }, uOpen: { value: 1 }, uBake: { value: 0.99 }, uCrust: { value: 1 },
      uSide: { value: side }, uRough: { value: rough },
      uHoleAt: { value: holes.at }, uHoleShape: { value: holes.shape }, uCrumb: { value: null },
    };
    const shellHalf = keepSide(shellGeo, side);
    applyBaked(shellHalf, await bakePoints(renderer, shellHalf.attributes.position.array, u, SHAPE, 'result=vec4(surf(point),0.);'), 'aD', 3);
    const faceGeo = makeFaceGeometry(130, 280);
    applyBaked(faceGeo, await bakePoints(renderer, faceGeo.attributes.position.array, u, SHAPE + FOAM_GLSL, FACE_BODY), 'aR', 1);
    u.uCrumb.value = await bakeCrumb(renderer, faceGeo, { ...u, uCrumb: { value: null } });
    const shellMat = makeShellMaterials(u);
    const faceMat = makeFaceMaterials(u);
    const shell = new THREE.Mesh(shellHalf, shellMat.skin);
    shell.customDepthMaterial = shellMat.shadow;
    const face = new THREE.Mesh(faceGeo, faceMat.crumb);
    face.customDepthMaterial = faceMat.shadow;
    for (const m of [shell, face]) {
      m.castShadow = m.receiveShadow = true;
      m.renderOrder = -2; // 先画面包，被它挡住的桌面就不用算了
    }
    // 铰链（翻开） > 支点（倾斜） > 网格
    const hinge = new THREE.Group(), foot = new THREE.Group(), body = new THREE.Group();
    hinge.position.z = HINGE_Z;
    foot.position.set(side * FOOT_X, 0, 0);
    body.position.set(-side * FOOT_X, 0, -HINGE_Z);
    body.add(shell, face);
    foot.add(body);
    hinge.add(foot);
    group.add(hinge);
    return { side, hinge, foot, face };
  };
  const halves = [await makeHalf(-1), await makeHalf(1)];

  return {
    group,
    update(s) {
      group.rotation.y = -0.16 * (1 - s.open);
      for (const { side, hinge, foot, face } of halves) {
        hinge.rotation.y = side * FOLD * s.open;
        hinge.position.x = side * SPREAD * s.open;
        foot.rotation.z = -side * TILT * s.crack * (1 - s.open);
        face.visible = s.crack > 0; // 合拢时不画断面，避免从接缝处露出来
      }
    },
  };
}
