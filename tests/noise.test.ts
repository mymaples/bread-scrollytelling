import { expect, test } from 'vitest';
import { makeNoiseTextures } from '../src/glsl/noise';

const sha256 = async (data: Uint16Array<ArrayBuffer>) =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))].map((b) => b.toString(16).padStart(2, '0')).join('');

// 画面已经定稿：这两个值取自分批计算之前的版本，变了就说明画面也变了
test('噪声贴图：数据和定稿时逐字节相同', async () => {
  const { gradient, pores } = await makeNoiseTextures();
  expect(await sha256(gradient.image.data as unknown as Uint16Array<ArrayBuffer>)).toBe('e6b90199afd450bb43785219f26c18b61650874f7f6bbeff59dc93b595c28494');
  expect(await sha256(pores.image.data as unknown as Uint16Array<ArrayBuffer>)).toBe('25ce97b56fdaa1c14f2e951f9d708928d54205501681faa0ee2ab22dd1fcb9c1');
});
