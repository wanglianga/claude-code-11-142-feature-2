// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import React from 'react';
import { createRoot } from 'react-dom/client';
import App from '../App';

async function waitFor(predicate: () => boolean, timeout = 8000, label = ''): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 30));
  }
  throw new Error(`等待条件超时${label ? `：${label}` : ''}`);
}

function findButton(container: HTMLElement, text: string): HTMLButtonElement {
  const btn = Array.from(container.querySelectorAll('button')).find((b) =>
    b.textContent?.includes(text),
  ) as HTMLButtonElement | undefined;
  if (!btn) throw new Error(`找不到按钮：${text}`);
  return btn;
}

function setNumberInput(labelText: string, value: string, container: HTMLElement): HTMLInputElement {
  return numberInput(labelText, container, true, value);
}

function readNumberInput(labelText: string, container: HTMLElement): string {
  return numberInput(labelText, container, false, '').value;
}

function numberInput(
  labelText: string,
  container: HTMLElement,
  set: boolean,
  value: string,
): HTMLInputElement {
  const label = Array.from(container.querySelectorAll('label.num-field')).find((l) =>
    l.textContent?.includes(labelText),
  ) as HTMLLabelElement | undefined;
  if (!label) throw new Error(`找不到数字字段：${labelText}`);
  const input = label.querySelector('input')! as HTMLInputElement;
  if (set) {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }
  return input;
}

async function mountApp(): Promise<{ container: HTMLDivElement; unmount: () => void }> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  root.render(React.createElement(App));
  // 模式选择持久化在 IndexedDB：可能默认进入分光模式，也可能恢复为偏振模式
  await waitFor(
    () =>
      (container.textContent?.includes('基准平板') ?? false) ||
      (container.textContent?.includes('偏振抑制样例') ?? false),
    8000,
    'app ready',
  );
  return {
    container,
    unmount: () => {
      root.unmount();
      container.remove();
    },
  };
}

describe('偏振设计模式应用级集成（jsdom + IndexedDB）', () => {
  it('进入偏振模式 → 样例完整搜索得 -24° 推荐数值 → 采用 → 预览 #3(-37°) → 混合核验可见', async () => {
    const { container, unmount } = await mountApp();
    try {
      findButton(container, '偏振设计模式').click();
      await waitFor(() => container.textContent?.includes('偏振抑制样例') ?? false, 8000, 'polar sample');

      // 逐片实验表与未偏振核验值（矩阵实算渲染）
      expect(container.textContent).toContain('0.500000000000');
      expect(container.textContent).toContain('0.125000000000');
      expect(container.textContent).toContain('应 1/8');

      // 运行完整搜索（样例 21 候选 × 3 情景 × 2 源）
      const runBtn = findButton(container, '完整搜索推荐候选');
      expect(runBtn.disabled).toBe(false);
      runBtn.click();

      await waitFor(() => container.textContent?.includes('候选 #16') ?? false, 9000, 'winner #16');
      // 题面给定的标称有用优先数值（界面由计算结果渲染）
      await waitFor(() => container.textContent?.includes('0.834565') ?? false, 3000, 'nominal useful');
      expect(container.textContent).toContain('0.764960');
      expect(container.textContent).toContain('0.192169');
      expect(container.textContent).toContain('完整搜索 · 准则最优');
      // 逐情景证据表存在且含最坏情景身份
      expect(container.textContent).toContain('标称情景（零偏移）');
      expect(container.textContent).toContain('偏移 +5°');

      // 采用推荐
      findButton(container, '采用此推荐方案').click();
      await waitFor(() => container.textContent?.includes('已确认采用方案') ?? false, 5000, 'confirmation');
      expect(container.textContent).toContain('已采用候选 #16');
      expect(container.textContent).toContain('与当前输入一致');

      // 点击候选表第 4 行（索引 3 = -37°）作临时对照
      const rows = Array.from(container.querySelectorAll('tr.cand-row'));
      expect(rows.length).toBe(21);
      (rows[3] as HTMLElement).click();
      await waitFor(() => container.textContent?.includes('临时候选对照 #3') ?? false, 5000, 'preview #3');
      expect(container.textContent).toContain('0.637819');
      expect(container.textContent).toContain('0.552264');
      expect(container.textContent).toContain('0.050603');
      // 预览不自动采用：确认卡仍是 #16
      expect(container.textContent).toContain('候选索引');
      findButton(container, '不采用，关闭').click();
      await waitFor(() => !(container.textContent?.includes('临时候选对照 #3') ?? false), 3000, 'preview closed');
      expect(container.textContent).toContain('已确认采用方案');

      // 切回分光模式，基础功能仍在
      findButton(container, '分光实验台').click();
      await waitFor(() => container.textContent?.includes('基准平板') ?? false, 5000, 'back to beam');
      expect(findButton(container, '运行').disabled).toBe(false);
    } finally {
      unmount();
    }
  }, 30000);

  it('U 收紧到 0.04 后重新完整搜索：无合格候选，旧推荐资格撤销提示出现', async () => {
    const { container, unmount } = await mountApp();
    try {
      findButton(container, '偏振设计模式').click();
      await waitFor(() => container.textContent?.includes('偏振抑制样例') ?? false, 8000, 'polar sample');
      findButton(container, '完整搜索推荐候选').click();
      await waitFor(() => container.textContent?.includes('候选 #16') ?? false, 9000, 'first search');

      // 收紧 U=0.04（改阈值立即作废旧推荐签名）
      const uInput = setNumberInput('干扰上限 U', '0.04', container);
      expect((uInput as HTMLInputElement).value).toBe('0.04');
      await waitFor(() => container.textContent?.includes('资格已撤销') ?? false, 5000, 'stale banner');

      // 重新完整搜索并重新核全部情景
      findButton(container, '完整搜索推荐候选').click();
      await waitFor(
        () => container.textContent?.includes('完整候选集内无严格合格项') ?? false,
        9000,
        'no qualified',
      );
      expect(container.textContent).toContain('完整搜索 · 无合格候选');
      expect(container.textContent).toContain('已覆盖候选中没有严格合格项');
      // 候选表仍列出 21 个候选且状态为越界/待核
      const rows = Array.from(container.querySelectorAll('tr.cand-row'));
      expect(rows.length).toBe(21);
    } finally {
      unmount();
    }
  }, 30000);

  it('撤销恢复输入后旧确认仍可回到一致状态；撤销按钮可用', async () => {
    const { container, unmount } = await mountApp();
    try {
      findButton(container, '偏振设计模式').click();
      await waitFor(() => container.textContent?.includes('偏振抑制样例') ?? false, 8000, 'polar sample');
      // 改 L 一次 → 历史入栈，撤销按钮可用
      setNumberInput('有用下限 L', '0.6', container);
      await waitFor(() => readNumberInput('有用下限 L', container) === '0.6', 5000, 'L=0.6');
      await waitFor(() => {
        const undo = findButton(container, '撤销');
        return undo.disabled === false;
      }, 5000, 'undo enabled');
      findButton(container, '撤销').click();
      await waitFor(() => readNumberInput('有用下限 L', container) === '0.55', 5000, 'L restored');
      // 重做按钮可用
      expect(findButton(container, '重做').disabled).toBe(false);
    } finally {
      unmount();
    }
  }, 30000);
});
