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

const SLICE = 16; // 连续算几毫秒就歇一下。每算完一层才看一次时间，慢设备上会超出一点。再短的话歇得太勤，第一幕会晚

/** 让浏览器先画一帧、响应操作，再接着算。不用 setTimeout：连着用时每次至少等 4 毫秒，加起来第一幕会晚很多 */
const breathe = () => new Promise<void>((done) => {
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = () => { port1.close(); done(); };
  port2.postMessage(0);
});

/** 逐点算出一张三维贴图，row 给出一行的算法。整张要算上百毫秒，所以分批算，中间不卡住页面 */
async function makeTexture(size: number, row: (y: number, z: number) => (x: number) => number): Promise<THREE.Data3DTexture> {
  const data = new Uint16Array(size * size * size);
  let o = 0, since = -Infinity; // 一开始就先歇一下：不和前面的步骤连成一次长卡顿
  for (let z = 0; z < size; z++) {
    if (performance.now() - since > SLICE) {
      await breathe();
      since = performance.now();
    }
    for (let y = 0; y < size; y++) {
      const value = row(y, z);
      for (let x = 0; x < size; x++) data[o++] = half(value(x));
    }
  }
  const t = new THREE.Data3DTexture(data, size, size, size);
  t.format = THREE.RedFormat;
  t.type = THREE.HalfFloatType;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping;
  t.needsUpdate = true;
  return t;
}

// 下面两张的数据已经定稿：加减的先后也不能换，换了末位会变（tests/noise.test.ts 会查）

/** 可平铺的梯度噪声：128³，周期 16 格 */
function makeGradient(): Promise<THREE.Data3DTexture> {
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
  const dot = (i: number, a: number, b: number, c: number) => G[i] * a + G[i + 1] * b + G[i + 2] * c;
  const mix = (p: number, q: number, k: number) => p + (q - p) * k;
  return makeTexture(S, (y, z) => {
    const Y = Math.floor(y / K), Z = Math.floor(z / K);
    const b = y / K - Y, c = z / K - Z, v = fade[y], w = fade[z];
    const edge = (j: number, k: number) => (((Z + k) % C) * C + ((Y + j) % C)) * C * 3; // 这一行周围的四条棱，各从 G 的哪里开始
    const e00 = edge(0, 0), e10 = edge(1, 0), e01 = edge(0, 1), e11 = edge(1, 1);
    return (x) => {
      const X = Math.floor(x / K), a = x / K - X, u = fade[x], l = X * 3, r = ((X + 1) % C) * 3;
      const near = mix(mix(dot(e00 + l, a, b, c), dot(e00 + r, a - 1, b, c), u),
        mix(dot(e10 + l, a, b - 1, c), dot(e10 + r, a - 1, b - 1, c), u), v);
      const far = mix(mix(dot(e01 + l, a, b, c - 1), dot(e01 + r, a - 1, b, c - 1), u),
        mix(dot(e11 + l, a, b - 1, c - 1), dot(e11 + r, a - 1, b - 1, c - 1), u), v);
      return Math.max(-1, Math.min(1, mix(near, far, w) * 1.7));
    };
  });
}

/** 可平铺的气孔场：96³，周期 8 格。每格一个球，多数小、少数大；值为「到最近球面的距离」，球内为负 */
function makePores(): Promise<THREE.Data3DTexture> {
  const S = 96, C = 8, K = S / C, NEAR = 27 * 4;
  const rnd = makeRandom(41);
  const P = new Float32Array(C * C * C * 4);
  for (let i = 0; i < C * C * C; i++) P.set([rnd(), rnd(), rnd(), 0.14 + 0.46 * rnd() ** 1.8], i * 4);
  const B = new Float64Array(C * NEAR); // 这一行每格周围的 27 个球：球心的 x、到这一行的 y 和 z 距离的平方、半径
  return makeTexture(S, (y, z) => {
    const py = y / K, pz = z / K, Y = Math.floor(py), Z = Math.floor(pz);
    let n = 0;
    for (let X = 0; X < C; X++) for (let k = -1; k < 2; k++) for (let j = -1; j < 2; j++) for (let i = -1; i < 2; i++) {
      const q = (((Z + k + C) % C) * C * C + ((Y + j + C) % C) * C + ((X + i + C) % C)) * 4;
      const b = Y + j + P[q + 1] - py, c = Z + k + P[q + 2] - pz;
      B[n++] = X + i + P[q];
      B[n++] = b * b;
      B[n++] = c * c;
      B[n++] = P[q + 3];
    }
    return (x) => {
      const px = x / K, from = Math.floor(px) * NEAR;
      let m = 1.5;
      for (let q = from; q < from + NEAR; q += 4) {
        const a = B[q] - px;
        m = Math.min(m, Math.sqrt(a * a + B[q + 1] + B[q + 2]) - B[q + 3]);
      }
      return m;
    };
  });
}

export const makeNoiseTextures = async (): Promise<NoiseTextures> => ({ gradient: await makeGradient(), pores: await makePores() });
