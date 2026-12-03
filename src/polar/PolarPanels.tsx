/**
 * 偏振模式左侧编辑面板 + 画布下方逐片实验表。
 * 所有编辑都经 usePolarLab 的历史动作；候选列表用本地文本态、失焦/回车提交，
 * 避免每次按键产生半合法候选。
 */
import { useEffect, useMemo, useState } from 'react';
import type { PolarLabApi } from './usePolarLab';
import { newPolarId, type PolarDevice, type PolarSource } from './model';
import { unpolarizedChainCheck } from './search';
import { fmtPower } from '../ui/format';

function NumField({ label, value, step = 1, onChange, min, max, disabled }: {
  label: string;
  value: number;
  step?: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  disabled?: boolean;
}) {
  return (
    <label className="num-field">
      <span>{label}</span>
      <input
        type="number"
        value={Number.isFinite(value) ? value : ''}
        step={step}
        min={min}
        max={max}
        disabled={disabled}
        onChange={(e) => {
          const v = Number(e.target.value);
          if (Number.isFinite(v)) onChange(v);
        }}
      />
    </label>
  );
}

function SectionTitle({ children, extra }: { children: React.ReactNode; extra?: React.ReactNode }) {
  return (
    <h2>
      {children}
      {extra}
    </h2>
  );
}

// ---------------- 源混合 ----------------

export function PolarSourcesPanel({ lab }: { lab: PolarLabApi }) {
  return (
    <section className="panel">
      <SectionTitle>源混合（两源互不相干）</SectionTitle>
      <p className="hint" style={{ marginTop: 0 }}>
        每源总强度 1：J=Σ w·e e† + w₀·I/2，权重合计须为 1。两源分别过同一组器件虚拟校准。
      </p>
      {lab.doc!.sources.map((src) => (
        <SourceCard key={src.id} lab={lab} source={src} />
      ))}
    </section>
  );
}

function SourceCard({ lab, source }: { lab: PolarLabApi; source: PolarSource }) {
  const color = source.role === 'useful' ? '#22d3ee' : '#fb7185';
  const weightSum = source.pure.reduce((a, p) => a + p.weight, source.unpolarizedWeight);
  const update = (fn: (s: PolarSource) => PolarSource) => {
    lab.actions.mutateDoc((d) => ({
      ...d,
      sources: d.sources.map((s) => (s.id === source.id ? fn(s) : s)) as typeof d.sources,
    }));
  };
  const setComp = (compId: string, part: 'x' | 'y', band: 're' | 'im', raw: number) => {
    update((s) => ({
      ...s,
      pure: s.pure.map((p) =>
        p.id === compId
          ? { ...p, e: { ...p.e, [part]: { ...p.e[part], [band]: raw } } }
          : p,
      ),
    }));
  };
  return (
    <div className="polar-source-card" style={{ borderColor: `${color}55` }}>
      <div className="polar-source-head">
        <span className="chip" style={{ color, borderColor: `${color}88` }}>
          {source.role === 'useful' ? '有用源' : '干扰源'}
        </span>
        <input
          className="name-input"
          value={source.name}
          onChange={(e) => update((s) => ({ ...s, name: e.target.value }))}
        />
      </div>
      <NumField
        label="未偏振权重 w₀"
        step={0.05}
        min={0}
        max={1}
        value={source.unpolarizedWeight}
        onChange={(v) => update((s) => ({ ...s, unpolarizedWeight: Math.max(0, v) }))}
      />
      {source.pure.map((p) => {
        const norm = Math.hypot(p.e.x.re, p.e.x.im, p.e.y.re, p.e.y.im);
        const normOk = Math.abs(norm - 1) <= 1e-7;
        return (
          <div key={p.id} className="polar-comp">
            <div className="polar-comp-head">
              <span className="polar-comp-tag">纯态 e</span>
              <NumField label="权重 w" step={0.05} min={0} value={p.weight}
                onChange={(v) => update((s) => ({
                  ...s,
                  pure: s.pure.map((q) => (q.id === p.id ? { ...q, weight: Math.max(0, v) } : q)),
                }))} />
              <button
                className="mini danger"
                title="删除该纯态分量"
                onClick={() => update((s) => ({ ...s, pure: s.pure.filter((q) => q.id !== p.id) }))}
              >
                删
              </button>
            </div>
            <div className="polar-e-grid">
              <NumField label="e.x 实" step={0.01} value={p.e.x.re} onChange={(v) => setComp(p.id, 'x', 're', v)} />
              <NumField label="e.x 虚" step={0.01} value={p.e.x.im} onChange={(v) => setComp(p.id, 'x', 'im', v)} />
              <NumField label="e.y 实" step={0.01} value={p.e.y.re} onChange={(v) => setComp(p.id, 'y', 're', v)} />
              <NumField label="e.y 虚" step={0.01} value={p.e.y.im} onChange={(v) => setComp(p.id, 'y', 'im', v)} />
            </div>
            <div className={normOk ? 'polar-norm ok' : 'polar-norm bad'}>
              |e| = {norm.toFixed(6)} {normOk ? '✓ 单位向量' : '✗ 须为单位向量'}
            </div>
          </div>
        );
      })}
      <button
        className="mini"
        onClick={() =>
          update((s) => ({
            ...s,
            pure: [
              ...s.pure,
              { id: newPolarId('comp'), weight: 1, e: { x: { re: 1, im: 0 }, y: { re: 0, im: 0 } } },
            ],
          }))
        }
      >
        ＋纯态分量
      </button>
      <div className={Math.abs(weightSum - 1) <= 1e-9 ? 'polar-weight-sum ok' : 'polar-weight-sum bad'}>
        权重合计 w₀+Σw = {weightSum.toFixed(10)}
        {Math.abs(weightSum - 1) <= 1e-9 ? ' ✓ =1' : ' ✗ 须等于 1'}
      </div>
    </div>
  );
}

// ---------------- 器件链 + 可调候选 ----------------

export function PolarDevicesPanel({ lab }: { lab: PolarLabApi }) {
  const { doc } = lab;
  const adjCount = doc!.devices.filter((d) => d.adjustable).length;
  const add = (kind: PolarDevice['kind']) => {
    lab.actions.mutateDoc((d) => {
      const id = newPolarId('dev');
      const n = d.devices.length + 1;
      const dev: PolarDevice = {
        id,
        kind,
        label: kind === 'polarizer' ? `偏振片 P${n}` : `延迟片 R${n}`,
        angleDeg: 0,
        deltaDeg: kind === 'retarder' ? 90 : 0,
        adjustable: false,
        candidatesDeg: [0, 15, 30, 45, 60, 75, 90],
      };
      return {
        ...d,
        devices: [...d.devices, dev],
        // 新器件同步补到所有情景的偏移表（缺省 0），保证逐片偏移完整
        scenarios: d.scenarios.map((s) => ({ ...s, offsets: { ...s.offsets, [id]: 0 } })),
      };
    });
  };
  const move = (id: string, dir: -1 | 1) => {
    lab.actions.mutateDoc((d) => {
      const idx = d.devices.findIndex((x) => x.id === id);
      const j = idx + dir;
      if (idx < 0 || j < 0 || j >= d.devices.length) return d;
      const devices = [...d.devices];
      [devices[idx], devices[j]] = [devices[j], devices[idx]];
      return { ...d, devices };
    });
  };
  return (
    <section className="panel">
      <SectionTitle extra={<span className="chip">{adjCount}/3 可调</span>}>器件链（片序即传播序）</SectionTitle>
      <div className="btn-row">
        <button onClick={() => add('polarizer')}>＋线偏振片</button>
        <button onClick={() => add('retarder')}>＋理想延迟片</button>
      </div>
      <ul className="device-list">
        {doc!.devices.map((d, i) => (
          <li key={d.id}>
            <PolarDeviceEditor lab={lab} device={d} index={i} total={doc!.devices.length} move={move} />
          </li>
        ))}
      </ul>
      <p className="hint">
        拖动画布上的板体/轴端手柄可直接拖角并联动两源读数；勾选「设为可调」后编辑候选角列表，
        搜索时一个候选 = 全部可调片各取一个候选角的组合。
      </p>
    </section>
  );
}

function PolarDeviceEditor({ lab, device: d, index, total, move }: {
  lab: PolarLabApi;
  device: PolarDevice;
  index: number;
  total: number;
  move: (id: string, dir: -1 | 1) => void;
}) {
  const { doc } = lab;
  const adjCount = doc!.devices.filter((x) => x.adjustable).length;
  const patch = (p: Partial<PolarDevice>) =>
    lab.actions.mutateDoc((dd) => ({ ...dd, devices: dd.devices.map((x) => (x.id === d.id ? { ...x, ...p } : x)) }));
  const toggleAdjustable = (on: boolean) => {
    if (on && adjCount >= 3 && !d.adjustable) return;
    patch({
      adjustable: on,
      candidatesDeg: on && d.candidatesDeg.length === 0 ? [Math.round(d.angleDeg)] : d.candidatesDeg,
    });
  };
  // 滑杆拖拽走事务：按下/聚焦 begin，移动 apply，松开/失焦 end（一次历史）
  const sliderTx = {
    onPointerDown: () => lab.actions.beginInteraction(),
    onFocus: () => lab.actions.beginInteraction(),
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
      const v = Number(e.target.value);
      if (!Number.isFinite(v)) return;
      lab.actions.applyInteraction((dd) => ({
        ...dd,
        devices: dd.devices.map((x) => (x.id === d.id ? { ...x, angleDeg: v } : x)),
      }));
    },
    onPointerUp: () => lab.actions.endInteraction(),
    onBlur: () => lab.actions.endInteraction(),
  };
  return (
    <details className="device-item" open={d.adjustable}>
      <summary>
        <span className={`chip chip-${d.kind === 'polarizer' ? 'polarizer' : 'retarder'}`}>
          {d.kind === 'polarizer' ? '偏振片' : '延迟片'}
        </span>
        <input className="name-input" value={d.label} onChange={(e) => patch({ label: e.target.value })} />
        <button className="mini" title="上移（调整片序）" disabled={index === 0} onClick={() => move(d.id, -1)}>↑</button>
        <button className="mini" title="下移（调整片序）" disabled={index === total - 1} onClick={() => move(d.id, 1)}>↓</button>
        <button
          className="mini danger"
          onClick={() =>
            lab.actions.mutateDoc((dd) => ({ ...dd, devices: dd.devices.filter((x) => x.id !== d.id) }))
          }
        >
          删
        </button>
      </summary>
      <div className="device-fields">
        <NumField label="方位角 α（度）" step={0.1} value={d.angleDeg} onChange={(v) => patch({ angleDeg: v })} />
        {d.kind === 'retarder' && (
          <NumField label="延迟量 δ（度）" step={1} value={d.deltaDeg} onChange={(v) => patch({ deltaDeg: v })} />
        )}
      </div>
      <input
        type="range"
        className="angle-slider"
        min={-180}
        max={180}
        step={0.5}
        value={Math.max(-180, Math.min(180, d.angleDeg))}
        {...sliderTx}
        aria-label={`${d.label} 角度滑杆`}
      />
      <label className="polar-adj-check">
        <input
          type="checkbox"
          checked={d.adjustable}
          disabled={!d.adjustable && adjCount >= 3}
          onChange={(e) => toggleAdjustable(e.target.checked)}
        />
        设为可调项（至多 3 片）
      </label>
      {d.adjustable && <CandidateListEditor lab={lab} device={d} />}
    </details>
  );
}

function CandidateListEditor({ lab, device: d }: { lab: PolarLabApi; device: PolarDevice }) {
  const [text, setText] = useState(d.candidatesDeg.join(', '));
  const [error, setError] = useState<string | null>(null);
  const [from, setFrom] = useState(-40);
  const [to, setTo] = useState(-20);
  useEffect(() => {
    setText(d.candidatesDeg.join(', '));
    setError(null);
  }, [d.candidatesDeg]);
  const commit = () => {
    const parts = text.split(/[\s,，;；]+/).filter(Boolean);
    const nums = parts.map(Number);
    if (nums.length === 0 || nums.some((n) => !Number.isFinite(n))) {
      setError('候选须为有限数字，用逗号分隔且至少一个');
      return;
    }
    setError(null);
    lab.actions.mutateDoc((dd) => ({
      ...dd,
      devices: dd.devices.map((x) => (x.id === d.id ? { ...x, candidatesDeg: nums } : x)),
    }));
  };
  const genIntegers = () => {
    if (![from, to].every(Number.isFinite) || from > to) {
      setError('整数区间要求 from ≤ to 且均为有限数');
      return;
    }
    const nums: number[] = [];
    for (let a = Math.round(from); a <= Math.round(to); a += 1) nums.push(a);
    setText(nums.join(', '));
    setError(null);
    lab.actions.mutateDoc((dd) => ({
      ...dd,
      devices: dd.devices.map((x) => (x.id === d.id ? { ...x, candidatesDeg: nums } : x)),
    }));
  };
  return (
    <div className="cand-editor">
      <span className="polar-field-label">候选角列表（度，有限非空）</span>
      <textarea
        className="cand-textarea"
        rows={2}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            commit();
          }
        }}
      />
      {error && <div className="err-box" style={{ padding: '4px 8px' }}>{error}</div>}
      <div className="btn-row" style={{ marginBottom: 4 }}>
        <input type="number" className="cand-range-input" aria-label="区间起点" value={from}
          onChange={(e) => setFrom(Number(e.target.value))} />
        <span className="polar-range-tilde">至</span>
        <input type="number" className="cand-range-input" aria-label="区间终点" value={to}
          onChange={(e) => setTo(Number(e.target.value))} />
        <button className="mini" onClick={genIntegers}>生成每个整数</button>
        <button className="mini" onClick={commit}>提交列表</button>
      </div>
      <div className="hint" style={{ margin: 0 }}>当前 {d.candidatesDeg.length} 个候选：[{d.candidatesDeg.slice(0, 8).join(', ')}{d.candidatesDeg.length > 8 ? ' …' : ''}]</div>
    </div>
  );
}

// ---------------- 校准情景 ----------------

export function PolarScenariosPanel({ lab }: { lab: PolarLabApi }) {
  const { doc } = lab;
  const add = () => {
    lab.actions.mutateDoc((d) => {
      const id = newPolarId('scn');
      const offsets: Record<string, number> = {};
      for (const dev of d.devices) offsets[dev.id] = 5;
      return {
        ...d,
        scenarios: [
          ...d.scenarios,
          { id, name: `离散偏差情景 ${d.scenarios.length}（逐片 +5° 示例）`, nominal: false, offsets },
        ],
      };
    });
  };
  return (
    <section className="panel">
      <SectionTitle extra={<span className="chip">含 1 个全零标称</span>}>校准情景（离散偏差）</SectionTitle>
      <div className="btn-row">
        <button onClick={add}>＋添加偏差情景</button>
      </div>
      <div className="scn-list">
        {doc!.scenarios.map((s) => (
          <details key={s.id} className={`scn-item ${s.nominal ? 'nominal' : ''}`} open={s.nominal}>
            <summary>
              <span className={`chip ${s.nominal ? 'chip-ok' : 'chip-warn'}`}>{s.nominal ? '标称·全零' : '偏差'}</span>
              <input
                className="name-input"
                value={s.name}
                disabled={s.nominal}
                onChange={(e) =>
                  lab.actions.mutateDoc((d) => ({
                    ...d,
                    scenarios: d.scenarios.map((x) => (x.id === s.id ? { ...x, name: e.target.value } : x)),
                  }))
                }
              />
              {!s.nominal && (
                <button
                  className="mini danger"
                  onClick={() =>
                    lab.actions.mutateDoc((d) => ({ ...d, scenarios: d.scenarios.filter((x) => x.id !== s.id) }))
                  }
                >
                  删
                </button>
              )}
            </summary>
            <div className="scn-offsets">
              {doc!.devices.map((dev) => (
                <NumField
                  key={dev.id}
                  label={`偏移 ${dev.label}（度）`}
                  step={1}
                  value={s.offsets[dev.id] ?? 0}
                  disabled={s.nominal}
                  onChange={(v) =>
                    lab.actions.mutateDoc((d) => ({
                      ...d,
                      scenarios: d.scenarios.map((x) =>
                        x.id === s.id ? { ...x, offsets: { ...x.offsets, [dev.id]: v } } : x),
                    }))
                  }
                />
              ))}
            </div>
          </details>
        ))}
      </div>
      <p className="hint">
        这些情景只代表已声明的离散角偏移，不构成连续公差区间覆盖；搜索时每个候选都要在全部情景上重算两源。
      </p>
    </section>
  );
}

// ---------------- 阈值与准则 + 校验 ----------------

export function PolarThresholdPanel({ lab }: { lab: PolarLabApi }) {
  const { doc, validation } = lab;
  const setL = (L: number) => lab.actions.mutateDoc((d) => ({ ...d, thresholds: { ...d.thresholds, L } }));
  const setU = (U: number) => lab.actions.mutateDoc((d) => ({ ...d, thresholds: { ...d.thresholds, U } }));
  return (
    <section className="panel">
      <SectionTitle>合格硬界与推荐准则</SectionTitle>
      <div className="device-fields">
        <NumField label="有用下限 L（0&lt;L≤1）" step={0.01} min={0} max={1} value={doc!.thresholds.L} onChange={setL} />
        <NumField label="干扰上限 U（0≤U&lt;1）" step={0.01} min={0} max={1} value={doc!.thresholds.U} onChange={setU} />
      </div>
      <div className="criterion-card">
        <div className="criterion-name">选定主准则：标称有用优先</div>
        <p className="hint" style={{ margin: '4px 0 0' }}>
          先在全部情景硬界合格的候选中最大化<strong>标称（全零）有用透过</strong>，
          再最小化<strong>最坏情景干扰漏光</strong>；目标差 ≤1e-10 视为数值并列，按候选列表索引稳定裁决。
          两个目标都不得放松任何情景的 L/U 硬界。
        </p>
      </div>
      {validation && !validation.ok && (
        <div className="err-box" style={{ marginTop: 8 }}>
          <strong>工程校验未通过，不能搜索：</strong>
          <ul style={{ margin: '4px 0 0 16px', padding: 0 }}>
            {validation.errors.map((e, i) => <li key={i}>{e}</li>)}
          </ul>
        </div>
      )}
      {validation && validation.warnings.length > 0 && (
        <div className="warn-box" style={{ marginTop: 8 }}>
          {validation.warnings.map((w, i) => <div key={i}>⚠ {w}</div>)}
        </div>
      )}
    </section>
  );
}

// ---------------- 逐片实验表 + 混合核验 ----------------

export function ChainExperimentPanel({ lab }: { lab: PolarLabApi }) {
  const chk = useMemo(() => unpolarizedChainCheck(), []);
  const live = lab.live;
  if (!live) return null;
  return (
    <section className="panel chain-panel">
      <SectionTitle>逐片实验 · 两源强度联动（当前画布角，零偏移）</SectionTitle>
      <div className="chain-table-wrap">
        <table className="stats-table chain-table">
          <thead>
            <tr>
              <th>器件（顺序）</th>
              <th>角度</th>
              <th className="num">有用 I</th>
              <th className="num">有用 DoP</th>
              <th className="num">干扰 I</th>
              <th className="num">干扰 DoP</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>入射（源总强度 1）</td>
              <td>—</td>
              <td className="num polar-useful">{fmtPower(live.initialUseful, 6)}</td>
              <td className="num">—</td>
              <td className="num polar-interf">{fmtPower(live.initialInterference, 6)}</td>
              <td className="num">—</td>
            </tr>
            {live.steps.map((s, i) => (
              <tr key={s.deviceId}>
                <td>{i + 1}. {s.label} <span className="polar-kind-tag">{s.kind === 'polarizer' ? '偏振片' : '延迟片'}</span></td>
                <td>{fmtPower(s.angleDeg, 1)}°{s.kind === 'retarder' ? ` δ=${fmtPower(s.deltaDeg, 0)}°` : ''}</td>
                <td className="num polar-useful">{fmtPower(s.usefulIntensity, 6)}</td>
                <td className="num">{s.usefulDop === null ? '—' : `${(s.usefulDop * 100).toFixed(1)}%`}</td>
                <td className="num polar-interf">{fmtPower(s.interferenceIntensity, 6)}</td>
                <td className="num">{s.interferenceDop === null ? '—' : `${(s.interferenceDop * 100).toFixed(1)}%`}</td>
              </tr>
            ))}
            <tr className="chain-final-row">
              <td><strong>出射</strong></td>
              <td>—</td>
              <td className="num polar-useful"><strong>{fmtPower(live.finalUseful, 6)}</strong></td>
              <td className="num">{live.finalUsefulDop === null ? '—（零强度）' : `${(live.finalUsefulDop * 100).toFixed(1)}%`}</td>
              <td className="num polar-interf"><strong>{fmtPower(live.finalInterference, 6)}</strong></td>
              <td className="num">{live.finalInterferenceDop === null ? '—（零强度）' : `${(live.finalInterferenceDop * 100).toFixed(1)}%`}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <div className="polar-check-box">
        <strong>未偏振混合光片链核验（矩阵实算，非亮暗标签）：</strong>
        <span className="polar-check-item">只过 0° 片：<b>{fmtPower(chk.onlyFirst, 12)}</b>（应 1/2）</span>
        <span className="polar-check-item">过 0°+90° 交叉片：<b>{fmtPower(chk.crossedPair, 12)}</b>（应 0）</span>
        <span className="polar-check-item">中间插 45°：<b>{fmtPower(chk.withMiddle45, 12)}</b>（应 1/8）</span>
      </div>
    </section>
  );
}
