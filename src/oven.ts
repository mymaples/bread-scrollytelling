import * as THREE from 'three';
import { createDough } from './dough';
import { NOISE_GLSL, type NoiseTextures } from './glsl/noise';
import { fitWidth, type Stage } from './stage';
import { ovenShape, ovenState, ramp } from './timeline';

type Uniforms = Record<string, THREE.IUniform>;

interface Brick {
  across: number;
  rows: number;
  floor?: boolean; // 炉底：砖缝更浅，撒着面粉
  inside?: boolean; // 只看里侧
}

function makeBrick(u: Uniforms, { across, rows, floor, inside }: Brick): THREE.Material {
  const m = new THREE.MeshStandardMaterial({ side: inside ? THREE.BackSide : THREE.FrontSide, roughness: 0.92 });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vB;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvB=uv;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec2 vB;\n${NOISE_GLSL}`)
      .replace('#include <color_fragment>', /* glsl */ `
        vec2 q=vB*vec2(${across.toFixed(1)},${rows.toFixed(1)}); q.x+=.5*mod(floor(q.y),2.);
        vec2 id=floor(q),f=fract(q),e=min(f,1.-f)*vec2(1.,.55);
        float n=fbm(vec3(vB*38.,1.)),m=smoothstep(-.02,${floor ? '.05' : '.16'},min(e.x,e.y)+n*.03);
        vec3 c=mix(vec3(.12,.075,.05),vec3(.20,.125,.08),h13(vec3(id,2.)))*(.8+.9*n);
        c*=mix(${floor ? '.45' : '.55'},1.,m);
        ${floor ? /* glsl */ `vec2 g=(vB-.5)*14.; float r=length(g*vec2(.62,.9));
        float fl=(1.-smoothstep(.75,1.9,r+.8*fbm(vec3(g*1.6,4.))))*smoothstep(-.15,.75,.6*vn(vec3(g*19.,1.))+.7*vn(vec3(g*47.,3.))+fbm(vec3(g*4.,2.)));
        c=mix(c,vec3(.62,.53,.41),fl*.5); c*=mix(.12,1.,smoothstep(.62,1.25,r));` : ''}
        diffuseColor.rgb=c;`);
  };
  m.customProgramCacheKey = () => `brick${across}-${rows}`;
  return m;
}

function makeWalls(u: Uniforms): THREE.Mesh[] {
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(14, 14), makeBrick(u, { across: 7, rows: 9, floor: true }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  const vault = new THREE.Mesh(
    new THREE.CylinderGeometry(3.6, 3.6, 12, 64, 1, true, -Math.PI / 2, Math.PI), makeBrick(u, { across: 30, rows: 14, inside: true }));
  vault.rotation.x = -Math.PI / 2;
  vault.scale.z = 0.78;
  vault.position.z = 1;
  const back = new THREE.Mesh(new THREE.PlaneGeometry(9, 5), makeBrick(u, { across: 13, rows: 15 }));
  back.position.set(0, 2, -4.2);
  return [floor, vault, back];
}

const glowing = (u: Uniforms, vertexShader: string, fragmentShader: string) =>
  new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: u, vertexShader, fragmentShader });

function makeFlames(u: Uniforms): THREE.Mesh {
  const flames = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 2.3), glowing(u,
    'varying vec2 v;void main(){v=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    NOISE_GLSL + /* glsl */ `varying vec2 v;uniform float uTime,uFire;void main(){
      vec2 p=vec2((v.x-.5)*5.,v.y*2.6); float t=uTime;
      float n=fbm(vec3(p.x*1.7+.25*vn(vec3(p*1.5,t)),p.y*1.1-t*1.5,t*.35))*1.5;
      float body=1.-abs(v.x-.5)*2.,top=(.40+.5*fbm(vec3(p.x*1.1,t*.5,8.)))*smoothstep(0.,.45,body)*mix(.35,1.,min(1.,uFire));
      float f=smoothstep(0.,.42,top*1.25-v.y+n*.26)*smoothstep(0.,.05,v.y+.03);
      float core=smoothstep(.25,1.,f)*(1.-smoothstep(.0,.55,v.y));
      vec3 c=mix(vec3(1.,.17,.02),vec3(1.,.55,.13),core);
      gl_FragColor=vec4(c*f*(.9+2.2*core)*uFire*smoothstep(0.,.3,body),1.);}`));
  flames.position.set(-1.35, 1.12, -3.5);
  return flames;
}

function makeRandom(seed: number): () => number {
  let s = seed;
  return () => (s = (s * 48271) % 2147483647) / 2147483647;
}

const COALS = 90;
function makeCoals(u: Uniforms): THREE.InstancedMesh {
  const mat = new THREE.ShaderMaterial({
    uniforms: u,
    vertexShader: NOISE_GLSL + /* glsl */ `varying vec3 q,nn;varying float h;void main(){
      vec3 o=instanceMatrix[3].xyz;q=position+o*3.;
      vec3 p=position*(1.+.30*vn(position*1.6+o*5.)+.10*vn(position*5.+o));
      vec4 m=instanceMatrix*vec4(p,1.);h=m.y;nn=normalize(mat3(instanceMatrix)*position);
      gl_Position=projectionMatrix*modelViewMatrix*m;}`,
    fragmentShader: NOISE_GLSL + /* glsl */ `varying vec3 q,nn;varying float h;uniform float uTime,uFire;void main(){
      float n=fbm(q*1.8+vec3(0,uTime*.04,0)),cr=1.-smoothstep(0.,.55,abs(vn(q*1.1)));
      float g=clamp((1.-smoothstep(0.,.45,h))*.62+cr*.30+n*.7-.12+.10*sin(uTime*.8+q.x*2.),0.,1.);
      vec3 c=mix(vec3(.030,.013,.009)*(1.+1.5*max(nn.y,0.)),vec3(1.05,.13,.015),smoothstep(.10,.85,g));
      c=mix(c,vec3(2.0,.55,.10),smoothstep(.65,1.1,g));
      gl_FragColor=vec4(c*uFire,1.);}`,
  });
  const coals = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 5), mat, COALS);
  const o = new THREE.Object3D(), rnd = makeRandom(3);
  for (let i = 0; i < COALS; i++) {
    const a = rnd() * Math.PI * 2, q = Math.sqrt(rnd());
    o.position.set(-1.5 + Math.cos(a) * q * 1.75, 0.1 + (1 - q) * 0.26 * rnd(), -3.35 + Math.sin(a) * q * 0.55);
    o.rotation.set(rnd() * 6, rnd() * 6, rnd() * 6);
    const z = 0.09 + 0.11 * rnd();
    o.scale.set(z * 1.5, z, z);
    o.updateMatrix();
    coals.setMatrixAt(i, o.matrix);
  }
  coals.frustumCulled = false;
  return coals;
}

const EMBERS = 70;
function makeEmbers(u: Uniforms): THREE.Points {
  const rnd = makeRandom(19), geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(Float32Array.from({ length: EMBERS * 3 }, rnd), 3));
  const embers = new THREE.Points(geo, glowing(u,
    /* glsl */ `uniform float uTime,uFire;varying float a;void main(){
      float l=fract(position.y+uTime*(.05+.07*position.z));
      vec3 p=vec3(-3.2+position.x*4.+.25*sin(uTime*.8+position.z*40.),.15+l*2.8,-3.3+position.z*3.);
      a=sin(l*3.1416)*(.35+.65*fract(position.x*37.))*uFire;
      vec4 m=modelViewMatrix*vec4(p,1.);gl_PointSize=(6.+10.*fract(position.z*13.))/-m.z*2.;gl_Position=projectionMatrix*m;}`,
    'varying float a;void main(){float r=length(gl_PointCoord-.5);gl_FragColor=vec4(vec3(2.2,.7,.15)*(1.-smoothstep(0.,.5,r))*a,1.);}'));
  embers.frustumCulled = false;
  return embers;
}

/** 环境反射：暗炉膛里几块暖光 */
function makeEnvironment(): THREE.Scene {
  const s = new THREE.Scene();
  s.background = new THREE.Color(0x0d0604);
  const panel = (color: number, k: number, at: [number, number, number], w: number, h: number) => {
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(k), side: THREE.DoubleSide }));
    m.position.set(...at);
    m.lookAt(0, 0, 0);
    s.add(m);
  };
  panel(0xffd9ac, 7, [3, 5, 3], 3, 2);
  panel(0xff6a20, 9, [-4, 1.2, -4], 5, 2);
  panel(0xffb070, 1.5, [0, 2, 7], 9, 3);
  return s;
}

const path = new THREE.CatmullRomCurve3([[0.3, 1.75, 5.7], [0.8, 1.75, 5], [0.3, 2.05, 4.5], [-0.55, 2.15, 3.75]].map((a) => new THREE.Vector3(...a)));
const gaze = new THREE.CatmullRomCurve3([[-0.5, 0.55, 0], [-0.5, 0.52, 0], [-0.48, 0.48, 0], [-0.42, 0.46, 0.05]].map((a) => new THREE.Vector3(...a)));

/** 「进炉」：炉膛里鼓起、张开、上色 */
export async function createOven(renderer: THREE.WebGLRenderer, noise: NoiseTextures, calm: boolean): Promise<Stage> {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x070302);
  const uTime = { value: 0 }, uFire = { value: 1 };
  const u: Uniforms = { uN: { value: noise.gradient }, uW: { value: noise.pores }, uTime, uFire };
  const through = new THREE.Color();
  const dough = await createDough(renderer, noise, {
    keys: [0.06, 0.16, 0.26, 0.36, 0.46, 0.56, 0.66, 0.76, 0.86],
    shapeAt: (at) => ({ ...ovenShape(at), slack: 0, uncut: 0 }),
    through, from: new THREE.Vector3(-2.1, 0.5, -2.2),
  });

  const key = new THREE.SpotLight(0xffe9cf, 46, 14, 0.62, 0.95, 2);
  key.position.set(2.9, 3.6, 1.5);
  key.target.position.set(0, 0.3, 0);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.bias = -0.0006;
  key.shadow.normalBias = 0.02;
  key.shadow.radius = 7;
  key.shadow.camera.near = 1;
  key.shadow.camera.far = 12;
  const fire = new THREE.PointLight(0xff6a1c, 20, 12, 2);
  fire.position.set(-2.1, 1, -2.2);
  const side = new THREE.PointLight(0xffa262, 7, 9, 2);
  side.position.set(-2.6, 1.3, 2.6);
  scene.add(dough.mesh, ...makeWalls(u), makeFlames(u), makeCoals(u), makeEmbers(u), key, key.target, fire, side);

  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(makeEnvironment(), 0.03).texture;
  scene.environmentIntensity = 0.42;
  pmrem.dispose();

  return {
    scene,
    shadowLight: key,
    bloom: { strength: 0.38, radius: 0.75, threshold: 0.92 },
    vignette: { from: 0.25, to: 0.85, amount: 0.75 },
    update(p, time) {
      const s = ovenState(p);
      const t = calm ? 3 : time;
      const flicker = calm ? 1 : 1 + 0.1 * Math.sin(t * 7.3) + 0.07 * Math.sin(t * 13.1 + 1) + 0.05 * Math.sin(t * 23.7);
      dough.update(s.path, s.bake);
      uTime.value = t;
      uFire.value = flicker * s.fire;
      through.setRGB(1, 0.5, 0.22).multiplyScalar(uFire.value);
      fire.intensity = (20 - 6 * ramp(0.5, 1, s.path)) * flicker * s.fire;
      side.intensity = 7 * flicker * s.fire;
      key.intensity = 30 + 48 * ramp(0.3, 0.95, s.path); // 生面团浅，光要收着，免得发白
      return s.dark;
    },
    aim(p, aspect, fov, shot) {
      const { path: at } = ovenState(p);
      path.getPoint(at, shot.eye);
      gaze.getPoint(at, shot.look);
      if (aspect < 1.2) {
        shot.look.x = 0;
        fitWidth(shot, 1.62 - 0.17 * at, aspect, fov);
        shot.eye.y -= 0.45; // 竖屏：面包放在上半屏
        shot.look.y -= 0.45;
      } else {
        const wide = ramp(1.2, 1.75, aspect); // 宽屏时面包偏右，给文字让位；越方越居中，改为上移
        shot.look.x *= wide;
        fitWidth(shot, 1.72, aspect, fov);
        shot.eye.y -= 0.2 * (1 - wide);
        shot.look.y -= 0.2 * (1 - wide);
      }
    },
  };
}
