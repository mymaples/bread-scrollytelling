import * as THREE from 'three';

/** vn：查表梯度噪声；vs：解析的平滑噪声（用于低频起伏）；pore：到气孔壁的距离，孔内为负，单位是格 */
export const NOISE_GLSL = /* glsl */ `
uniform highp sampler3D uN;
uniform highp sampler3D uW;
float sq(float x){return x*x;}
float vn(vec3 p){return texture(uN,p/16.+.5/128.).r;}
float pore(vec3 p){return texture(uW,p/8.+.5/96.).r;}
float h13(vec3 p){p=fract(p*.1031);p+=dot(p,p.zyx+31.32);return fract((p.x+p.y)*p.z);}
float vs(vec3 p){vec3 i=floor(p),f=fract(p);f=f*f*f*(f*(f*6.-15.)+10.);
 return mix(mix(mix(h13(i),h13(i+vec3(1,0,0)),f.x),mix(h13(i+vec3(0,1,0)),h13(i+vec3(1,1,0)),f.x),f.y),
            mix(mix(h13(i+vec3(0,0,1)),h13(i+vec3(1,0,1)),f.x),mix(h13(i+vec3(0,1,1)),h13(i+vec3(1,1,1)),f.x),f.y),f.z)*2.-1.;}
// 与 vs(vec3(x,c)) 结果相同，c 须为整数：少算六次
float vs1(float x,vec2 c){float i=floor(x),f=x-i;f=f*f*f*(f*(f*6.-15.)+10.);return mix(h13(vec3(i,c)),h13(vec3(i+1.,c)),f)*2.-1.;}
float fbm(vec3 p){return vn(p)*.5+vn(p*2.03+7.)*.25+vn(p*4.1+3.)*.125+vn(p*8.3+11.)*.0625;}
`;

export interface NoiseTextures {
  gradient: THREE.Data3DTexture;
  pores: THREE.Data3DTexture;
}

const half = THREE.DataUtils.toHalfFloat;

function makeRandom(seed: number): () => number {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

function makeTexture(data: Uint16Array<ArrayBuffer>, size: number): THREE.Data3DTexture {
  const t = new THREE.Data3DTexture(data, size, size, size);
  t.format = THREE.RedFormat;
  t.type = THREE.HalfFloatType;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping;
  t.needsUpdate = true;
  return t;
}

/** 可平铺的梯度噪声：128³，周期 16 格 */
function makeGradient(): THREE.Data3DTexture {
  const S = 128, C = 16, K = S / C;
  const rnd = makeRandom(7);
  const G = new Float32Array(C * C * C * 3);
  for (let i = 0; i < C * C * C; i++) {
    const z = rnd() * 2 - 1, a = rnd() * Math.PI * 2, q = Math.sqrt(1 - z * z);
    G.set([q * Math.cos(a), q * Math.sin(a), z], i * 3);
  }
  const fade = Array.from({ length: S }, (_, i) => {
    const f = i / K - Math.floor(i / K);
    return f * f * f * (f * (f * 6 - 15) + 10);
  });
  const dot = (x: number, y: number, z: number, a: number, b: number, c: number) => {
    const i = ((z % C) * C * C + (y % C) * C + (x % C)) * 3;
    return G[i] * a + G[i + 1] * b + G[i + 2] * c;
  };
  const mix = (p: number, q: number, k: number) => p + (q - p) * k;
  const D = new Uint16Array(S * S * S);
  let o = 0;
  for (let z = 0; z < S; z++) for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const X = Math.floor(x / K), Y = Math.floor(y / K), Z = Math.floor(z / K);
    const a = x / K - X, b = y / K - Y, c = z / K - Z, u = fade[x], v = fade[y], w = fade[z];
    const near = mix(mix(dot(X, Y, Z, a, b, c), dot(X + 1, Y, Z, a - 1, b, c), u),
      mix(dot(X, Y + 1, Z, a, b - 1, c), dot(X + 1, Y + 1, Z, a - 1, b - 1, c), u), v);
    const far = mix(mix(dot(X, Y, Z + 1, a, b, c - 1), dot(X + 1, Y, Z + 1, a - 1, b, c - 1), u),
      mix(dot(X, Y + 1, Z + 1, a, b - 1, c - 1), dot(X + 1, Y + 1, Z + 1, a - 1, b - 1, c - 1), u), v);
    D[o++] = half(Math.max(-1, Math.min(1, mix(near, far, w) * 1.7)));
  }
  return makeTexture(D, S);
}

/** 可平铺的气孔场：96³，周期 8 格。每格一个球，多数小、少数大；值为「到最近球面的距离」，球内为负 */
function makePores(): THREE.Data3DTexture {
  const S = 96, C = 8, K = S / C;
  const rnd = makeRandom(41);
  const P = new Float32Array(C * C * C * 4);
  for (let i = 0; i < C * C * C; i++) P.set([rnd(), rnd(), rnd(), 0.14 + 0.46 * rnd() ** 1.8], i * 4);
  const D = new Uint16Array(S * S * S);
  let o = 0;
  for (let z = 0; z < S; z++) for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const px = x / K, py = y / K, pz = z / K;
    const X = Math.floor(px), Y = Math.floor(py), Z = Math.floor(pz);
    let m = 1.5;
    for (let k = -1; k < 2; k++) for (let j = -1; j < 2; j++) for (let i = -1; i < 2; i++) {
      const q = (((Z + k + C) % C) * C * C + ((Y + j + C) % C) * C + ((X + i + C) % C)) * 4;
      const a = X + i + P[q] - px, b = Y + j + P[q + 1] - py, c = Z + k + P[q + 2] - pz;
      m = Math.min(m, Math.sqrt(a * a + b * b + c * c) - P[q + 3]);
    }
    D[o++] = half(m);
  }
  return makeTexture(D, S);
}

export const makeNoiseTextures = (): NoiseTextures => ({ gradient: makeGradient(), pores: makePores() });
