/** 动得顺不顺，都在这里。纯函数，不碰画面。 */

export interface Follower {
  at: number;
  speed: number;
}

const STIFF = 11; // 越大跟得越紧；大约落后 2/STIFF 秒

/**
 * 画面跟随滚动：像被一根刚好不来回晃的弹簧拉着。
 * 滚轮一格一格地跳，但速度是慢慢加、慢慢减的，不会一顿一顿。结果与帧率无关。
 */
export function follow(f: Follower, to: number, dt: number): Follower {
  const gap = f.at - to, pull = f.speed + STIFF * gap, fade = Math.exp(-STIFF * dt);
  const at = to + (gap + pull * dt) * fade, speed = (f.speed - STIFF * pull * dt) * fade;
  return Math.abs(at - to) < 1e-6 && Math.abs(speed) < 1e-5 ? { at: to, speed: 0 } : { at, speed };
}

/**
 * 在几个预先算好的形状之间平滑过渡：返回前后四个形状的序号和占比。
 * steady[i] 表示第 i 段该匀速走（割口跟着刀走），其余的段速度也连续，经过每个形状时不会顿一下。
 */
export function blendKeys(keys: number[], at: number, steady: boolean[], still: boolean[]): { index: number[]; weight: number[] } {
  const last = keys.length - 1;
  let i = 0;
  while (i < last - 1 && at >= keys[i + 1]) i++;
  const index = [Math.max(0, i - 1), i, i + 1, Math.min(last, i + 2)];
  const span = keys[i + 1] - keys[i], t = Math.min(1, Math.max(0, (at - keys[i]) / span));
  const weight = [0, 1 - t, t, 0];
  if (steady[i]) return { index, weight };
  const h = t * t * (3 - 2 * t);
  weight[1] = 1 - h;
  weight[2] = h;
  // 两侧都在变化的形状才带着速度经过，否则就停稳
  const through = (k: number) => k > 0 && k < last && !still[k - 1] && !still[k] && !steady[k - 1] && !steady[k];
  if (through(i)) {
    const m = ((t * t * t - 2 * t * t + t) * span) / (keys[i + 1] - keys[i - 1]);
    weight[0] -= m;
    weight[2] += m;
  }
  if (through(i + 1)) {
    const m = ((t * t * t - t * t) * span) / (keys[i + 2] - keys[i]);
    weight[1] -= m;
    weight[3] += m;
  }
  return { index, weight };
}
