import { useEffect, useState } from 'react';
import BeamMode from './ui/BeamMode';
import PolarMode from './polar/PolarMode';
import { getAppMeta, patchAppMeta } from './db';

export type AppMode = 'beam' | 'polar';

/**
 * 应用外壳：在「分光实验台」与独立的「偏振设计模式」之间切换。
 * 两种模式各自拥有画布/撤销/IndexedDB 工程保存，互不共享计算状态；
 * 选择会写入 appmeta，刷新后回到上次模式。
 */
export default function App() {
  const [mode, setMode] = useState<AppMode>('beam');

  useEffect(() => {
    let cancelled = false;
    void getAppMeta().then((meta) => {
      if (!cancelled && meta.mode === 'polar') setMode('polar');
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const switchMode = (next: AppMode) => {
    setMode(next);
    void patchAppMeta({ mode: next });
  };

  return (
    <div className="mode-shell">
      <div className="mode-bar">
        <div className="brand">
          🧪 光学实验工作台 <span>Optics Lab Workbench</span>
        </div>
        <div className="mode-switch" role="tablist" aria-label="模式切换">
          <button
            role="tab"
            aria-selected={mode === 'beam'}
            className={mode === 'beam' ? 'mode-tab active' : 'mode-tab'}
            onClick={() => switchMode('beam')}
          >
            🔦 分光实验台
          </button>
          <button
            role="tab"
            aria-selected={mode === 'polar'}
            className={mode === 'polar' ? 'mode-tab active' : 'mode-tab'}
            onClick={() => switchMode('polar')}
          >
            🧭 偏振设计模式
          </button>
        </div>
      </div>
      {mode === 'beam' ? <BeamMode /> : <PolarMode />}
    </div>
  );
}
