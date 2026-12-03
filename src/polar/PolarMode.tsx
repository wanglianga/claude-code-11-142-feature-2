/**
 * 偏振设计模式主界面：
 * - 顶栏：工程切换/新建样例/空白、撤销重做、实验 JSON 导出导入、删除工程；
 * - 三栏：左=源混合/器件链/情景/阈值，中=偏振画布+逐片实验，右=搜索推荐/预览/确认/复核；
 * - 与基础分光模式共用同一套深色视觉语言、IndexedDB 工程保存与撤销范式，
 *   但数据与计算完全独立（src/polar）。
 */
import { useRef, useState } from 'react';
import { usePolarLab } from './usePolarLab';
import { candidateCount } from './model';
import { buildPolarExperimentJson, parsePolarExperiment, reverifyPolarBundle, type PolarReverifyReport } from './experiment';
import { downloadText, readTextFile, safeFileName } from '../ui/download';
import PolarCanvas from './PolarCanvas';
import { ChainExperimentPanel, PolarDevicesPanel, PolarScenariosPanel, PolarSourcesPanel, PolarThresholdPanel } from './PolarPanels';
import { ConfirmationCard, ImportReportBox, PreviewCard, RecommendationPanel, SearchPanel } from './PolarRecommend';

export default function PolarMode() {
  const lab = usePolarLab();
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [report, setReport] = useState<PolarReverifyReport | null>(null);

  if (!lab.ready || !lab.doc || !lab.record) {
    return <div className="boot">正在打开偏振设计工程（IndexedDB）…</div>;
  }

  const { doc, records, record, actions } = lab;
  const adjCount = doc.devices.filter((d) => d.adjustable).length;

  const onExport = () => {
    const bundle = buildPolarExperimentJson(doc, Date.now());
    downloadText(
      `${safeFileName(doc.name)}.polar.json`,
      JSON.stringify(bundle, null, 2),
      'application/json',
    );
  };

  const onImport = async (file: File) => {
    try {
      const text = await readTextFile(file);
      const bundle = parsePolarExperiment(text);
      const rep = reverifyPolarBundle(bundle);
      setReport(rep);
      await actions.importDoc(bundle.doc);
      if (!rep.ok) {
        // 复核未全过也导入为新工程，但报告盒留在右栏提示哪些项未过
        console.warn('偏振实验读回复核存在未通过项', rep.items);
      }
    } catch (e) {
      window.alert(`偏振实验导入失败：${(e as Error).message}`);
    }
  };

  return (
    <div className="polar-app">
      <header className="topbar polar-topbar">
        <div className="brand">🧭 偏振设计工作台 <span>Polarization Design Lab</span></div>
        <div className="toolbar">
          <label className="scene-select">
            偏振工程
            <select value={doc.id} onChange={(e) => void actions.openProject(e.target.value)}>
              {records.map((r) => (
                <option key={r.id} value={r.id}>{r.doc.name}</option>
              ))}
            </select>
          </label>
          <button onClick={actions.createSampleProject} title="重建题给样例工程（0°有用 / 45°干扰 / -40~-20 候选 / -5,0,5 偏移）">
            题给样例
          </button>
          <button onClick={actions.createBlankProject}>空白工程</button>
          <button onClick={actions.undo} disabled={record.past.length === 0}>撤销</button>
          <button onClick={actions.redo} disabled={record.future.length === 0}>重做</button>
          <button className="primary" onClick={onExport}>导出实验 JSON</button>
          <button onClick={() => fileRef.current?.click()}>导入实验 JSON</button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            style={{ display: 'none' }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void onImport(f);
              e.target.value = '';
            }}
          />
          <button
            className="danger"
            onClick={() => {
              if (window.confirm(`删除偏振工程「${doc.name}」及其搜索/确认记录？`)) {
                void actions.removeProject(doc.id);
              }
            }}
          >
            删除工程
          </button>
        </div>
      </header>

      <main className="layout polar-layout">
        <aside className="sidebar left polar-sidebar">
          <PolarSourcesPanel lab={lab} />
          <PolarDevicesPanel lab={lab} />
          <PolarScenariosPanel lab={lab} />
          <PolarThresholdPanel lab={lab} />
        </aside>

        <section className="canvas-wrap polar-canvas-wrap">
          <div className="canvas-head">
            <h1>{doc.name}</h1>
            <div className="meta-line">
              内容签名 {lab.signature} · 准则 {doc.criterion === 'nominal-useful-first' ? '标称有用优先' : '最坏干扰抑制优先'}
              {' '}· 可调 {adjCount}/3 · 候选总数 {candidateCount(doc)} · 情景 {doc.scenarios.length}
            </div>
            {lab.preview && (
              <div className="preview-banner">
                正在临时预览候选 #{lab.preview.index}（黄色轴）——仅对照，不自动采用；
                <button className="mini" onClick={actions.clearPreview}>取消预览</button>
              </div>
            )}
            {lab.recStale && (
              <div className="old-banner">
                输入条件已变更，旧推荐/确认的当前资格已撤销；请重新完整搜索后再采用。
              </div>
            )}
          </div>
          <PolarCanvas lab={lab} />
          <ChainExperimentPanel lab={lab} />
          <p className="hint canvas-hint">
            拖动画布器件轴端手柄或板体改变方位角，两源读数与逐片表即时按精确矩阵重算；
            候选搜索与情景偏移在右栏推荐页中逐候选逐情景核查。
          </p>
        </section>

        <aside className="sidebar right polar-sidebar">
          {report && <ImportReportBox report={report} onClose={() => setReport(null)} />}
          <SearchPanel lab={lab} />
          <RecommendationPanel lab={lab} />
          {lab.preview && <PreviewCard lab={lab} />}
          <ConfirmationCard lab={lab} />
        </aside>
      </main>
    </div>
  );
}
