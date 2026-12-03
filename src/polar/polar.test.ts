/**
 * 偏振引擎测试：
 * - 题给样例的两组准则精确数值（只能由输入算出，不按例名硬编码）；
 * - U 收紧到 0.04 后完整候选集无合格项，且重新核全部情景；
 * - 未偏振光经典片链 1/2、0、1/8，核实混合与片序；
 * - 矩阵语义：延迟片保强度、偏振片不增强、零强度不显示 DoP；
 * - 同候选逐情景硬界、并列索引稳定裁决、1e-10 待核带；
 * - JSON 读回重新传播复核。
 */
import { describe, expect, it } from 'vitest';
import {
  buildSamplePolarDoc,
  candidateCount,
  validatePolarDoc,
  type PolarProjectDoc,
} from './model';
import {
  evaluateCandidate,
  evaluateLiveChain,
  searchAll,
  unpolarizedChainCheck,
} from './search';
import {
  buildPolarExperimentJson,
  parsePolarExperiment,
  reverifyPolarBundle,
} from './experiment';
import {
  polarizerMatrix,
  retarderMatrix,
  applyDevice,
  buildCoherence,
  transmittedIntensity,
  degreeOfPolarization,
} from './matrix';

const approx = (got: number, want: number, tol = 1e-6): void => {
  expect(Math.abs(got - want)).toBeLessThanOrEqual(tol);
};

describe('题给样例：矩阵语义与精确数值', () => {
  const doc = buildSamplePolarDoc(0);
  expect(validatePolarDoc(doc).ok).toBe(true);
  expect(candidateCount(doc)).toBe(21);

  it('标称有用优先选出 #16（-24°）并给出题面全部数字', () => {
    const rec = searchAll(doc, 'nominal-useful-first', null, () => 0);
    expect(rec.status).toBe('complete');
    expect(rec.evaluated).toBe(21);
    expect(rec.winnerIndex).toBe(16); // -40 + 16 = -24
    expect(rec.winner?.angles['dev-analyzer']).toBe(-24);
    const w = rec.winner!;
    approx(w.nominalUseful, 0.834565, 5e-7);
    approx(w.worstUseful, 0.764960, 5e-7);
    approx(w.worstLeak, 0.192169, 5e-7);
    // 最坏情景身份：有用最坏在 -5 偏移（实际 -29°），干扰最坏在 +5 偏移（实际 -19°）
    expect(w.worstUsefulScenarioId).toBe('scn-0'); // offsets [-5,0,5] → id scn-0 是 -5
    expect(w.worstLeakScenarioId).toBe('scn-2'); // +5
    // 逐情景证据与题面一致
    const byId = Object.fromEntries(w.scenarios.map((s) => [s.scenarioId, s]));
    approx(byId['scn-1'].useful.intensity, 0.834565, 5e-7); // 标称 -24
    approx(byId['scn-0'].useful.intensity, 0.764960, 5e-7); // -29
    approx(byId['scn-2'].useful.intensity, 0.894005, 5e-7); // -19
    approx(byId['scn-1'].interference.intensity, 0.128428, 5e-6); // -24 vs 45
    approx(byId['scn-0'].interference.intensity, 0.075976, 5e-6); // -29
    approx(byId['scn-2'].interference.intensity, 0.192169, 5e-7); // -19
    // 全部硬界通过
    expect(w.status).toBe('qualified');
    expect(w.scenarios.every((s) => s.usefulVerdict === 'pass' && s.leakVerdict === 'pass')).toBe(true);
  });

  it('最坏干扰抑制优先选出 #3（-37°）并给出题面全部数字', () => {
    const rec = searchAll(doc, 'worst-leak-first', null, () => 0);
    expect(rec.status).toBe('complete');
    expect(rec.winnerIndex).toBe(3); // -40 + 3 = -37
    expect(rec.winner?.angles['dev-analyzer']).toBe(-37);
    const w = rec.winner!;
    approx(w.nominalUseful, 0.637819, 5e-7);
    approx(w.worstUseful, 0.552264, 5e-7);
    approx(w.worstLeak, 0.050603, 5e-7);
    expect(w.status).toBe('qualified');
    // -37 的有用最坏恰好来自 -5 偏移（实际 -42°，cos²42≈0.552264），裕量很小但为正
    expect(w.minUsefulMargin).toBeGreaterThan(0);
    expect(w.minUsefulMargin).toBeLessThan(0.01);
  });

  it('两个准则的赢家都在同一候选上逐情景满足 L/U', () => {
    for (const crit of ['nominal-useful-first', 'worst-leak-first'] as const) {
      const rec = searchAll(doc, crit);
      const w = rec.winner!;
      for (const s of w.scenarios) {
        expect(s.useful.intensity).toBeGreaterThanOrEqual(doc.thresholds.L - 1e-12);
        expect(s.interference.intensity).toBeLessThanOrEqual(doc.thresholds.U + 1e-12);
      }
    }
  });

  it('U 收紧到 0.04：完整候选集无合格项，且确认前重核全部情景', () => {
    const tight: PolarProjectDoc = structuredClone(doc);
    tight.thresholds.U = 0.04;
    expect(validatePolarDoc(tight).ok).toBe(true);
    const rec = searchAll(tight, 'nominal-useful-first');
    expect(rec.status).toBe('complete');
    expect(rec.evaluated).toBe(21); // 完整枚举，不是预算中断
    expect(rec.qualified).toHaveLength(0);
    expect(rec.winner).toBeNull();
    expect(rec.winnerIndex).toBeNull();
    // 最接近的候选也确实在某个情景越界：逐候选重核，全部至少一个 fail
    for (let i = 0; i < 21; i += 1) {
      const ev = evaluateCandidate(tight, i);
      expect(ev.status).toBe('rejected');
      const allRechecked = ev.scenarios.every(
        (s) => s.useful.intensity >= tight.thresholds.L - 1e-12 &&
          s.interference.intensity <= tight.thresholds.U + 1e-12,
      );
      expect(allRechecked).toBe(false);
    }
    // 抑制优先在新阈值下同样无合格
    const rec2 = searchAll(tight, 'worst-leak-first');
    expect(rec2.qualified).toHaveLength(0);
    expect(rec2.winner).toBeNull();
  });
});

describe('未偏振混合光片链核验（核实混合与片序，而非亮暗标签）', () => {
  it('只过 0° 片 = 1/2；过 0°+90° 交叉对 = 0；中间插 45° = 1/8', () => {
    const chk = unpolarizedChainCheck();
    approx(chk.onlyFirst, 0.5, 1e-12);
    approx(chk.crossedPair, 0, 1e-12);
    approx(chk.withMiddle45, 0.125, 1e-12);
  });

  it('片序敏感：45° 必须插在交叉片之间才有 1/8；放到交叉对之后仍为 0', () => {
    const j0 = buildCoherence([], 1);
    // [P0, P90, P45]：先交叉消光，末片无法恢复
    const reordered = applyDevice(
      applyDevice(applyDevice(j0, polarizerMatrix(0)), polarizerMatrix(90)),
      polarizerMatrix(45),
    );
    expect(Math.abs(transmittedIntensity(reordered))).toBeLessThan(1e-30);
    // [P0, P45, P90] 中 45° 位于中间 → 1/8（顺序不可交换）
    const middle = applyDevice(
      applyDevice(applyDevice(j0, polarizerMatrix(0)), polarizerMatrix(45)),
      polarizerMatrix(90),
    );
    expect(transmittedIntensity(middle)).toBeCloseTo(0.125, 12);
  });

  it('显式构造未偏振 J=I/2，过片后强度符合矩阵迹', () => {
    const j0 = buildCoherence([], 1);
    expect(transmittedIntensity(j0)).toBeCloseTo(1, 12);
    const after0 = applyDevice(j0, polarizerMatrix(0));
    expect(transmittedIntensity(after0)).toBeCloseTo(0.5, 12);
    const after90 = applyDevice(after0, polarizerMatrix(90));
    expect(Math.abs(transmittedIntensity(after90))).toBeLessThan(1e-30);
    const after45middle = applyDevice(applyDevice(applyDevice(j0, polarizerMatrix(0)), polarizerMatrix(45)), polarizerMatrix(90));
    expect(transmittedIntensity(after45middle)).toBeCloseTo(0.125, 12);
  });

  it('纯 0° 态过 0° 片强度 1、过 45° 片 0.5、过 90° 片约 0', () => {
    const e0 = { x: { re: 1, im: 0 }, y: { re: 0, im: 0 } };
    const j = buildCoherence([{ weight: 1, e: e0 }], 0);
    expect(transmittedIntensity(applyDevice(j, polarizerMatrix(0)))).toBeCloseTo(1, 12);
    expect(transmittedIntensity(applyDevice(j, polarizerMatrix(45)))).toBeCloseTo(0.5, 12);
    expect(Math.abs(transmittedIntensity(applyDevice(j, polarizerMatrix(90))))).toBeLessThan(1e-30);
  });
});

describe('器件算子性质', () => {
  it('延迟片保强度（任意方位/延迟）且为幺正', () => {
    const j = buildCoherence(
      [{ weight: 1, e: { x: { re: Math.SQRT1_2, im: 0 }, y: { re: Math.SQRT1_2, im: 0 } } }],
      0,
    );
    for (const [a, d] of [[0, 0], [30, 90], [-22.5, 137], [80, 45]] as const) {
      const m = retarderMatrix(a, d);
      const out = applyDevice(j, m);
      expect(transmittedIntensity(out)).toBeCloseTo(1, 12);
      // 幺正变换只改变偏振态不改变纯度：纯态过延迟片 DoP 仍为 1
      expect(degreeOfPolarization(out)).toBeCloseTo(1, 12);
    }
  });

  it('偏振片不增强度：任意 J 过 P 后 tr 不大于原 tr', () => {
    const j = buildCoherence(
      [
        { weight: 0.6, e: { x: { re: 1, im: 0 }, y: { re: 0, im: 0 } } },
        { weight: 0.25, e: { x: { re: 0, im: 0 }, y: { re: 1, im: 0 } } },
      ],
      0.15,
    );
    const before = transmittedIntensity(j);
    for (const a of [0, 17, 45, 88, 130]) {
      const after = transmittedIntensity(applyDevice(j, polarizerMatrix(a)));
      expect(after).toBeLessThanOrEqual(before + 1e-12);
    }
  });

  it('零强度时偏振度为 null（界面不得显示归一 DoP）', () => {
    const doc = buildSamplePolarDoc(0);
    // 把唯一器件换成 90° 片，有用源 0° 纯态 → 终强度数值零
    doc.devices[0].angleDeg = 90;
    doc.devices[0].adjustable = false;
    doc.devices[0].candidatesDeg = [];
    doc.scenarios = [{ id: 'n', name: '标称', nominal: true, offsets: { 'dev-analyzer': 0 } }];
    const live = evaluateLiveChain(doc);
    expect(live.finalUseful).toBeLessThan(1e-20);
    expect(live.finalUsefulDop).toBeNull();
  });
});

describe('搜索裁决与边界', () => {
  it('同一候选必须逐情景合格，不能逐情景另选角拼接', () => {
    const doc = buildSamplePolarDoc(0);
    const rec = searchAll(doc);
    // 赢家 -24 在三个情景上都合格；构造一个“逐情景最佳角拼接”的伪方案不应存在于候选中
    const winner = rec.winner!;
    expect(winner.scenarios).toHaveLength(3);
    for (const s of winner.scenarios) {
      expect(s.usefulVerdict).toBe('pass');
      expect(s.leakVerdict).toBe('pass');
    }
    // 候选 #20（-20°）仅在标称/部分情景看似更好，但 +5 情景漏光越界 → 整体 rejected
    const c20 = evaluateCandidate(doc, 20);
    expect(c20.angles['dev-analyzer']).toBe(-20);
    expect(c20.status).toBe('rejected');
    const bad = c20.scenarios.find((s) => s.leakVerdict === 'fail');
    expect(bad).toBeTruthy();
    expect(bad?.scenarioId).toBe('scn-2');
  });

  it('完整并列按候选索引稳定裁决（构造对称候选）', () => {
    const doc: PolarProjectDoc = buildSamplePolarDoc(0);
    // 单可调片，候选为对称角 [-30, 30]：对 0° 有用源标称有用相同；
    // 干扰 45° 下两候选的最坏漏光也对称相同（情景偏移全 0，仅标称）。
    doc.devices[0].candidatesDeg = [-30, 30];
    doc.scenarios = [{ id: 'n', name: '标称', nominal: true, offsets: { 'dev-analyzer': 0 } }];
    doc.thresholds = { L: 0.5, U: 0.9 };
    const recA = searchAll(doc, 'nominal-useful-first');
    expect(recA.winnerIndex).toBe(0); // 索引 0（-30）与 1（30）完整并列 → 取 0
    const recB = searchAll(doc, 'worst-leak-first');
    expect(recB.winnerIndex).toBe(0);
  });

  it('近界（差距 ≤1e-10）标记 review 而非直接合格', () => {
    const doc = buildSamplePolarDoc(0);
    // 选候选使某情景漏光恰好贴 U：直接把 U 设为 -24 候选在 scn-2 的最坏漏光值
    const c16 = evaluateCandidate(doc, 16);
    const worstLeak = c16.worstLeak; // 0.192169262...
    doc.thresholds.U = worstLeak; // gap = U - Ii = 0（浮点）→ review 带
    const ev = evaluateCandidate(doc, 16);
    expect(ev.status).toBe('review');
    expect(ev.scenarios.some((s) => s.leakVerdict === 'review')).toBe(true);
    // 稍微放宽 2e-10 以上 → 严格合格
    doc.thresholds.U = worstLeak + 2e-10;
    expect(evaluateCandidate(doc, 16).status).toBe('qualified');
    // 稍微收紧 2e-10 以上 → 拒绝
    doc.thresholds.U = worstLeak - 2e-10;
    expect(evaluateCandidate(doc, 16).status).toBe('rejected');
  });

  it('预算终止只覆盖部分候选并如实标记，不把未找到当无解', () => {
    const doc = buildSamplePolarDoc(0);
    const rec5 = searchAll(doc, 'nominal-useful-first', 5);
    expect(rec5.status).toBe('budget');
    expect(rec5.evaluated).toBe(5);
    expect(rec5.totalCandidates).toBe(21);
    expect(rec5.coverageText).toContain('不能称全局最优');
    expect(rec5.coverageText).toContain('仅覆盖 5/21');

    // 预算只覆盖第 1 个候选（-40°，在 L=0.55 下不合格）→ 无赢家，文案明确“尚未找到≠无解”
    const rec1 = searchAll(doc, 'nominal-useful-first', 1);
    expect(rec1.status).toBe('budget');
    expect(rec1.winner).toBeNull();
    expect(rec1.coverageText).toContain('尚未找到合格项');
    expect(rec1.coverageText).toContain('不等于“无解”');
  });
});

describe('实验 JSON 读回重新传播复核', () => {
  it('导出样例搜索+采用 → 解析 → 复核全部通过且赢家复现', () => {
    const doc = buildSamplePolarDoc(1234);
    const rec = searchAll(doc, 'nominal-useful-first', null, () => 5000);
    doc.recommendation = rec;
    const winner = rec.winner!;
    doc.confirmation = {
      kind: 'polar-confirmation',
      signature: rec.signature,
      criterion: rec.criterion,
      candidateIndex: winner.index,
      angles: winner.angles,
      adoptedAt: 6000,
      evidence: structuredClone(winner.scenarios),
      nominalUseful: winner.nominalUseful,
      worstUseful: winner.worstUseful,
      worstLeak: winner.worstLeak,
      L: doc.thresholds.L,
      U: doc.thresholds.U,
    };
    const json = JSON.stringify(buildPolarExperimentJson(doc, 7000));
    const bundle = parsePolarExperiment(json);
    const report = reverifyPolarBundle(bundle);
    expect(report.ok).toBe(true);
    expect(report.signatureMatches).toBe(true);
    expect(report.recomputedSearch?.winnerIndex).toBe(16);
    expect(report.recomputedAdoption?.status).toBe('qualified');
    const failed = report.items.filter((i) => !i.ok);
    expect(failed).toEqual([]);
  });

  it('读回后改阈值使历史确认不再合格：复核明确失败，不延续历史资格', () => {
    const doc = buildSamplePolarDoc(0);
    const rec = searchAll(doc);
    doc.recommendation = rec;
    doc.confirmation = {
      kind: 'polar-confirmation',
      signature: rec.signature,
      criterion: rec.criterion,
      candidateIndex: rec.winner!.index,
      angles: rec.winner!.angles,
      adoptedAt: 1,
      evidence: structuredClone(rec.winner!.scenarios),
      nominalUseful: rec.winner!.nominalUseful,
      worstUseful: rec.winner!.worstUseful,
      worstLeak: rec.winner!.worstLeak,
      L: doc.thresholds.L,
      U: doc.thresholds.U,
    };
    const bundle = parsePolarExperiment(JSON.stringify(buildPolarExperimentJson(doc, 1)));
    // 模拟文件读回后条件被收紧（新条件签名不同 + 硬界不过）
    bundle.doc.thresholds.U = 0.04;
    const report = reverifyPolarBundle(bundle);
    expect(report.ok).toBe(false);
    expect(report.recomputedAdoption?.status).toBe('rejected');
    expect(report.items.some((i) => i.name.includes('重新裁决') && !i.ok)).toBe(true);
  });
});
