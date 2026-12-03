/**
 * 偏振设计的求值与搜索：
 * - 每个候选（所有可调片的一组角）必须在同一候选上逐情景、逐源求透过；
 * - 两源分别构造 J、分别传播，不相干分量绝不先加振幅；
 * - 硬界：所有情景 I_useful ≥ L 且 I_interference ≤ U；
 *   距边界 ≤ 1e-10 的裁决标记 review（待核），不先四舍五入；
 * - 交付准则固定为 nominal-useful-first（另实现 worst-leak-first 供引擎测试与复核对照）；
 * - 完整枚举后才能称“准则最优”；预算/取消只覆盖已枚举部分，如实报告覆盖。
 */
import {
  applyDevice,
  buildCoherence,
  degreeOfPolarization,
  JUDGE_EPS,
  polarizerMatrix,
  retarderMatrix,
  transmittedIntensity,
  type Mat2,
} from './matrix';
import {
  candidateAnglesAt,
  candidateCount,
  CHOSEN_CRITERION,
  iterCandidates,
  polarSignature,
  type BoundVerdict,
  type CandidateEvaluation,
  type CandidateStatus,
  type CalibrationScenario,
  type CriterionId,
  type PolarProjectDoc,
  type PolarRecommendation,
  type ScenarioEvidence,
  type SourceEvidence,
} from './model';

/** 边界裁决：gap = 实际值 − 界值（有用下界）或 界值 − 实际值（干扰上界） */
export function judgeGap(gap: number): BoundVerdict {
  if (!Number.isFinite(gap)) return 'review';
  if (gap > JUDGE_EPS) return 'pass';
  if (gap < -JUDGE_EPS) return 'fail';
  return 'review';
}

function deviceMatrix(d: PolarProjectDoc['devices'][number], angleDeg: number): Mat2 {
  return d.kind === 'polarizer'
    ? polarizerMatrix(angleDeg)
    : retarderMatrix(angleDeg, d.deltaDeg);
}

/** 用给定有效角序列把一个源的 J 送过整条器件链，记录逐片强度/偏振度 */
function propagateSource(
  doc: PolarProjectDoc,
  sourceIndex: 0 | 1,
  effectiveAngles: Record<string, number>,
): SourceEvidence {
  const src = doc.sources[sourceIndex];
  let j = buildCoherence(
    src.pure.map((p) => ({ weight: p.weight, e: p.e })),
    src.unpolarizedWeight,
  );
  const stepIntensities: number[] = [];
  const stepDops: Array<number | null> = [];
  for (const d of doc.devices) {
    const angle = effectiveAngles[d.id] ?? d.angleDeg;
    j = applyDevice(j, deviceMatrix(d, angle));
    stepIntensities.push(transmittedIntensity(j));
    stepDops.push(degreeOfPolarization(j));
  }
  return {
    intensity: transmittedIntensity(j),
    dop: degreeOfPolarization(j),
    stepIntensities,
    stepDops,
  };
}

/** 求某情景下两源的完整证据（同一组有效角、同一器件序） */
export function evaluateScenario(
  doc: PolarProjectDoc,
  scenario: CalibrationScenario,
  candidateAngles: Record<string, number>,
): ScenarioEvidence {
  const effectiveAngles: Record<string, number> = {};
  for (const d of doc.devices) {
    const base = d.adjustable ? (candidateAngles[d.id] ?? d.angleDeg) : d.angleDeg;
    const off = scenario.offsets[d.id] ?? 0;
    effectiveAngles[d.id] = base + off;
  }
  const useful = propagateSource(doc, 0, effectiveAngles);
  const interference = propagateSource(doc, 1, effectiveAngles);
  const L = doc.thresholds.L;
  const U = doc.thresholds.U;
  const usefulGap = useful.intensity - L;
  const leakGap = U - interference.intensity;
  return {
    scenarioId: scenario.id,
    scenarioName: scenario.name,
    nominal: scenario.nominal,
    effectiveAngles,
    offsets: { ...scenario.offsets },
    useful,
    interference,
    usefulGap,
    leakGap,
    usefulVerdict: judgeGap(usefulGap),
    leakVerdict: judgeGap(leakGap),
  };
}

function aggregateStatus(ev: ScenarioEvidence[]): CandidateStatus {
  let review = false;
  for (const e of ev) {
    if (e.usefulVerdict === 'fail' || e.leakVerdict === 'fail') return 'rejected';
    if (e.usefulVerdict === 'review' || e.leakVerdict === 'review') review = true;
  }
  return review ? 'review' : 'qualified';
}

/** 评估任意一组候选角（供候选枚举、临时预览与采用证据复核共用） */
export function evaluateAngles(
  doc: PolarProjectDoc,
  angles: Record<string, number>,
  index = -1,
): CandidateEvaluation {
  const scenarios = doc.scenarios.map((s) => evaluateScenario(doc, s, angles));
  const nominal = scenarios.find((s) => s.nominal) ?? scenarios[0];
  let worstUseful = Infinity;
  let worstUsefulScenarioId = scenarios[0]?.scenarioId ?? '';
  let worstLeak = -Infinity;
  let worstLeakScenarioId = scenarios[0]?.scenarioId ?? '';
  let minUsefulMargin = Infinity;
  let minLeakMargin = Infinity;
  scenarios.forEach((s) => {
    if (s.useful.intensity < worstUseful) {
      worstUseful = s.useful.intensity;
      worstUsefulScenarioId = s.scenarioId;
    }
    if (s.interference.intensity > worstLeak) {
      worstLeak = s.interference.intensity;
      worstLeakScenarioId = s.scenarioId;
    }
    if (s.usefulGap < minUsefulMargin) minUsefulMargin = s.usefulGap;
    if (s.leakGap < minLeakMargin) minLeakMargin = s.leakGap;
  });
  return {
    index,
    angles: { ...angles },
    status: aggregateStatus(scenarios),
    scenarios,
    nominalUseful: nominal?.useful.intensity ?? 0,
    worstUseful: Number.isFinite(worstUseful) ? worstUseful : 0,
    worstUsefulScenarioId,
    worstLeak: Number.isFinite(worstLeak) ? worstLeak : 0,
    worstLeakScenarioId,
    minUsefulMargin: Number.isFinite(minUsefulMargin) ? minUsefulMargin : 0,
    minLeakMargin: Number.isFinite(minLeakMargin) ? minLeakMargin : 0,
  };
}

/** 评估规范枚举中的第 index 个候选 */
export function evaluateCandidate(doc: PolarProjectDoc, index: number): CandidateEvaluation {
  return evaluateAngles(doc, candidateAnglesAt(doc, index), index);
}

/**
 * 准则比较：返回 a 相对 b 是否更优（严格）。
 * 目标差在 1e-10 带内视为数值并列；调用方按索引升序遍历且并列时保留先到者，
 * 即实现“完整并列按候选列表索引稳定裁决”。
 */
export function criterionBetter(
  a: CandidateEvaluation,
  b: CandidateEvaluation,
  criterion: CriterionId,
): boolean {
  const cmpHigher = (x: number, y: number): number => {
    const d = x - y;
    if (Math.abs(d) <= JUDGE_EPS) return 0;
    return d > 0 ? 1 : -1; // 1 = x 更优（越大越好）
  };
  const cmpLower = (x: number, y: number): number => {
    const d = x - y;
    if (Math.abs(d) <= JUDGE_EPS) return 0;
    return d < 0 ? 1 : -1; // 1 = x 更优（越小越好）
  };
  if (criterion === 'nominal-useful-first') {
    const p = cmpHigher(a.nominalUseful, b.nominalUseful);
    if (p !== 0) return p > 0;
    const s = cmpLower(a.worstLeak, b.worstLeak);
    if (s !== 0) return s > 0;
    return false; // 完整并列：保留索引更小的 b（调用方顺序保证）
  }
  // worst-leak-first
  const p = cmpLower(a.worstLeak, b.worstLeak);
  if (p !== 0) return p > 0;
  const s = cmpHigher(a.nominalUseful, b.nominalUseful);
  if (s !== 0) return s > 0;
  return false;
}

/** 在已按索引升序排列的合格候选中选出准则赢家（并列取最小索引） */
export function selectWinner(
  qualified: CandidateEvaluation[],
  criterion: CriterionId,
): CandidateEvaluation | null {
  if (qualified.length === 0) return null;
  let best = qualified[0];
  for (let i = 1; i < qualified.length; i += 1) {
    if (criterionBetter(qualified[i], best, criterion)) best = qualified[i];
  }
  return best;
}

export interface SearchProgress {
  evaluated: number;
  total: number;
  qualified: number;
  review: number;
}

export interface SearchRunOptions {
  criterion?: CriterionId;
  /** 最多枚举多少个候选；null/undefined 表示完整枚举 */
  budget?: number | null;
  /** 取消标志（异步运行时在分块间检查） */
  isCancelled?: () => boolean;
  onProgress?: (p: SearchProgress) => void;
  /** 异步分块大小（每处理多少候选让出一次主线程） */
  chunkSize?: number;
  yieldToEventLoop?: () => Promise<void>;
  now?: () => number;
}

function coverageText(
  status: PolarRecommendation['status'],
  evaluated: number,
  total: number,
  qualifiedCount: number,
  winner: CandidateEvaluation | null,
  scenarioCount: number,
): string {
  if (status === 'complete') {
    return `完整搜索：已枚举全部 ${evaluated}/${total} 个候选，每个候选均在同一组角上逐 ${scenarioCount} 个情景核查两源硬界；严格合格 ${qualifiedCount} 个。${
      winner
        ? `按准则选定候选 #${winner.index}。该结论仅在本次完整覆盖下可称准则最优。`
        : '完整候选集内无严格合格项（近界待核项见列表）；这是完整搜索结论，不是预算中断。'
    }`;
  }
  const reason = status === 'canceled' ? '搜索已取消' : `达到候选预算 ${evaluated}`;
  return `${reason}：仅覆盖 ${evaluated}/${total} 个候选（${((evaluated / Math.max(1, total)) * 100).toFixed(1)}%）。` +
    `当前已枚举部分中有严格合格 ${qualifiedCount} 个${winner ? `，当前准则最优为候选 #${winner.index}（仅代表已覆盖部分）` : '，尚未找到合格项'}。` +
    '未完成完整搜索，不能称全局最优；“尚未找到”不等于“无解”。';
}

function finalizeRecommendation(
  doc: PolarProjectDoc,
  criterion: CriterionId,
  evals: CandidateEvaluation[],
  status: PolarRecommendation['status'],
  budget: number | null,
  startedAt: number,
  finishedAt: number,
): PolarRecommendation {
  const total = candidateCount(doc);
  const qualified = evals.filter((e) => e.status === 'qualified');
  const review = evals.filter((e) => e.status === 'review');
  const winner = selectWinner(qualified, criterion);
  return {
    kind: 'polar-search',
    signature: polarSignature(doc),
    criterion,
    status,
    totalCandidates: total,
    evaluated: evals.length,
    budget,
    qualified,
    review,
    rejectedCount: evals.length - qualified.length - review.length,
    winnerIndex: winner ? winner.index : null,
    winner,
    coverageText: coverageText(status, evals.length, total, qualified.length, winner, doc.scenarios.length),
    startedAt,
    finishedAt,
  };
}

/** 同步完整搜索（引擎测试、JSON 读回复核使用） */
export function searchAll(
  doc: PolarProjectDoc,
  criterion: CriterionId = doc.criterion ?? CHOSEN_CRITERION,
  maxCandidates: number | null = null,
  now: () => number = () => Date.now(),
): PolarRecommendation {
  const startedAt = now();
  const evals: CandidateEvaluation[] = [];
  let stoppedByBudget = false;
  for (const { index, angles } of iterCandidates(doc)) {
    if (maxCandidates !== null && evals.length >= maxCandidates) {
      stoppedByBudget = true;
      break;
    }
    evals.push(evaluateAngles(doc, angles, index));
  }
  const total = candidateCount(doc);
  const status: PolarRecommendation['status'] =
    evals.length >= total && !stoppedByBudget ? 'complete' : 'budget';
  return finalizeRecommendation(doc, criterion, evals, status, maxCandidates, startedAt, now());
}

const defaultYield = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * 异步分块搜索（UI 使用）：每 chunkSize 个候选让出主线程并回报进度；
 * 支持取消与候选预算。返回推荐结论与本次实际枚举的全部候选证据
 * （推荐只含合格/待核赢家证据，evals 供候选对照页任意查看）。
 * 结果只基于调用方传入的 doc 快照，不触碰外部状态。
 */
export async function runSearchAsync(
  doc: PolarProjectDoc,
  opts: SearchRunOptions = {},
): Promise<{ rec: PolarRecommendation; evals: CandidateEvaluation[] }> {
  const criterion = opts.criterion ?? doc.criterion ?? CHOSEN_CRITERION;
  const chunkSize = opts.chunkSize ?? 256;
  const yieldLoop = opts.yieldToEventLoop ?? defaultYield;
  const now = opts.now ?? (() => Date.now());
  const startedAt = now();
  const total = candidateCount(doc);
  const evals: CandidateEvaluation[] = [];
  let status: PolarRecommendation['status'] = 'complete';

  for (const { index, angles } of iterCandidates(doc)) {
    if (opts.isCancelled?.()) {
      status = 'canceled';
      break;
    }
    if (opts.budget !== null && opts.budget !== undefined && evals.length >= opts.budget) {
      status = 'budget';
      break;
    }
    evals.push(evaluateAngles(doc, angles, index));
    if (evals.length % chunkSize === 0) {
      opts.onProgress?.({
        evaluated: evals.length,
        total,
        qualified: evals.filter((e) => e.status === 'qualified').length,
        review: evals.filter((e) => e.status === 'review').length,
      });
      await yieldLoop();
      if (opts.isCancelled?.()) {
        status = 'canceled';
        break;
      }
    }
  }

  if (status === 'complete' && evals.length < total) status = 'budget';
  const rec = finalizeRecommendation(
    doc,
    criterion,
    evals,
    status,
    opts.budget ?? null,
    startedAt,
    now(),
  );
  opts.onProgress?.({
    evaluated: rec.evaluated,
    total,
    qualified: rec.qualified.length,
    review: rec.review.length,
  });
  return { rec, evals };
}

/**
 * 逐片实验：直接用器件链当前 angleDeg（不加情景偏移）求两源联动强度。
 * 返回每个源“入射 + 逐片后”的强度/偏振度序列。
 */
export interface LiveChainStep {
  deviceId: string;
  label: string;
  kind: string;
  angleDeg: number;
  deltaDeg: number;
  usefulIntensity: number;
  usefulDop: number | null;
  interferenceIntensity: number;
  interferenceDop: number | null;
}

export interface LiveChain {
  initialUseful: number;
  initialInterference: number;
  finalUseful: number;
  finalInterference: number;
  finalUsefulDop: number | null;
  finalInterferenceDop: number | null;
  steps: LiveChainStep[];
}

export function evaluateLiveChain(doc: PolarProjectDoc): LiveChain {
  const angleMap: Record<string, number> = {};
  for (const d of doc.devices) angleMap[d.id] = d.angleDeg;
  const u = propagateSource(doc, 0, angleMap);
  const i = propagateSource(doc, 1, angleMap);
  const steps: LiveChainStep[] = doc.devices.map((d, k) => ({
    deviceId: d.id,
    label: d.label,
    kind: d.kind,
    angleDeg: d.angleDeg,
    deltaDeg: d.deltaDeg,
    usefulIntensity: u.stepIntensities[k],
    usefulDop: u.stepDops[k],
    interferenceIntensity: i.stepIntensities[k],
    interferenceDop: i.stepDops[k],
  }));
  return {
    initialUseful: transmittedIntensity(
      buildCoherence(doc.sources[0].pure.map((p) => ({ weight: p.weight, e: p.e })), doc.sources[0].unpolarizedWeight),
    ),
    initialInterference: transmittedIntensity(
      buildCoherence(doc.sources[1].pure.map((p) => ({ weight: p.weight, e: p.e })), doc.sources[1].unpolarizedWeight),
    ),
    finalUseful: u.intensity,
    finalInterference: i.intensity,
    finalUsefulDop: u.dop,
    finalInterferenceDop: i.dop,
    steps,
  };
}

/** 教学核验：未偏振源过 [P0, P45, P90] 链的三个关键值（由矩阵算出，不按标签硬编码） */
export function unpolarizedChainCheck(): {
  onlyFirst: number;
  crossedPair: number;
  withMiddle45: number;
} {
  const unpolarizedSource: PolarProjectDoc['sources'][0] = {
    id: 'chk-unpol',
    role: 'useful',
    name: '未偏振核验源',
    pure: [],
    unpolarizedWeight: 1,
  };
  const mkDoc = (angles: number[]): PolarProjectDoc => ({
    id: 'chk',
    name: 'chk',
    sources: [unpolarizedSource, { ...unpolarizedSource, id: 'chk-2', role: 'interference' }],
    devices: angles.map((a, k) => ({
      id: `p${k}`,
      kind: 'polarizer' as const,
      label: `P${a}`,
      angleDeg: a,
      deltaDeg: 0,
      adjustable: false,
      candidatesDeg: [],
    })),
    scenarios: [{ id: 'n', name: 'n', nominal: true, offsets: {} }],
    thresholds: { L: 0, U: 1 },
    criterion: CHOSEN_CRITERION,
    recommendation: null,
    confirmation: null,
    createdAt: 0,
    updatedAt: 0,
  });
  const onlyFirst = evaluateLiveChain(mkDoc([0])).finalUseful;
  const crossedPair = evaluateLiveChain(mkDoc([0, 90])).finalUseful;
  const withMiddle45 = evaluateLiveChain(mkDoc([0, 45, 90])).finalUseful;
  return { onlyFirst, crossedPair, withMiddle45 };
}
