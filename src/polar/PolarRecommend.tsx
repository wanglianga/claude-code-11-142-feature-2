/**
 * 偏振模式右栏：搜索控制、推荐页（准则/逐情景证据/最坏身份/L-U 裕量/覆盖）、
 * 任意候选临时预览对照、已确认方案、导入读回复核报告。
 * 关键纪律：完整枚举才称准则最优；预算/取消只报告已覆盖部分；预览不自动采用。
 */
import { useMemo, useState } from 'react';
import type { PolarLabApi } from './usePolarLab';
import { DEFAULT_SEARCH_BUDGET } from './usePolarLab';
import { CRITERION_INFO, type BoundVerdict, type CandidateEvaluation, type PolarRecommendation } from './model';
import { evaluateAngles, evaluateCandidate } from './search';
import type { PolarReverifyReport } from './experiment';
import { fmtPower, fmtTime } from '../ui/format';

// ---------------- 搜索控制 ----------------

export function SearchPanel({ lab }: { lab: PolarLabApi }) {
  const [budgetText, setBudgetText] = useState(String(DEFAULT_SEARCH_BUDGET));
  const [unlimited, setUnlimited] = useState(false);
  const invalid = !lab.validation?.ok;
  const progress = lab.progress;
  const pct = progress && progress.total > 0 ? Math.min(100, (progress.evaluated / progress.total) * 100) : 0;

  const onRun = () => {
    if (unlimited) {
      void lab.actions.runSearch(null);
      return;
    }
    const b = Math.floor(Number(budgetText));
    if (!Number.isFinite(b) || b < 1) {
      lab.actions.setSearchError('候选预算须为 ≥1 的整数，或勾选“不限预算（完整枚举）”');
      return;
    }
    void lab.actions.runSearch(b);
  };

  return (
    <section className="panel">
      <h2>搜索与确认方案</h2>
      <div className="budget-row">
        <label className="budget-check">
          <input type="checkbox" checked={unlimited} onChange={(e) => setUnlimited(e.target.checked)} />
          不限预算（完整枚举）
        </label>
        {!unlimited && (
          <label className="num-field budget-field">
            <span>候选预算（个）</span>
            <input type="number" min={1} step={1000} value={budgetText}
              onChange={(e) => setBudgetText(e.target.value)} />
          </label>
        )}
      </div>
      <div className="btn-row">
        <button className="primary" disabled={lab.searching || invalid} onClick={onRun}>
          {lab.searching ? '搜索中…' : '完整搜索推荐候选'}
        </button>
        <button disabled={!lab.searching} onClick={lab.actions.cancelSearch}>取消</button>
      </div>
      {invalid && <div className="err-box">工程校验未通过，请先修正左侧输入（见左下校验信息）。</div>}
      {lab.searching && progress && (
        <div className="search-progress">
          <div className="progress-bar"><div className="progress-fill" style={{ width: `${pct}%` }} /></div>
          <div className="progress-text">
            已枚举 {progress.evaluated}/{progress.total}（{pct.toFixed(1)}%）· 严格合格 {progress.qualified} · 待核 {progress.review}
          </div>
        </div>
      )}
      {lab.searchError && <div className="err-box">{lab.searchError}</div>}
      <p className="hint">
        每个候选是全部可调片的一组角；同一候选必须在所有校准情景下同时满足
        I<sub>有用</sub>≥L 且 I<sub>干扰</sub>≤U。搜索按「{CRITERION_INFO[lab.doc!.criterion].title}」裁决，
        并列按候选索引稳定取先。
      </p>
    </section>
  );
}

// ---------------- 裁决标记与证据表 ----------------

function VerdictMark({ v }: { v: BoundVerdict }) {
  if (v === 'pass') return <span className="verdict verdict-pass" title="该界通过（裕量 &gt; 1e-10）">✓</span>;
  if (v === 'fail') return <span className="verdict verdict-fail" title="越界（差距超过 1e-10）">✗</span>;
  return <span className="verdict verdict-review" title="距边界 ≤1e-10，数值不能可靠判定，标待核">?</span>;
}

function MarginCell({ gap }: { gap: number }) {
  const cls = gap > 1e-10 ? 'margin-ok' : gap < -1e-10 ? 'margin-bad' : 'margin-review';
  return <td className={`num ${cls}`}>{fmtPower(gap, 6)}</td>;
}

export function EvidenceTable({ ev, labelOf }: { ev: CandidateEvaluation; labelOf?: (id: string) => string }) {
  const nameOf = (id: string): string => labelOf?.(id) ?? id;
  return (
    <table className="evidence-table">
      <thead>
        <tr>
          <th>情景</th>
          <th className="num">有用 I</th>
          <th className="num">L 裕量</th>
          <th className="num">干扰 I</th>
          <th className="num">U 裕量</th>
        </tr>
      </thead>
      <tbody>
        {ev.scenarios.map((s) => (
          <tr key={s.scenarioId} className={s.nominal ? 'nominal-row' : ''}>
            <td>
              <div className="scn-name">{s.scenarioName}{s.nominal && <span className="chip chip-ok">标称</span>}</div>
              <div className="scn-offsets-line">
                {Object.entries(s.effectiveAngles).map(([id, a]) => (
                  <span key={id}>{nameOf(id)}: {fmtPower(a, 1)}°</span>
                ))}
              </div>
            </td>
            <td className="num polar-useful">
              {fmtPower(s.useful.intensity, 6)} <VerdictMark v={s.usefulVerdict} />
            </td>
            <MarginCell gap={s.usefulGap} />
            <td className="num polar-interf">
              {fmtPower(s.interference.intensity, 6)} <VerdictMark v={s.leakVerdict} />
            </td>
            <MarginCell gap={s.leakGap} />
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function StatusBadge({ status }: { status: CandidateEvaluation['status'] }) {
  if (status === 'qualified') return <span className="badge ok">合格</span>;
  if (status === 'review') return <span className="badge pending">近界待核</span>;
  return <span className="badge stale">越界</span>;
}

function RecStatusBadge({ rec }: { rec: PolarRecommendation }) {
  if (rec.status === 'complete') {
    return rec.winner
      ? <span className="badge ok">完整搜索 · 准则最优</span>
      : <span className="badge pending">完整搜索 · 无合格候选</span>;
  }
  if (rec.status === 'budget') return <span className="badge pending">预算终止 · 仅覆盖 {rec.evaluated}/{rec.totalCandidates}</span>;
  return <span className="badge pending">已取消 · 仅覆盖 {rec.evaluated}/{rec.totalCandidates}</span>;
}

// ---------------- 推荐主体 ----------------

function WinnerCard({ lab, rec }: { lab: PolarLabApi; rec: PolarRecommendation }) {
  const [msg, setMsg] = useState<{ ok: boolean; message: string } | null>(null);
  const w = rec.winner;
  if (!w) {
    return (
      <div className="no-winner-box">
        <strong>已覆盖候选中没有严格合格项。</strong>
        <p className="hint" style={{ margin: '4px 0 0' }}>
          {rec.status === 'complete'
            ? '完整候选集已全部核查：当前 L/U 下无合格候选（可收紧/放宽阈值或调整候选与器件后重新搜索）。'
            : '本次未完成完整搜索，“尚未找到”不等于无解；可提高预算或完整搜索后再下结论。'}
        </p>
        {rec.review.length > 0 && (
          <p className="hint" style={{ margin: '4px 0 0' }}>另有 {rec.review.length} 个候选处于 1e-10 近界带，标记待核。</p>
        )}
      </div>
    );
  }
  const angleText = Object.entries(w.angles)
    .map(([id, a]) => `${lab.doc?.devices.find((d) => d.id === id)?.label ?? id}=${fmtPower(a, 1)}°`)
    .join('，');
  return (
    <div className="winner-card">
      <div className="winner-head">
        <span className="winner-index">候选 #{w.index}</span>
        <StatusBadge status={w.status} />
      </div>
      <div className="winner-angles">采用角：{angleText}</div>
      <table className="stats-table winner-metrics">
        <tbody>
          <tr><td>标称有用透过（全零情景）</td><td className="num polar-useful"><strong>{fmtPower(w.nominalUseful, 6)}</strong></td></tr>
          <tr>
            <td>最坏有用透过（身份：{scenarioName(lab, w.worstUsefulScenarioId)}）</td>
            <td className="num polar-useful">{fmtPower(w.worstUseful, 6)}</td>
          </tr>
          <tr>
            <td>最坏干扰漏光（身份：{scenarioName(lab, w.worstLeakScenarioId)}）</td>
            <td className="num polar-interf">{fmtPower(w.worstLeak, 6)}</td>
          </tr>
          <tr><td>有用最小裕量 min(Iu−L)，L={fmtPower(lab.doc!.thresholds.L, 4)}</td>
            <MarginCell gap={w.minUsefulMargin} /></tr>
          <tr><td>干扰最小裕量 min(U−Ii)，U={fmtPower(lab.doc!.thresholds.U, 4)}</td>
            <MarginCell gap={w.minLeakMargin} /></tr>
        </tbody>
      </table>
      <EvidenceTable ev={w} labelOf={(id) => lab.doc?.devices.find((d) => d.id === id)?.label ?? id} />
      <div className="btn-row" style={{ marginTop: 8 }}>
        <button className="primary" onClick={() => {
          const r = lab.actions.adoptCandidate(w.index);
          setMsg(r);
        }}>采用此推荐方案</button>
        <button onClick={() => lab.actions.setPreview(w.index)}>临时预览对照</button>
      </div>
      {msg && <div className={msg.ok ? 'adopt-msg ok' : 'adopt-msg bad'}>{msg.message}</div>}
    </div>
  );
}

function scenarioName(lab: PolarLabApi, id: string): string {
  const s = lab.doc?.scenarios.find((x) => x.id === id);
  return s ? s.name : id;
}

const TABLE_ROW_CAP = 150;

function CandidateTable({ lab, evals, rec }: { lab: PolarLabApi; evals: CandidateEvaluation[] | null; rec: PolarRecommendation }) {
  const [nav, setNav] = useState('');
  const rows: CandidateEvaluation[] = evals ?? rec.qualified;
  const capped = rows.length > TABLE_ROW_CAP;
  const shown = rows.slice(0, TABLE_ROW_CAP);
  const goNav = () => {
    const i = Math.floor(Number(nav));
    if (Number.isFinite(i) && i >= 0 && i < rec.totalCandidates) lab.actions.setPreview(i);
  };
  return (
    <div className="cand-table-wrap">
      <div className="cand-nav">
        <span className="polar-field-label">任意候选索引对照：</span>
        <input type="number" min={0} max={Math.max(0, rec.totalCandidates - 1)} value={nav}
          placeholder={`0–${Math.max(0, rec.totalCandidates - 1)}`}
          onChange={(e) => setNav(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') goNav(); }} />
        <button className="mini" onClick={goNav}>预览</button>
        <span className="hint" style={{ margin: 0 }}>点击任意行也可临时预览</span>
      </div>
      <div className="cand-table-scroll">
        <table className="cand-table">
          <thead>
            <tr><th>#</th><th>角度</th><th className="num">标称有用</th><th className="num">最坏有用</th><th className="num">最坏漏光</th><th>状态</th></tr>
          </thead>
          <tbody>
            {shown.map((e) => (
              <tr
                key={e.index}
                className={lab.preview?.index === e.index ? 'cand-row previewing' : rec.winnerIndex === e.index ? 'cand-row winner' : 'cand-row'}
                onClick={() => lab.actions.setPreview(e.index)}
              >
                <td className="cand-idx">{e.index}{rec.winnerIndex === e.index && <span className="winner-flag">★</span>}</td>
                <td className="cand-angles">{Object.values(e.angles).map((a) => `${fmtPower(a, 0)}°`).join('/')}</td>
                <td className="num polar-useful">{fmtPower(e.nominalUseful, 6)}</td>
                <td className="num">{fmtPower(e.worstUseful, 6)}</td>
                <td className="num polar-interf">{fmtPower(e.worstLeak, 6)}</td>
                <td><StatusBadge status={e.status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {capped && <p className="hint">仅渲染前 {TABLE_ROW_CAP} 行（本次覆盖 {rows.length} 个）；用索引导航可预览任意候选。</p>}
      {!evals && <p className="hint">持久化记录仅保存合格候选明细；本次会话完整搜索后可查看全部已枚举候选。</p>}
    </div>
  );
}

export function RecommendationPanel({ lab }: { lab: PolarLabApi }) {
  const doc = lab.doc!;
  const { signature, recStale, sessionSearch } = lab;
  const committed = doc.recommendation ?? null;
  const sessionCurrent = sessionSearch && sessionSearch.signature === signature ? sessionSearch.rec : null;
  const rec = !recStale && committed ? committed : sessionCurrent;
  const evals = sessionSearch && sessionSearch.signature === signature ? sessionSearch.evals : null;
  const info = CRITERION_INFO[doc.criterion];

  return (
    <section className="panel rec-panel">
      <h2>推荐页 <span className="chip chip-criterion">{info.title}</span></h2>
      <p className="criterion-rule">{info.rule}</p>

      {recStale && (
        <div className="warn-box">
          <strong>旧推荐的当前资格已撤销。</strong>
          权重 / 候选 / 阈值 / 片序（或非可调片角）等影响证据的输入已变更，签名不一致；
          历史合格结论不得沿用，请重新完整搜索。
          {committed?.winner && (
            <details className="stale-evidence">
              <summary>查看旧搜索证据（候选 #{committed.winner.index}，已失效）</summary>
              <div className="stale-dim">
                <RecStatusBadge rec={committed} />
                <table className="stats-table">
                  <tbody>
                    <tr><td>旧标称有用</td><td className="num">{fmtPower(committed.winner.nominalUseful, 6)}</td></tr>
                    <tr><td>旧最坏有用</td><td className="num">{fmtPower(committed.winner.worstUseful, 6)}</td></tr>
                    <tr><td>旧最坏漏光</td><td className="num">{fmtPower(committed.winner.worstLeak, 6)}</td></tr>
                  </tbody>
                </table>
              </div>
            </details>
          )}
        </div>
      )}

      {!rec && !recStale && (
        <div className="rec-empty">
          <p>尚未执行搜索。</p>
          <p className="hint">在上方「搜索与确认方案」点击完整搜索：引擎将枚举全部候选，
            在同一候选上逐情景求两源透过，按所选准则给出可解释推荐与证据。</p>
        </div>
      )}

      {rec && (
        <div className="rec-body">
          <div className="rec-status-line"><RecStatusBadge rec={rec} /></div>
          <p className="coverage-text">{rec.coverageText}</p>
          <div className="coverage-stats">
            <span>实际覆盖 <b>{rec.evaluated}/{rec.totalCandidates}</b></span>
            <span>严格合格 <b className="polar-useful">{rec.qualified.length}</b></span>
            <span>近界待核 <b className="margin-review">{rec.review.length}</b></span>
            <span>越界 <b className="margin-bad">{rec.rejectedCount}</b></span>
            {rec.budget !== null && <span>预算 <b>{rec.budget}</b></span>}
          </div>
          <WinnerCard lab={lab} rec={rec} />
          <h3 className="cand-table-title">候选对照（点击行临时预览）</h3>
          <CandidateTable lab={lab} evals={evals} rec={rec} />
        </div>
      )}
    </section>
  );
}

// ---------------- 临时预览 ----------------

export function PreviewCard({ lab }: { lab: PolarLabApi }) {
  const [msg, setMsg] = useState<{ ok: boolean; message: string } | null>(null);
  const pv = lab.preview;
  const doc = lab.doc;
  const ev = useMemo(
    () => (pv && doc ? (pv.index >= 0 ? evaluateCandidate(doc, pv.index) : evaluateAngles(doc, pv.angles)) : null),
    [pv, doc],
  );
  if (!pv || !ev) return null;
  return (
    <section className="panel preview-panel">
      <h2>临时候选对照 #{pv.index}
        <button className="mini" style={{ marginLeft: 'auto' }} onClick={lab.actions.clearPreview}>取消预览</button>
      </h2>
      <div className="winner-angles">
        预览角：{Object.entries(ev.angles).map(([id, a]) => `${doc?.devices.find((d) => d.id === id)?.label ?? id}=${fmtPower(a, 1)}°`).join('，')}
      </div>
      <div className="preview-status"><StatusBadge status={ev.status} />
        <span className="hint" style={{ margin: 0 }}>
          最小有用裕量 {fmtPower(ev.minUsefulMargin, 6)} · 最小干扰裕量 {fmtPower(ev.minLeakMargin, 6)}
        </span>
      </div>
      <EvidenceTable ev={ev} labelOf={(id) => doc?.devices.find((d) => d.id === id)?.label ?? id} />
      <div className="btn-row" style={{ marginTop: 8 }}>
        <button
          className="primary"
          disabled={ev.status !== 'qualified'}
          title={ev.status === 'qualified' ? '采用该候选为确认方案' : '该候选未严格通过全部硬界或处于待核带'}
          onClick={() => {
            if (pv.index < 0) {
              setMsg({ ok: false, message: '自定义预览角没有候选索引，不能直接采用；请从候选列表选择。' });
              return;
            }
            const r = lab.actions.adoptCandidate(pv.index);
            setMsg(r);
          }}
        >
          采用此预览候选
        </button>
        <button onClick={lab.actions.clearPreview}>不采用，关闭</button>
      </div>
      {msg && <div className={msg.ok ? 'adopt-msg ok' : 'adopt-msg bad'}>{msg.message}</div>}
      <p className="hint">预览只用于对照，不会自动采用，也不会覆盖已有确认方案。</p>
    </section>
  );
}

// ---------------- 已确认方案 ----------------

export function ConfirmationCard({ lab }: { lab: PolarLabApi }) {
  const conf = lab.doc?.confirmation ?? null;
  if (!conf) return null;
  return (
    <section className="panel conf-panel">
      <h2>已确认采用方案
        <span className={lab.confStale ? 'badge pending' : 'badge ok'}>
          {lab.confStale ? '条件变更 · 资格失效' : '与当前输入一致'}
        </span>
      </h2>
      {lab.confStale && (
        <div className="err-box">
          确认时的输入签名与当前工程不一致：该方案不再被视为新条件下合格。请重新搜索并采用；本卡保留历史证据。
        </div>
      )}
      <table className="stats-table">
        <tbody>
          <tr><td>候选索引</td><td>#{conf.candidateIndex}</td></tr>
          <tr><td>准则</td><td>{CRITERION_INFO[conf.criterion].title}</td></tr>
          <tr><td>采用时间</td><td>{fmtTime(conf.adoptedAt)}</td></tr>
          <tr><td>采用角</td><td>{Object.entries(conf.angles).map(([id, a]) => `${lab.doc?.devices.find((d) => d.id === id)?.label ?? id}=${fmtPower(a, 1)}°`).join('，')}</td></tr>
          <tr><td>采用时标称有用 / 最坏有用</td><td className="num">{fmtPower(conf.nominalUseful, 6)} / {fmtPower(conf.worstUseful, 6)}</td></tr>
          <tr><td>采用时最坏漏光</td><td className="num">{fmtPower(conf.worstLeak, 6)}（L={conf.L}, U={conf.U}）</td></tr>
        </tbody>
      </table>
      <div className="btn-row">
        <button className="mini danger" onClick={lab.actions.clearConfirmation}>清除确认记录</button>
      </div>
      <p className="hint">导出的实验 JSON 含全部输入、采用角、准则与逐情景证据；导入后会重新传播并按 1e-10 复核。</p>
    </section>
  );
}

// ---------------- 导入复核报告 ----------------

export function ImportReportBox({ report, onClose }: { report: PolarReverifyReport; onClose: () => void }) {
  return (
    <section className={`panel import-report ${report.ok ? 'report-ok' : 'report-bad'}`}>
      <h2>实验 JSON 读回复核
        <span className={report.ok ? 'badge ok' : 'badge pending'}>{report.ok ? '复核通过' : '存在偏差/失效'}</span>
        <button className="mini" style={{ marginLeft: 'auto' }} onClick={onClose}>关闭</button>
      </h2>
      <ul className="report-items">
        {report.items.map((it, i) => (
          <li key={i} className={it.ok ? 'report-item ok' : 'report-item bad'}>
            <span>{it.ok ? '✓' : '✗'}</span>
            <div><strong>{it.name}</strong><div className="hint">{it.detail}</div></div>
          </li>
        ))}
      </ul>
    </section>
  );
}
