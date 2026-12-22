import * as THREE from 'three';
import type { NoiseTextures } from './glsl/noise';
import { createDough } from './dough';
import { createFlour } from './flour';
import { createKnife } from './knife';
import { fitWidth, type Stage } from './stage';
import { createTable, type Mood } from './table';
import { benchState, ramp, SLIT } from './timeline';

const mix = THREE.MathUtils.lerp;
const rgb = (r: number, g: number, b: number) => new THREE.Color().setRGB(r, g, b);
const NIGHT = rgb(0.6, 0.76, 1), DAWN = rgb(0.8, 0.89, 1);
const WINDOW_NIGHT = rgb(0.012, 0.024, 0.055), WINDOW_DAWN = rgb(0.15, 0.2, 0.28);

/** 「面粉」「醒发」「割口」：凌晨的木台，一镜到底 */
export async function createBench(renderer: THREE.WebGLRenderer, noise: NoiseTextures, calm: boolean): Promise<Stage> {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x06070a);
  const through = new THREE.Color();
  const dough = await createDough(renderer, noise, {
    keys: [0.36, 0.44, 0.52, 0.6, 0.69, 0.8, 0.8188, 0.8375, 0.8563, 0.875],
    shapeAt: (at) => {
      const s = benchState(at);
      return { rise: 0, open: SLIT, crust: 0, slack: s.slack, uncut: s.uncut };
    },
    through, from: new THREE.Vector3(-4.2, 2.6, -1.1),
  });
  const table = createTable(noise);
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(table.environment, 0.03).texture;
  pmrem.dispose();
  const knife = createKnife(await dough.cutLine(40), scene.environment);
  dough.mesh.add(knife.group); // 跟着面团一起转向、一起走
  const flour = createFlour(noise, table.sun.position, table.sun.target.position);
  const ovenGlow = new THREE.PointLight(0xff6a1c, 0, 9, 2); // 炉口透出来的光
  ovenGlow.position.set(-2.1, 0.9, -1.9);
  scene.add(dough.mesh, table.group, flour.group, ovenGlow);

  const mood: Mood = {
    sun: new THREE.Color(), power: 0, angle: 0.2, fill: 0, window: new THREE.Color(), wall: 1, glow: 1, fold: 0, flour: 0, base: 0, size: 1,
  };
  const size = new THREE.Vector2(), light = new THREE.Color();

  return {
    scene,
    shadowLight: table.sun,
    bloom: { strength: 0.26, radius: 0.75, threshold: 0.9 },
    vignette: { from: 0.22, to: 0.85, amount: 0.8 },
    update(p, time) {
      const s = benchState(p), away = 1 - s.push;
      dough.mesh.visible = s.dough;
      dough.update(p, 0);
      knife.update(s.knife);
      mood.sun.lerpColors(NIGHT, DAWN, s.dawn);
      mood.power = mix(150, 88, ramp(0.26, 0.5, p)) * away;
      mood.angle = mix(0.2, 0.5, ramp(0.26, 0.6, p));
      mood.fill = mix(0.5, 13, s.dawn) * away;
      mood.window.lerpColors(WINDOW_NIGHT, WINDOW_DAWN, s.dawn).multiplyScalar(away);
      mood.wall = mix(0.25, 0.75, s.dawn) * away;
      mood.glow = mix(0.15, 0.7, s.dawn) * away;
      mood.flour = s.flour;
      mood.base = s.dough ? 1 : 0;
      mood.size = 1 - 0.15 * s.slack;
      table.set(mood);
      scene.environmentIntensity = mix(0.05, 0.3, s.dawn) * mix(0.3, 1, away);
      through.setRGB(1, 0.88, 0.74).multiplyScalar(mix(0.25, 0.5, s.dawn) * away).add(light.setRGB(1, 0.5, 0.22).multiplyScalar(s.push));
      ovenGlow.intensity = 26 * ramp(0, 0.6, s.push);
      renderer.getDrawingBufferSize(size);
      flour.update({
        falling: s.falling * away, cloud: s.cloud, spread: s.spread, light: light.copy(mood.sun), beam: mix(1, 2.2, ramp(0.26, 0.6, p)),
        beamLight: (1 - ramp(0.3, 0.62, p)) * away, drop: p * 3.2, time: calm ? 4 : time, height: size.y,
      });
      return s.dark;
    },
    aim(p, aspect, fov, shot) {
      const s = benchState(p), near = ramp(0.1, 0.45, p);
      const wide = ramp(1.2, 1.75, aspect);
      shot.eye.set(mix(mix(0.05, 0.3, near), 0.75, s.low), mix(mix(1.25, 1.8, near), 1.5, s.low), mix(mix(5.6, 4.9, near), 3.9, s.low));
      shot.look.set(mix(-0.5, -0.42, s.low), mix(mix(0.75, 0.42, near), 0.42, s.low), 0);
      shot.eye.lerp(shot.look, 0.16 * s.push);
      if (aspect < 1.2) {
        shot.look.x = 0;
        fitWidth(shot, mix(1.62, 1.5, s.low), aspect, fov);
        shot.eye.y -= 0.45; // 竖屏：面包放在上半屏
        shot.look.y -= 0.45;
      } else {
        shot.look.x *= wide;
        fitWidth(shot, mix(1.7, 1.6, s.low), aspect, fov);
        shot.eye.y -= 0.2 * (1 - wide);
        shot.look.y -= 0.2 * (1 - wide);
      }
    },
  };
}
