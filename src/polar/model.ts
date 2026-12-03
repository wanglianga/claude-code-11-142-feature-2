/**
 * 偏振设计模式的数据模型：
 * - PolarSource：一个源 = 若干互不相干纯态（复单位向量 e + 非负权重）+ 未偏振权重；
 * - PolarDevice：按序排列的偏振片 / 理想延迟片（角度用度，计算时转弧度）；
 * - 可调项至多 3 片，每片带有限非空候选角列表；
 * - CalibrationScenario：有限离散校准情景，逐片给出确定角偏移；恰含一个全零标称情景；
 * - 阈值 L/U 与开发者选定的唯一推荐主准则。
 *
 这些情景只代表已声明的离散偏差，不冒充连续公差区间。
 */
import type { CVec2 } from './matrix';
import { JUDGE_EPS } from './matrix';

export type SourceRole = 'useful' | 'interference';

export interface PureComponent {
  id: string;
  /** 非负权重 w_k */
  weight: number;
  /** 复二维单位向量 e（分量为复数；UI 可编辑实/虚部） */
  e: CVec2;
}

export interface PolarSource {
  id: string;
  role: SourceRole;
  name: string;
  /** 各纯态分量（互不相干，权重和与 unpolarizedWeight 合计为 1） */
  pure: PureComponent[];
  /** 未偏振部分权重 wu */
  unpolarizedWeight: number;
}

export type PolarDeviceKind = 'polarizer' | 'retarder';

export interface PolarDevice {
  id: string;
  kind: PolarDeviceKind;
  label: string;
  /** 基准方位角（度）；可调片在搜索时由候选角覆盖，画布逐片实验直接用此角 */
  angleDeg: number;
  /** 仅延迟片：延迟量 δ（度） */
  deltaDeg: number;
  /** 是否为可调项（全文档至多 3 个 true） */
  adjustable: boolean;
  /** 可调片的有限非空候选角列表（度）；非可调片忽略 */
  candidatesDeg: number[];
}

export interface CalibrationScenario {
  id: string;
  name: string;
  /** 标称情景标记；全文档恰有一个 true，且其 offsets 必须全为 0 */
  nominal: boolean;
  /** 逐器件角偏移（度）；缺失器件按 0 处理 */
  offsets: Record<string, number>;
}

/** 开发者为应用确定的唯一可解释推荐主准则（使用者不切换底层算法） */
export type CriterionId = 'nominal-useful-first' | 'worst-leak-first';

export const CHOSEN_CRITERION: CriterionId = 'nominal-useful-first';

export const CRITERION_INFO: Record<
  CriterionId,
  { title: string; short: string; rule: string }
> = {
  'nominal-useful-first': {
    title: '标称有用优先',
    short: '先最大化标称（全零偏移）有用透过，再压低最坏情景干扰漏光；完整并列按候选列表索引稳定裁决',
    rule: '合格候选中：① 标称有用强度降序；② 最坏干扰漏光升序；目标差 ≤1e-10 视为数值并列，取候选索引更小者。',
  },
  'worst-leak-first': {
    title: '最坏干扰抑制优先',
    short: '先最小化最坏情景干扰漏光，再提高标称有用透过；完整并列按候选列表索引稳定裁决',
    rule: '合格候选中：① 最坏干扰漏光升序；② 标称有用强度降序；目标差 ≤1e-10 视为数值并列，取候选索引更小者。',
  },
};

export interface PolarThresholds {
  /** 有用强度硬下界：0 < L ≤ 1，所有情景均须 I_useful ≥ L */
  L: number;
  /** 干扰强度硬上界：0 ≤ U < 1，所有情景均须 I_interference ≤ U */
  U: number;
}

/** 一次完整偏振工程文档（源混合 + 器件链 + 候选/情景/阈值 + 保存的搜索与确认） */
export interface PolarProjectDoc {
  id: string;
  name: string;
  sources: [PolarSource, PolarSource];
  devices: PolarDevice[];
  scenarios: CalibrationScenario[];
  thresholds: PolarThresholds;
  criterion: CriterionId;
  /** 最近一次搜索结果（证据快照；签名不匹配即视为旧条件产物） */
  recommendation: PolarRecommendation | null;
  /** 用户明确采用的确认方案（独立于预览；取消预览/搜索不覆盖它） */
  confirmation: PolarConfirmation | null;
  createdAt: number;
  updatedAt: number;
}

/** 单个情景下单个源的传播证据 */
export interface SourceEvidence {
  /** 最终透过强度 tr(J) */
  intensity: number;
  /** 归一偏振度；零强度为 null */
  dop: number | null;
  /** 逐片后强度（含初始，供逐片实验表） */
  stepIntensities: number[];
  /** 逐片后偏振度（零强度位置 null） */
  stepDops: Array<number | null>;
}

export interface ScenarioEvidence {
  scenarioId: string;
  scenarioName: string;
  nominal: boolean;
  /** 本情景每片实际使用角（度）= 候选/基准角 + 偏移 */
  effectiveAngles: Record<string, number>;
  offsets: Record<string, number>;
  useful: SourceEvidence;
  interference: SourceEvidence;
  /** 有用裕量 Iu - L（每情景） */
  usefulGap: number;
  /** 干扰裕量 U - Ii（每情景） */
  leakGap: number;
  usefulVerdict: BoundVerdict;
  leakVerdict: BoundVerdict;
}

export type BoundVerdict = 'pass' | 'fail' | 'review';
export type CandidateStatus = 'qualified' | 'rejected' | 'review';

export interface CandidateEvaluation {
  /** 规范候选枚举中的稳定索引（笛卡尔积顺序） */
  index: number;
  /** 该候选给各可调片的角（度） */
  angles: Record<string, number>;
  status: CandidateStatus;
  scenarios: ScenarioEvidence[];
  /** 标称情景有用透过 */
  nominalUseful: number;
  /** 所有情景中最小有用透过 */
  worstUseful: number;
  worstUsefulScenarioId: string;
  /** 所有情景中最大干扰漏光 */
  worstLeak: number;
  worstLeakScenarioId: string;
  /** min_s(Iu_s - L) */
  minUsefulMargin: number;
  /** min_s(U - Ii_s) */
  minLeakMargin: number;
}

export type SearchStatus = 'complete' | 'canceled' | 'budget';

export interface PolarRecommendation {
  kind: 'polar-search';
  signature: string;
  criterion: CriterionId;
  status: SearchStatus;
  /** 候选总数（笛卡尔积） */
  totalCandidates: number;
  /** 实际枚举数（预算/取消时 < total） */
  evaluated: number;
  budget: number | null;
  /** 已枚举候选中的严格合格项（索引升序） */
  qualified: CandidateEvaluation[];
  /** 近界待核候选（无 fail 但有 1e-10 带内裁决） */
  review: CandidateEvaluation[];
  rejectedCount: number;
  /** 按所选准则在“已枚举合格项”中选出的赢家索引；无严格合格项为 null */
  winnerIndex: number | null;
  winner: CandidateEvaluation | null;
  /** 覆盖说明，供界面如实陈述 */
  coverageText: string;
  startedAt: number;
  finishedAt: number;
}

export interface PolarConfirmation {
  kind: 'polar-confirmation';
  signature: string;
  criterion: CriterionId;
  candidateIndex: number;
  angles: Record<string, number>;
  adoptedAt: number;
  /** 采用时逐情景证据快照 */
  evidence: ScenarioEvidence[];
  nominalUseful: number;
  worstUseful: number;
  worstLeak: number;
  L: number;
  U: number;
}

// ---------------- id 与样例 ----------------

let idCounter = 0;
export function newPolarId(prefix: string): string {
  idCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${idCounter}-${Math.floor(Math.random() * 1e6).toString(36)}`;
}

/**
 * 题给随项目样例（所有数值只能由输入算出，测试中另行断言）：
 * 有用源 = 0° 纯线偏振（总强度 1）；干扰源 = 45° 纯线偏振；
 * 仅一片可调分析偏振片，候选 -40..-20 每个整数；
 * 校准偏移 -5、0、5（其中 0 为唯一全零标称情景）；L=0.55、U=0.20；
 * 主准则 = 标称有用优先。
 */
export function buildSamplePolarDoc(now = Date.now()): PolarProjectDoc {
  const analyzerId = 'dev-analyzer';
  const offsets = [-5, 0, 5];
  return {
    id: newPolarId('polar'),
    name: '偏振抑制样例（0°有用 / 45°干扰）',
    sources: [
      {
        id: 'src-useful',
        role: 'useful',
        name: '有用光',
        pure: [
          {
            id: 'comp-useful-0',
            weight: 1,
            e: { x: { re: 1, im: 0 }, y: { re: 0, im: 0 } },
          },
        ],
        unpolarizedWeight: 0,
      },
      {
        id: 'src-interf',
        role: 'interference',
        name: '杂散光',
        pure: [
          {
            id: 'comp-interf-45',
            weight: 1,
            e: {
              x: { re: Math.SQRT1_2, im: 0 },
              y: { re: Math.SQRT1_2, im: 0 },
            },
          },
        ],
        unpolarizedWeight: 0,
      },
    ],
    devices: [
      {
        id: analyzerId,
        kind: 'polarizer',
        label: '可调分析片 A',
        angleDeg: -24,
        deltaDeg: 0,
        adjustable: true,
        candidatesDeg: Array.from({ length: 21 }, (_, i) => -40 + i),
      },
    ],
    scenarios: offsets.map((off, i) => ({
      id: `scn-${i}`,
      name: off === 0 ? '标称情景（零偏移）' : `偏移 ${off > 0 ? '+' : ''}${off}°`,
      nominal: off === 0,
      offsets: { [analyzerId]: off },
    })),
    thresholds: { L: 0.55, U: 0.2 },
    criterion: CHOSEN_CRITERION,
    recommendation: null,
    confirmation: null,
    createdAt: now,
    updatedAt: now,
  };
}

/** 空白工程（默认含一片固定偏振片与两个源，便于上手） */
export function buildBlankPolarDoc(now = Date.now()): PolarProjectDoc {
  const p1 = 'dev-p1';
  return {
    id: newPolarId('polar'),
    name: '新偏振设计工程',
    sources: [
      {
        id: 'src-useful',
        role: 'useful',
        name: '有用光',
        pure: [
          { id: 'comp-u', weight: 1, e: { x: { re: 1, im: 0 }, y: { re: 0, im: 0 } } },
        ],
        unpolarizedWeight: 0,
      },
      {
        id: 'src-interference',
        role: 'interference',
        name: '干扰光',
        pure: [
          {
            id: 'comp-i',
            weight: 1,
            e: { x: { re: Math.SQRT1_2, im: 0 }, y: { re: Math.SQRT1_2, im: 0 } },
          },
        ],
        unpolarizedWeight: 0,
      },
    ],
    devices: [
      {
        id: p1,
        kind: 'polarizer',
        label: '偏振片 P1',
        angleDeg: 0,
        deltaDeg: 0,
        adjustable: false,
        candidatesDeg: [0, 15, 30, 45, 60, 75, 90],
      },
    ],
    scenarios: [
      { id: 'scn-nominal', name: '标称情景（零偏移）', nominal: true, offsets: { [p1]: 0 } },
    ],
    thresholds: { L: 0.5, U: 0.5 },
    criterion: CHOSEN_CRITERION,
    recommendation: null,
    confirmation: null,
    createdAt: now,
    updatedAt: now,
  };
}

// ---------------- 规范签名（任何影响证据的输入变化都换签名） ----------------

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`;
}

/**
 * 评估相关输入的内容签名：源混合、器件类型/顺序/角度/延迟/候选、
 * 情景偏移、L/U、准则。不含工程名、时间戳与已存结果本身。
 */
export function polarSignature(doc: PolarProjectDoc): string {
  const relevant = {
    sources: doc.sources.map((s) => ({
      role: s.role,
      pure: s.pure.map((p) => ({ w: p.weight, ex: p.e.x, ey: p.e.y })),
      wu: s.unpolarizedWeight,
    })),
    devices: doc.devices.map((d) => ({
      id: d.id,
      kind: d.kind,
      // 可调片的搜索角由候选列表覆盖，画布当前角只是逐片实验位，不进搜索签名；
      // 非可调片的基准角是情景偏移的基准，必须进签名。
      angle: d.adjustable ? null : d.angleDeg,
      delta: d.deltaDeg,
      adj: d.adjustable,
      cand: d.adjustable ? d.candidatesDeg : [],
    })),
    scenarios: doc.scenarios.map((s) => ({ nominal: s.nominal, offsets: s.offsets })),
    L: doc.thresholds.L,
    U: doc.thresholds.U,
    criterion: doc.criterion,
  };
  // 简单稳定哈希（FNV-1a 64 位内取 32 位），签名只用于变更比对，不用于安全
  const text = stableStringify(relevant);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `psig-${h.toString(16).padStart(8, '0')}-${text.length}`;
}

// ---------------- 候选枚举（笛卡尔积，稳定索引） ----------------

export interface AdjustableBinding {
  deviceId: string;
  candidates: number[];
}

/** 按器件链顺序取可调片（至多 3） */
export function adjustableDevices(doc: PolarProjectDoc): PolarDevice[] {
  return doc.devices.filter((d) => d.adjustable);
}

export function candidateBindings(doc: PolarProjectDoc): AdjustableBinding[] {
  return adjustableDevices(doc).map((d) => ({ deviceId: d.id, candidates: d.candidatesDeg }));
}

/** 候选总数 = 各可调片候选数之积（无可调片时为 0 —— 搜索无法进行） */
export function candidateCount(doc: PolarProjectDoc): number {
  const binds = candidateBindings(doc);
  if (binds.length === 0) return 0;
  return binds.reduce((acc, b) => acc * b.candidates.length, 1);
}

/**
 * 取第 index 个候选的各可调片角。
 * 枚举顺序：链中靠前的可调片变化慢、靠后的变化快（嵌套笛卡尔积），
 * 索引从 0 开始，与“候选列表索引稳定裁决”一致。
 */
export function candidateAnglesAt(doc: PolarProjectDoc, index: number): Record<string, number> {
  const binds = candidateBindings(doc);
  const angles: Record<string, number> = {};
  if (binds.length === 0) return angles;
  const lengths = binds.map((b) => b.candidates.length);
  let rest = index;
  // 从最后一维开始展开
  for (let dim = binds.length - 1; dim >= 0; dim -= 1) {
    const len = lengths[dim];
    const pos = rest % len;
    rest = Math.floor(rest / len);
    angles[binds[dim].deviceId] = binds[dim].candidates[pos];
  }
  return angles;
}

/** 遍历全部候选（生成器，供分块搜索/进度使用） */
export function* iterCandidates(doc: PolarProjectDoc): Generator<{
  index: number;
  angles: Record<string, number>;
}> {
  const total = candidateCount(doc);
  for (let i = 0; i < total; i += 1) {
    yield { index: i, angles: candidateAnglesAt(doc, i) };
  }
}

// ---------------- 校验 ----------------

export interface PolarValidation {
  ok: boolean;
  errors: string[];
  warnings: string[];
}

const FINITE = (v: number): boolean => typeof v === 'number' && Number.isFinite(v);

export function validatePolarDoc(doc: PolarProjectDoc): PolarValidation {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (doc.sources.length !== 2) errors.push('必须恰有两个源（有用源与干扰源）');
  const roles = doc.sources.map((s) => s.role).sort().join(',');
  if (roles !== 'interference,useful') errors.push('两个源必须分别标记为有用源与干扰源');

  for (const s of doc.sources) {
    if (!s.name.trim()) errors.push(`源「${s.role}」缺少名称`);
    let wsum = s.unpolarizedWeight;
    if (!FINITE(s.unpolarizedWeight) || s.unpolarizedWeight < 0) {
      errors.push(`源「${s.name}」未偏振权重必须为非负有限数`);
    }
    for (const p of s.pure) {
      if (!FINITE(p.weight) || p.weight < 0) {
        errors.push(`源「${s.name}」纯态权重 ${p.weight} 非法（须非负有限）`);
      } else {
        wsum += p.weight;
      }
      const norm2 =
        p.e.x.re * p.e.x.re + p.e.x.im * p.e.x.im + p.e.y.re * p.e.y.re + p.e.y.im * p.e.y.im;
      if (!FINITE(norm2) || norm2 <= 0) {
        errors.push(`源「${s.name}」存在零向量纯态，复单位向量 e 不能为零`);
      } else if (Math.abs(Math.sqrt(norm2) - 1) > 1e-7) {
        errors.push(
          `源「${s.name}」纯态「${p.id}」的 e 不是单位向量（范数 ${Math.sqrt(norm2).toFixed(6)}）`,
        );
      }
    }
    if (FINITE(wsum) && Math.abs(wsum - 1) > 1e-9) {
      errors.push(
        `源「${s.name}」权重合计 ${wsum.toFixed(10)} ≠ 1（各纯态权重 + 未偏振权重须为 1）`,
      );
    }
  }

  if (doc.devices.length === 0) errors.push('器件链为空：至少编排一片偏振片或延迟片');
  const ids = new Set<string>();
  let adjCount = 0;
  for (const d of doc.devices) {
    if (ids.has(d.id)) errors.push(`器件 id 重复：${d.id}`);
    ids.add(d.id);
    if (!d.label.trim()) errors.push(`器件 ${d.id} 缺少标签`);
    if (!FINITE(d.angleDeg)) errors.push(`器件「${d.label}」角度必须为有限数（度）`);
    if (d.kind === 'retarder' && !FINITE(d.deltaDeg)) {
      errors.push(`延迟片「${d.label}」延迟量 δ 必须为有限数（度）`);
    }
    if (d.adjustable) {
      adjCount += 1;
      if (d.candidatesDeg.length === 0) {
        errors.push(`可调片「${d.label}」的候选角列表不能为空（须有限非空）`);
      }
      for (const a of d.candidatesDeg) {
        if (!FINITE(a)) errors.push(`可调片「${d.label}」候选角含非有限值`);
      }
      if (new Set(d.candidatesDeg).size !== d.candidatesDeg.length) {
        warnings.push(`可调片「${d.label}」候选列表含重复角，将作为不同索引枚举`);
      }
    }
  }
  if (adjCount > 3) errors.push(`可调项至多 3 片，当前选了 ${adjCount} 片`);

  if (doc.scenarios.length === 0) errors.push('至少需要一个校准情景');
  const nominals = doc.scenarios.filter((s) => s.nominal);
  if (nominals.length !== 1) {
    errors.push(`校准情景须恰含一个全零标称情景，当前标记 nominal 的有 ${nominals.length} 个`);
  }
  for (const s of doc.scenarios) {
    for (const d of doc.devices) {
      const off = s.offsets[d.id];
      if (off === undefined) {
        errors.push(`情景「${s.name}」缺少器件「${d.label}」的角偏移`);
      } else if (!FINITE(off)) {
        errors.push(`情景「${s.name}」器件「${d.label}」偏移非有限`);
      }
    }
    const allZero = doc.devices.every((d) => Math.abs(s.offsets[d.id] ?? 0) <= JUDGE_EPS);
    if (s.nominal && !allZero) errors.push(`标称情景「${s.name}」的偏移必须全部为 0`);
    if (!s.nominal && allZero) {
      errors.push(`情景「${s.name}」偏移全为零：全零情景只能有一个标称情景`);
    }
  }

  const { L, U } = doc.thresholds;
  if (!FINITE(L) || !(L > 0 && L <= 1)) errors.push('有用阈值 L 须满足 0 < L ≤ 1');
  if (!FINITE(U) || !(U >= 0 && U < 1)) errors.push('干扰阈值 U 须满足 0 ≤ U < 1');

  const total = candidateCount(doc);
  if (adjCount > 0 && total === 0) errors.push('候选笛卡尔积为空，无法搜索');
  if (total > 2_000_000) {
    warnings.push(`候选总数 ${total} 很大；建议用搜索预算分批覆盖，或缩减候选列表`);
  }

  return { ok: errors.length === 0, errors, warnings };
}

/** 深拷贝文档（结构化克隆，含纯数据） */
export function cloneDoc(doc: PolarProjectDoc): PolarProjectDoc {
  return structuredClone(doc);
}
