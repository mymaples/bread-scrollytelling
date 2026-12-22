import { expect, test } from 'vitest';
import page from '../index.html?raw';
import chars from '../tools/font-chars.txt?raw';

test('页面上的字都打包进了字体；不通过就重跑 python tools/font.py', () => {
  const text = page.slice(page.indexOf('<body>')).replace(/<[^>]+>|\s/g, '');
  expect([...new Set(text)].filter((c) => !chars.includes(c))).toEqual([]);
});
