import * as THREE from 'three';
import { NOISE_GLSL, type NoiseTextures } from './glsl/noise';

export interface Flour {
  group: THREE.Group;
  /** falling 空中面粉浓淡；cloud 粉雾浓淡；spread 粉雾散开；light 光的颜色；beam 光束粗细；drop 已落下的路程 */
  update(s: { falling: number; cloud: number; spread: number; light: THREE.Color; beam: number; beamLight: number; drop: number; time: number; height: number }): void;
}

const GRAINS = 6000;

/** 落下的面粉、光束、扬起的粉雾。from → to 是光束的走向 */
export function createFlour(noise: NoiseTextures, from: THREE.Vector3, to: THREE.Vector3): Flour {
  const group = new THREE.Group();
  const u = {
    uN: { value: noise.gradient }, uW: { value: noise.pores }, uTime: { value: 0 }, uDrop: { value: 0 }, uHeight: { value: 810 },
    uFalling: { value: 1 }, uCloud: { value: 0 }, uSpread: { value: 0 }, uLight: { value: new THREE.Color() }, uBeam: { value: 1 }, uBeamLight: { value: 1 },
    uFrom: { value: from }, uTo: { value: to },
  };
  const BEAM = NOISE_GLSL + /* glsl */ `
    uniform vec3 uFrom,uTo,uLight; uniform float uTime,uDrop,uHeight,uFalling,uCloud,uSpread,uBeam,uBeamLight;
    // 这一点被光束照到多少
    float lit(vec3 p){vec3 a=normalize(uTo-uFrom),v=p-uFrom;float t=dot(v,a),r=(.10+.17*t)*uBeam;return exp(-1.3*dot(v-a*t,v-a*t)/(r*r));}`;
  const additive = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: u } as const;

  // 光束本身：一片朝向镜头、沿光线方向的柔光
  const mid = from.clone().lerp(to, 0.75), length = from.distanceTo(to);
  const beam = new THREE.Mesh(new THREE.PlaneGeometry(length * 1.6, 5), new THREE.ShaderMaterial({
    ...additive,
    vertexShader: 'varying vec3 q;void main(){vec4 w=modelMatrix*vec4(position,1.);q=w.xyz;gl_Position=projectionMatrix*viewMatrix*w;}',
    fragmentShader: BEAM + /* glsl */ `varying vec3 q;void main(){
      float haze=.55+.75*fbm(vec3(q.xy*.9-vec2(0.,-uTime*.05-uDrop*.6),uTime*.04));
      float ends=smoothstep(-.1,.7,q.y)*(1.-smoothstep(2.4,3.6,q.y));
      gl_FragColor=vec4(uLight*lit(q)*haze*ends*.30*uBeamLight,1.);}`,
  }));
  {
    const x = to.clone().sub(from).normalize();
    const z = new THREE.Vector3(0, 0, 1).addScaledVector(x, -x.z).normalize();
    beam.matrixAutoUpdate = false;
    beam.matrix.makeBasis(x, new THREE.Vector3().crossVectors(z, x), z).setPosition(mid);
  }
  beam.renderOrder = 5;

  // 一粒粒落下的面粉
  let seed = 29;
  const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(Float32Array.from({ length: GRAINS * 3 }, rnd), 3));
  geo.setAttribute('aMore', new THREE.BufferAttribute(Float32Array.from({ length: GRAINS * 3 }, rnd), 3));
  const grains = new THREE.Points(geo, new THREE.ShaderMaterial({
    ...additive,
    vertexShader: BEAM + /* glsl */ `attribute vec3 aMore; varying float a;
      void main(){
        float l=fract(position.y+(uDrop+uTime*.035)*(.55+.9*aMore.x));
        bool stream=aMore.y<.78;                                    // 多数集中成一缕，其余散在四周
        float g=(position.x-.5)+(aMore.z-.5),wide=stream?.16+.75*l:2.6;
        vec3 p=vec3(g*wide,3.1*(1.-l)+.01,(position.z-.5)*(stream?.4+.9*l:3.6)+.15);
        p.xz+=.16*vec2(vn(vec3(p.y*.9,aMore.x*9.,uTime*.12)),vn(vec3(p.y*.9+5.,aMore.x*9.,uTime*.12)));
        vec4 m=viewMatrix*vec4(p,1.);
        a=(.06+1.7*lit(p))*smoothstep(0.,.08,l)*(1.-smoothstep(.97,1.,l))*(.35+.65*position.z)*uFalling;
        float size=mix(.0035,.010,aMore.z*aMore.z*aMore.z);
        float px=size*projectionMatrix[1][1]*uHeight*.5/-m.z;
        a*=min(1.,px*px/4.);                                        // 比一个像素还小就变淡，不闪
        gl_PointSize=max(px,2.); gl_Position=projectionMatrix*m;}`,
    fragmentShader: 'uniform vec3 uLight;varying float a;void main(){float r=length(gl_PointCoord-.5);gl_FragColor=vec4(uLight*(1.-smoothstep(.12,.5,r))*a,1.);}',
  }));
  grains.frustumCulled = false;
  grains.renderOrder = 6;

  // 扬起的粉雾：前后几层，最浓时把台面中央完全遮住
  const puffs = Array.from({ length: 6 }, (_, i) => {
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: { ...u, uSeed: { value: i * 4.7 } },
      vertexShader: 'varying vec2 v;varying vec3 q;void main(){v=uv*2.-1.;vec4 w=modelMatrix*vec4(position,1.);q=w.xyz;gl_Position=projectionMatrix*viewMatrix*w;}',
      fragmentShader: BEAM + /* glsl */ `varying vec2 v;varying vec3 q;uniform float uSeed;
        float soft(vec3 p){return vn(p)*.5+vn(p*2.03+7.)*.25+vn(p*4.1+3.)*.125;}     // 比 fbm 少一层，省时间
        void main(){
        vec2 c=v/mix(.45,1.,uSpread);
        if(dot(c,c)>=1.)discard;                                     // 圈外全透明，不用算
        vec3 s=vec3(c*1.25,uSeed+uTime*.05); s.y-=uSpread*.8;
        s.xy+=.20*vec2(vn(s*1.2+3.),vn(s*1.2+8.));
        float n=fbm(s)+.45*fbm(s*2.6+5.);
        float round=1.-smoothstep(.35,1.,length(c));
        float thick=mix(.75,-.85,uCloud);                            // 越浓，空隙越少
        float a=smoothstep(thick,thick+.75,n+.35*round)*smoothstep(0.,.45,round)*smoothstep(.02,.30,uCloud)*smoothstep(-.02,.08+.26*smoothstep(-.4,.5,soft(vec3(q.x*1.6,uSeed,uSpread*2.))),q.y);
        if(a<.004)discard;
        float lump=soft(s*1.6+2.)-soft((s+vec3(-.16,.18,0.))*1.6+2.);         // 朝光的一侧亮
        float shade=(.22+.55*lit(q)+.16*lit(q+vec3(-.3,.2,0.)))*mix(.68,1.45,smoothstep(-.42,.55,lump+.6*n));
        gl_FragColor=vec4(uLight*shade*.62,min(1.,a*.95));}`,
    });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
    m.renderOrder = 10 + i;
    group.add(m);
    return m;
  });
  group.add(beam, grains);

  return {
    group,
    update(s) {
      u.uTime.value = s.time;
      u.uDrop.value = s.drop;
      u.uHeight.value = s.height;
      u.uFalling.value = s.falling;
      u.uCloud.value = s.cloud;
      u.uSpread.value = s.spread;
      u.uLight.value.copy(s.light);
      u.uBeam.value = s.beam;
      u.uBeamLight.value = s.beamLight;
      beam.visible = s.beamLight > 0.01;
      geo.setDrawRange(0, Math.ceil(GRAINS * Math.min(1, s.falling * 1.5)));
      puffs.forEach((m, i) => {
        m.visible = s.cloud > 0.002;
        const w = 4.6 + 2.4 * s.spread + 0.2 * i, h = 2.7 + 1.3 * s.spread;
        m.scale.set(w, h, 1);
        m.position.set((i % 2 ? 0.16 : -0.16) * i * s.spread, h * 0.5 - 0.95 + 0.15 * s.spread, [-0.9, -0.3, 0.95, 1.2, 1.45, 1.7][i]);
      });
    },
  };
}
