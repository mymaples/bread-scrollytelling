// check.mjs、check-script.mjs 和 check-fallback.mjs 共用：静态版的文字和图片是否真的看得见
export const captionsShown = (p) => p.evaluate(() => [...document.querySelectorAll('.cap')].every((c) => {
  const r = c.getBoundingClientRect();
  return getComputedStyle(c).opacity === '1' && r.height > 0 && getComputedStyle(c).position === 'static';
}));
export const stillsShown = (p) => p.evaluate(async () => {
  const all = [...document.querySelectorAll('.still')];
  for (const i of all) { i.loading = 'eager'; await i.decode(); }
  return all.length === 6 && all.every((i) => i.naturalWidth > 0 && i.getBoundingClientRect().height > 0);
});
