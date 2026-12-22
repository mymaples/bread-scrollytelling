import type * as THREE from 'three';

/** 镜头：从哪里看、看向哪里 */
export interface Shot {
  eye: THREE.Vector3;
  look: THREE.Vector3;
}

/** 一幕。只认本幕进度 p（0..1），不知道别的幕 */
export interface Stage {
  scene: THREE.Scene;
  shadowLight: THREE.SpotLight;
  bloom: { strength: number; radius: number; threshold: number };
  vignette: { from: number; to: number; amount: number };
  /** 返回全黑程度：1 = 全黑 */
  update(p: number, time: number): number;
  aim(p: number, aspect: number, fov: number, shot: Shot): void;
}

/** 退到画面左右能装下 halfWidth 的距离 */
export function fitWidth(shot: Shot, halfWidth: number, aspect: number, fov: number): void {
  const d = halfWidth / (aspect * Math.tan((fov * Math.PI) / 360));
  shot.eye.sub(shot.look);
  shot.eye.setLength(Math.max(shot.eye.length(), d)).add(shot.look);
}
