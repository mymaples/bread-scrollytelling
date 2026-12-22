import * as THREE from 'three';
import type { NoiseTextures } from './glsl/noise';
import { createLoaf } from './loaf';
import { fitWidth, type Shot, type Stage } from './stage';
import { createSteam } from './steam';
import { createTable, type Mood } from './table';
import { dawnState, ramp, tearState, type DawnState } from './timeline';

const COLD = new THREE.Color(0xe9efff);
const WARM = new THREE.Color(0xfff0d8);
const WINDOW_COLD = new THREE.Color().setRGB(0.62, 0.78, 1);
const WINDOW_WARM = new THREE.Color().setRGB(1, 0.9, 0.74);

const DAYLIGHT = new THREE.Color(0xffe2b8);
const mix = THREE.MathUtils.lerp;
const NOT_YET: DawnState = { ...dawnState(0), light: 0, away: 0 };

/** 「掰开」和「天亮」：同一张清晨的木台，后一幕只有光和镜头在变 */
export async function createMorning(
  renderer: THREE.WebGLRenderer, noise: NoiseTextures, calm: boolean, rough: number,
): Promise<Record<'tear' | 'dawn', Stage>> {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0c0a0a);
  const loaf = await createLoaf(renderer, noise, rough);
  const table = createTable(noise, true);
  const steam = createSteam(noise, calm);
  scene.add(loaf.group, table.group, steam.group);
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(table.environment, 0.03).texture;
  pmrem.dispose();

  const mood: Mood = {
    sun: new THREE.Color(), power: 105, angle: 0.5, fill: 36, window: new THREE.Color(), wall: 1, glow: 1, fold: 0, flour: 1, base: 1, size: 1, panes: 0,
  };
  const bloom = { strength: 0.22, radius: 0.7, threshold: 0.95 };
  const vignette = { from: 0.28, to: 0.9, amount: 0.7 };

  /** p：掰开的进度；d：天亮到哪了 */
  const set = (p: number, d: DawnState, time: number) => {
    const s = tearState(p);
    loaf.update(s);
    mood.sun.lerpColors(COLD, WARM, p).lerp(DAYLIGHT, d.light);
    mood.power = mix(105 + 45 * p, 330, d.light);
    mood.angle = mix(0.5, 0.66, d.light);
    mood.fill = mix(36, 62, d.light);
    mood.window.lerpColors(WINDOW_COLD, WINDOW_WARM, p).multiplyScalar(mix(0.3 + 0.42 * p, 1.25, d.light));
    mood.wall = 0.7 + 0.6 * p;
    mood.glow = mix(1 + p, 1.1, d.light);
    mood.fold = s.open;
    mood.panes = 0.82 * d.light;
    mood.day = d.light;
    table.set(mood);
    scene.environmentIntensity = mix(0.5, 0.9, d.light);
    vignette.amount = mix(0.7, 0.45, d.light);
    steam.update({ flakes: s.flakes, steam: d.light > 0 ? d.steam : s.steam }, time);
    return s.dark;
  };
  const aim = (p: number, d: DawnState, aspect: number, fov: number, shot: Shot) => {
    const s = tearState(p);
    shot.look.set(-0.22 * (1 - s.push), 0.34, -0.15 * s.push);
    shot.eye.set(0.3 - 0.3 * s.push, 1.9 - 0.2 * s.push, 5.1 - 1.1 * s.push);
    if (aspect < 1.2) {
      fitWidth(shot, 1.62 + 0.62 * s.open, aspect, fov); // 翻开后更宽
      // 竖屏：面包放在上半屏
      shot.eye.x -= shot.look.x;
      shot.look.x = 0;
      shot.eye.y -= 0.45;
      shot.look.y -= 0.45;
    } else fitWidth(shot, 1.5 + 0.55 * s.open, aspect, fov); // 偏方的横屏：宽度不够就退远一点
    // 天亮：沿着视线往后退，同时抬高一点。竖屏本来就远，少退一些
    const wide = ramp(0.6, 1.4, aspect);
    shot.eye.sub(shot.look).multiplyScalar(1 + mix(0.2, 0.55, wide) * d.away).add(shot.look);
    shot.eye.y += 0.2 * d.away;
    shot.look.y += 0.16 * wide * d.away;
  };

  const common = { scene, shadowLight: table.sun, bloom, vignette };
  return {
    tear: {
      ...common,
      update: (p, time) => set(p, NOT_YET, time),
      aim: (p, aspect, fov, shot) => aim(p, NOT_YET, aspect, fov, shot),
    },
    dawn: {
      ...common,
      update: (p, time) => set(1, dawnState(p), time),
      aim: (p, aspect, fov, shot) => aim(1, dawnState(p), aspect, fov, shot),
    },
  };
}
