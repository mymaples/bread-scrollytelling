import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import type { Stage } from './stage';

export interface Picture {
  /** 场景先画到这里 */
  target: THREE.WebGLRenderTarget;
  /** 画布的实际像素数 */
  setSize(width: number, height: number): void;
  /** 场景用画布的几分之几来画。只换取景框，不重新分配显存，所以随时能调 */
  scale: number;
  render(stage: Stage, camera: THREE.Camera, light: number, grain: number): void;
  /** 只画一小块、不上屏：让显卡提前备好这一刻要用的东西 */
  warm(stage: Stage, camera: THREE.Camera): void;
  /** 显卡画一帧要几毫秒；浏览器不给量时是 null */
  cost: number | null;
  /** 全部准备好之后才开始计时：边计时边释放着色器，浏览器会误报 */
  timing: boolean;
}

/** 场景 → 光晕 → 一步合成到屏幕（光晕、色调、暗角、颗粒） */
export function createPicture(renderer: THREE.WebGLRenderer): Picture {
  // 字节少一半的高动态颜色格式：看不出差别，显存读写少一半。有些手机不支持，就用普通的
  const compact = renderer.extensions.has('EXT_color_buffer_float') ? { format: THREE.RGBFormat, internalFormat: 'R11F_G11F_B10F' as const } : {};
  const target = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, ...compact, samples: 4, resolveDepthBuffer: false });
  // 只借用光晕的计算，不用它自带的叠加：那一步要多画一遍全屏
  const bloom = new UnrealBloomPass(new THREE.Vector2(4, 4), 0.22, 0.7, 0.95);
  bloom.blendMaterial.visible = false;
  const nowhere = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
  const part = { value: new THREE.Vector2(1, 1) }; // 场景占了 target 的多大一块
  bloom.materialHighPassFilter.uniforms.uPart = part;
  bloom.materialHighPassFilter.uniforms.uScene = { value: target.texture };
  bloom.materialHighPassFilter.fragmentShader = bloom.materialHighPassFilter.fragmentShader
    .replace('uniform sampler2D tDiffuse;', 'uniform sampler2D uScene; uniform vec2 uPart;')
    .replace('texture2D( tDiffuse, vUv )', 'texture2D( uScene, vUv * uPart )');

  const u = {
    uScene: { value: target.texture }, uBloom: { value: bloom.renderTargetsHorizontal[0].texture }, uPart: part, toneMappingExposure: { value: 1 },
    uGrain: { value: 0 }, uLight: { value: 1 }, uEdge: { value: new THREE.Vector3() },
  };
  const quad = new FullScreenQuad(new THREE.ShaderMaterial({
    uniforms: u, depthTest: false, depthWrite: false, toneMapped: false,
    vertexShader: 'varying vec2 v;void main(){v=uv;gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader: /* glsl */ `#include <tonemapping_pars_fragment>
      uniform sampler2D uScene,uBloom;uniform float uGrain,uLight;uniform vec2 uPart;uniform vec3 uEdge;varying vec2 v;void main(){
      vec3 c=texture2D(uScene,min(v*uPart,uPart-.5/vec2(textureSize(uScene,0)))).rgb+texture2D(uBloom,v).rgb;
      c=sRGBTransferOETF(vec4(ACESFilmicToneMapping(c),1.)).rgb;
      c*=1.-smoothstep(uEdge.x,uEdge.y,length(v-.5))*uEdge.z;
      float g=fract(sin(dot(gl_FragCoord.xy+uGrain,vec2(12.9898,78.233)))*43758.5453)-.5;gl_FragColor=vec4((c+g*.02)*uLight,1.);}`,
  }));

  const gl = renderer.getContext() as WebGL2RenderingContext, timer = gl.getExtension('EXT_disjoint_timer_query_webgl2');
  const waiting: WebGLQuery[] = [];
  const readTimer = () => {
    while (waiting.length && gl.getQueryParameter(waiting[0], gl.QUERY_RESULT_AVAILABLE)) {
      const q = waiting.shift()!, ms = gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6;
      gl.deleteQuery(q);
      if (!gl.getParameter(timer.GPU_DISJOINT_EXT) && ms > 0) picture.cost = picture.cost === null ? ms : picture.cost + (ms - picture.cost) * 0.3;
    }
  };

  const picture: Picture = {
    target,
    scale: 1,
    cost: null,
    timing: false,
    warm(stage, camera) {
      target.viewport.set(0, 0, 8, 8);
      renderer.setRenderTarget(target);
      renderer.render(stage.scene, camera);
      renderer.setRenderTarget(null);
    },
    setSize(width, height) {
      target.setSize(width, height);
      bloom.setSize(width / 2, height / 2); // 光晕本来就是糊的，半分辨率足够
    },
    render(stage, camera, light, grain) {
      const query = timer && picture.timing && waiting.length < 4 ? gl.createQuery() : null;
      if (timer) readTimer();
      if (query) gl.beginQuery(timer.TIME_ELAPSED_EXT, query);
      const w = Math.round(target.width * picture.scale), h = Math.round(target.height * picture.scale);
      part.value.set(w / target.width, h / target.height);
      target.viewport.set(0, 0, w, h);
      target.scissor.set(0, 0, w, h);
      target.scissorTest = w < target.width;
      renderer.setRenderTarget(target);
      renderer.render(stage.scene, camera);
      Object.assign(bloom, stage.bloom);
      bloom.render(renderer, nowhere, nowhere, 0, false);
      u.uGrain.value = grain;
      u.uLight.value = light;
      u.uEdge.value.set(stage.vignette.from, stage.vignette.to, stage.vignette.amount);
      renderer.setRenderTarget(null);
      quad.render(renderer);
      if (query) {
        gl.endQuery(timer.TIME_ELAPSED_EXT);
        waiting.push(query);
      }
    },
  };
  return picture;
}
