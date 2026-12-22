import * as THREE from 'three';
import { FOLD, HINGE_Z, SPREAD } from './loaf';
import { NOISE_GLSL, type NoiseTextures } from './glsl/noise';
import { ramp } from './timeline';

export interface Table {
  group: THREE.Group;
  sun: THREE.SpotLight;
  environment: THREE.Scene;
  set(m: Mood): void;
}

/** 木台此刻的光线与台面 */
export interface Mood {
  sun: THREE.Color;
  power: number;
  angle: number; // 光束张角
  fill: number; // 前侧补光
  window: THREE.Color; // 远处窗户的颜色，含亮度
  wall: number; // 墙面亮度
  glow: number; // 窗边的光晕
  fold: number; // 两半面包翻开的程度
  flour: number; // 台面撒粉，1 = 撒满
  base: number; // 面包压住台面处的暗影，0 = 没有面包
  size: number; // 面包大小
  panes?: number; // 阳光里窗格影子的深浅，只在建木台时要了窗格才有效
  day?: number; // 天亮的程度：墙变暖，窗户变清楚，桌子远端融进晨雾
}

/** 晨雾的颜色：墙脚和桌子远端都化进它，交界处就不生硬 */
const HAZE = 'vec3(.43,.245,.125)';

function makeWood(noise: NoiseTextures, u: Record<'uFold' | 'uFlour' | 'uBase' | 'uSize' | 'uDay', THREE.IUniform<number>>): THREE.Mesh {
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.7 });
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uN: { value: noise.gradient }, uW: { value: noise.pores }, ...u });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vT;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvT=vec2(position.x,-position.y);');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec2 vT; uniform float uFold,uFlour,uBase,uSize,uDay; float gDust;\n${NOISE_GLSL}
        // 面包压住的地方有多暗：跟着两半一起转
        float under(vec2 p,float side){
          float a=side*${FOLD.toFixed(4)}*uFold,c=cos(a),s=sin(a);
          p-=vec2(side*${SPREAD.toFixed(3)}*uFold,${HINGE_Z.toFixed(3)});
          p=vec2(p.x*c-p.y*s,p.x*s+p.y*c+(${HINGE_Z.toFixed(3)}))/uSize;
          return (1.-smoothstep(.62,1.16,length(p*vec2(.62,.86))))*(1.-smoothstep(.02,.30,-side*p.x));}`)
      .replace('#include <color_fragment>', /* glsl */ `
        float far=smoothstep(1.5,4.5,-vT.y);                       // 远处虚化
        float board=vT.y/.92+.35, id=floor(board), f=fract(board);
        vec2 g=vec2(vT.x*.55+id*7.3,vT.y);
        float wave=fbm(vec3(g*vec2(.9,3.2),id));
        float grain=fbm(vec3(g.x*1.6,g.y*26.+wave*7.,id*3.)),fine=vn(vec3(g.x*5.,g.y*95.,id));
        vec3 c=mix(vec3(.060,.034,.020),vec3(.155,.092,.052),clamp(.5+1.1*grain*(1.-.6*far)+.35*wave+.10*fine*(1.-far),0.,1.));
        c*=mix(.82,1.12,h13(vec3(id,4.,1.)));
        float gap=min(f,1.-f)*.92; c*=mix(.22,1.,smoothstep(.004,.018+.10*far,gap));
        float r=length(vT*vec2(.55,.85)-vec2(.05,.10));
        float patchy=(1.-smoothstep(.7,2.1,r+.9*fbm(vec3(vT*1.4,8.))));
        gDust=patchy*smoothstep(mix(.80,-.05,uFlour),mix(1.15,.70,uFlour),.45*vn(vec3(vT*31.,1.))+.75*vn(vec3(vT*83.,3.))+.9*fbm(vec3(vT*3.5,2.)));
        c=mix(c,vec3(.66,.61,.53),gDust*.42*(1.-far));
        // 面包底下的接触阴影
        c*=1.-.90*uBase*max(under(vT,1.),under(vT,-1.));
        c*=mix(1.,.35,smoothstep(3.2,5.3,-vT.y));
        diffuseColor.rgb=c;`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=mix(.58,.95,gDust);')
      .replace('#include <opaque_fragment>', `outgoingLight=mix(outgoingLight,${HAZE},uDay*smoothstep(.8,5.3,-vT.y));\n#include <opaque_fragment>`);
  };
  const wood = new THREE.Mesh(new THREE.PlaneGeometry(24, 20).translate(0, -3.5, 0), mat); // 往前多铺一截，竖屏拉远时看不到桌沿
  wood.rotation.x = -Math.PI / 2;
  wood.position.z = 1.2;
  wood.receiveShadow = true;
  wood.renderOrder = -1;
  return wood;
}

/** 虚化的暗室：左后方一扇窗 */
function makeRoom(uDay: THREE.IUniform<number>): THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> {
  const mat = new THREE.ShaderMaterial({
    depthWrite: false,
    uniforms: { uSun: { value: new THREE.Color() }, uWindow: { value: new THREE.Color() }, uWall: { value: 1 }, uGlow: { value: 1 }, uDay },
    vertexShader: 'varying vec2 v;void main(){v=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: /* glsl */ `varying vec2 v;uniform vec3 uSun,uWindow;uniform float uWall,uGlow,uDay;
      float box(vec2 p,vec2 c,vec2 b,float s){vec2 d=abs(p-c)-b;return 1.-smoothstep(-s,s,length(max(d,0.))+min(max(d.x,d.y),0.));}
      void main(){vec2 p=(v-.5)*vec2(30.,16.);
        vec3 c=mix(vec3(.012,.013,.018),vec3(.040,.034,.030),smoothstep(-6.,6.,p.y))*uWall;
        c=mix(c,mix(${HAZE},vec3(.20,.112,.060),smoothstep(-2.2,3.6,p.y)),uDay);
        float w=0.;for(int i=0;i<2;i++)for(int j=0;j<2;j++)w+=box(p,vec2(-5.1+float(i)*2.2,-2.1+float(j)*2.5),vec2(.86,1.05),mix(.85,.30,uDay));
        c+=uWindow*w;
        c+=uSun*.09*exp(-length((p-vec2(-4.,-1.))*vec2(.22,.28)))*uGlow;
        gl_FragColor=vec4(c,1.);}`,
  });
  const room = new THREE.Mesh(new THREE.PlaneGeometry(30, 16), mat);
  room.position.set(0, 2.4, -8);
  return room;
}

function makeEnvironment(): THREE.Scene {
  const s = new THREE.Scene();
  s.background = new THREE.Color(0x0b0a0b);
  const panel = (color: number, k: number, at: [number, number, number], w: number, h: number) => {
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(k), side: THREE.DoubleSide }),
    );
    m.position.set(...at);
    m.lookAt(0, 0, 0);
    s.add(m);
  };
  panel(0xeaf0ff, 9, [-5, 3, -3], 4, 4); // 窗
  panel(0xffe6cb, 4.5, [4, 3, 5], 5, 4); // 前侧暖光
  panel(0xffe2c0, 1.6, [-3, 2, 6], 5, 3);
  return s;
}

/** 阳光穿过窗格的明暗。amount 越小越淡，0 等于没有 */
function makePanes(): { map: THREE.DataTexture; set(amount: number): void } {
  const n = 128, px = new Uint8Array(n * n * 4), shade = new Float32Array(n * n);
  const bar = (x: number, count: number) => { // 离最近一根窗棂有多远
    const t = (x - 0.5) * count;
    return ramp(0.03, 0.13, Math.abs(t - Math.round(t)));
  };
  for (let i = 0; i < n * n; i++) {
    const x = ((i % n) + 0.5) / n, y = (Math.floor(i / n) + 0.5) / n;
    shade[i] = bar(x, 4.4) * bar(y, 3.6);
  }
  const map = new THREE.DataTexture(px, n, n);
  map.minFilter = map.magFilter = THREE.LinearFilter;
  let now = -1;
  return {
    map,
    set(amount) {
      if (amount === now) return;
      now = amount;
      for (let i = 0; i < n * n; i++) px.fill(Math.round(255 * (1 - amount * (1 - shade[i]))), i * 4, i * 4 + 4);
      map.needsUpdate = true;
    },
  };
}

export function createTable(noise: NoiseTextures, withPanes = false): Table {
  const group = new THREE.Group();
  const u = { uFold: { value: 0 }, uFlour: { value: 1 }, uBase: { value: 1 }, uSize: { value: 1 }, uDay: { value: 0 } };
  const room = makeRoom(u.uDay);
  const sun = new THREE.SpotLight(0xffffff, 120, 16, 0.5, 0.8, 2);
  sun.position.set(-4.2, 3.5, -1.1);
  sun.target.position.set(0, 0.3, 0);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.02;
  sun.shadow.radius = 6;
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 12;
  const panes = withPanes ? makePanes() : null;
  const fill = new THREE.SpotLight(0xffe3c6, 36, 14, 0.6, 1, 2);
  fill.position.set(2.4, 3, 4.6);
  fill.target.position.set(0, 0.4, 0);
  group.add(makeWood(noise, u), room, sun, sun.target, fill, fill.target);
  return {
    group,
    sun,
    environment: makeEnvironment(),
    set(m) {
      u.uFold.value = m.fold;
      u.uFlour.value = m.flour;
      u.uBase.value = m.base;
      u.uSize.value = m.size;
      u.uDay.value = m.day ?? 0;
      sun.color.copy(m.sun);
      sun.intensity = m.power;
      sun.angle = m.angle;
      fill.intensity = m.fill;
      if (panes) {
        panes.set(m.panes ?? 0);
        sun.map = m.panes ? panes.map : null; // 每帧多花约 2 毫秒，用不上时不开
      }
      const r = room.material.uniforms;
      r.uSun.value.copy(m.sun);
      r.uWindow.value.copy(m.window);
      r.uWall.value = m.wall;
      r.uGlow.value = m.glow;
    },
  };
}
