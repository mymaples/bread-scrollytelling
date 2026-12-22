import * as THREE from 'three';

const WIDTH = 256;

/** 准备途中每等一次就问一声：显卡中断了，或者已经改用静态图，就到此为止 */
export function stopIfLost(renderer: THREE.WebGLRenderer): void {
  if (renderer.getContext().isContextLost()) throw new Error('显卡已中断');
}

/** 等显卡在后台编译好着色器再画，期间页面照常响应 */
export async function compileFor(
  renderer: THREE.WebGLRenderer, scene: THREE.Object3D, camera: THREE.Camera, target: THREE.WebGLRenderTarget,
): Promise<void> {
  renderer.setRenderTarget(target); // 着色器的输出格式取决于画到哪里
  const compiled = renderer.compileAsync(scene, camera);
  renderer.setRenderTarget(null);
  await compiled;
  stopIfLost(renderer);
}

export async function drawWhenReady(renderer: THREE.WebGLRenderer, scene: THREE.Scene, target: THREE.WebGLRenderTarget): Promise<void> {
  const camera = new THREE.Camera();
  await compileFor(renderer, scene, camera, target);
  renderer.setRenderTarget(target);
  renderer.render(scene, camera);
  renderer.setRenderTarget(null);
}

/** 只算一次的情形 */
export async function bakePoints(
  renderer: THREE.WebGLRenderer, points: ArrayLike<number>, uniforms: Record<string, THREE.IUniform>,
  library: string, body: string,
): Promise<Float32Array> {
  return (await bakeFrames(renderer, points, uniforms, library, body, [() => {}]))[0];
}

/**
 * 用显卡把一批点一次算好再读回来，之后每帧不必重算形状。
 * frames 里每一项先改好参数，再算一遍，各得一份结果。
 * body 是 GLSL：可用 `vec3 point`，需给 `vec4 result` 赋值。返回每点 4 个数。
 */
export async function bakeFrames(
  renderer: THREE.WebGLRenderer, points: ArrayLike<number>, uniforms: Record<string, THREE.IUniform>,
  library: string, body: string, frames: (() => void)[],
): Promise<Float32Array[]> {
  const count = points.length / 3, height = Math.ceil(count / WIDTH);
  const input = new Float32Array(WIDTH * height * 4);
  for (let i = 0; i < count; i++) for (let k = 0; k < 3; k++) input[i * 4 + k] = points[i * 3 + k];
  const source = new THREE.DataTexture(input, WIDTH, height, THREE.RGBAFormat, THREE.FloatType);
  source.needsUpdate = true;

  // 部分手机不能渲染到全精度浮点，退到半精度
  const full = renderer.extensions.has('EXT_color_buffer_float');
  const target = new THREE.WebGLRenderTarget(WIDTH, height, {
    type: full ? THREE.FloatType : THREE.HalfFloatType, depthBuffer: false,
    minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
  });
  const material = new THREE.ShaderMaterial({
    uniforms: { ...uniforms, uPoints: { value: source } }, depthTest: false,
    vertexShader: 'void main(){gl_Position=vec4(position.xy*2.,0.,1.);}',
    fragmentShader: `uniform highp sampler2D uPoints;\n${library}\nvoid main(){
      vec3 point=texelFetch(uPoints,ivec2(gl_FragCoord.xy),0).xyz; vec4 result;
      ${body}
      gl_FragColor=result;}`,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material);
  quad.frustumCulled = false;
  const scene = new THREE.Scene();
  scene.add(quad);
  const camera = new THREE.Camera();
  await compileFor(renderer, scene, camera, target);
  const results: Float32Array[] = [];
  for (const prepare of frames) {
    prepare();
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    let out: Float32Array;
    if (full) {
      out = new Float32Array(WIDTH * height * 4);
      await renderer.readRenderTargetPixelsAsync(target, 0, 0, WIDTH, height, out);
    } else {
      const raw = new Uint16Array(WIDTH * height * 4);
      await renderer.readRenderTargetPixelsAsync(target, 0, 0, WIDTH, height, raw);
      out = Float32Array.from(raw, THREE.DataUtils.fromHalfFloat);
    }
    stopIfLost(renderer);
    const baked = out.slice(0, count * 4);
    // 读取失败时 three 只打印错误，得到的全是 0
    if (!baked.some((v) => v !== 0) || !baked.every(Number.isFinite)) throw new Error('面包形状计算失败');
    results.push(baked);
  }
  for (const d of [source, target, material, quad.geometry]) d.dispose();
  return results;
}
