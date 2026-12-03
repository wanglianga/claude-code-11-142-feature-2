/**
 * 偏振实验 JSON：
 * - 记录全部输入（两源混合、器件链、可调候选、校准情景、L/U、准则）；
 * - 记录搜索覆盖与采用确认（采用角、准则、逐情景证据快照）；
 * - 读回后仅凭输入重新传播、重新完整搜索并按 1e-10 核查证据；
 *   历史合格方案不会被直接当作新条件下仍合格——资格由当前输入重算裁决。
 */
import {
  polarSignature,
  validatePolarDoc,
  type PolarProjectDoc,
} from './model';
import { evaluateAngles, searchAll } from './search';

export const POLAR_FORMAT = 'polar-design-lab';
export const POLAR_EXPORT_VERSION = 1;
/** 数值误差核查容差（题面要求 1e-10） */
export const RECHECK_TOL = 1e-10;

export interface PolarExperimentBundle {
  format: typeof POLAR_FORMAT;
  exportVersion: number;
  exportedAt: number;
  doc: PolarProjectDoc;
}

export function buildPolarExperimentJson(doc: PolarProjectDoc, now: number): PolarExperimentBundle {
  return {
    format: POLAR_FORMAT,
    exportVersion: POLAR_EXPORT_VERSION,
    exportedAt: now,
    doc: structuredClone(doc),
  };
}

export function parsePolarExperiment(text: string): PolarExperimentBundle {
  const data = JSON.parse(text) as Partial<PolarExperimentBundle>;
  if (data.format !== POLAR_FORMAT || data.exportVersion !== POLAR_EXPORT_VERSION) {
    throw new Error('偏振实验文件格式或版本不被支持');
  }
  if (!data.doc || !Array.isArray(data.doc.devices) || !Array.isArray(data.doc.sources)) {
    throw new Error('偏振实验文件缺少工程输入');
  }
  const v = validatePolarDoc(data.doc);
  if (!v.ok) throw new Error(`偏振实验输入不合法：${v.errors.join('；')}`);
  return data as PolarExperimentBundle;
}

export interface RecheckItem {
  name: string;
  ok: boolean;
  detail: string;
}

export interface PolarReverifyReport {
  ok: boolean;
  items: RecheckItem[];
  /** 读回后按输入重算的采用候选证据（若有确认） */
  recomputedAdoption: ReturnType<typeof evaluateAngles> | null;
  /** 读回后完整重搜结果（若文件含搜索记录） */
  recomputedSearch: ReturnType<typeof searchAll> | null;
  signatureMatches: boolean;
}

function maxAbsDiff(a: number[] | undefined, b: number[] | undefined): number {
  if (!a || !b || a.length !== b.length) return Infinity;
  return a.reduce((m, x, i) => Math.max(m, Math.abs(x - b[i])), 0);
}

/** 读回复核：重新传播采用角证据 + 重新完整搜索对照 */
export function reverifyPolarBundle(bundle: PolarExperimentBundle): PolarReverifyReport {
  const doc = bundle.doc;
  const items: RecheckItem[] = [];
  const sig = polarSignature(doc);
  let signatureMatches = true;

  if (doc.recommendation) {
    signatureMatches = doc.recommendation.signature === sig;
    items.push({
      name: '搜索记录签名与当前输入一致',
      ok: signatureMatches,
      detail: signatureMatches
        ? '输入未被篡改，搜索证据对应本文件输入'
        : `记录签名 ${doc.recommendation.signature} ≠ 重算签名 ${sig}（旧条件产物）`,
    });
  }
  if (doc.confirmation) {
    const confSigOk = doc.confirmation.signature === sig;
    if (!confSigOk) {
      signatureMatches = false;
      items.push({
        name: '采用确认签名与当前输入一致',
        ok: false,
        detail: '确认方案基于与文件输入不同的条件，资格必须重新搜索确认',
      });
    }
  }

  let recomputedAdoption: PolarReverifyReport['recomputedAdoption'] = null;
  if (doc.confirmation) {
    const conf = doc.confirmation;
    recomputedAdoption = evaluateAngles(doc, conf.angles, conf.candidateIndex);
    // 逐情景强度对照
    const recorded = conf.evidence;
    let worstDiff = 0;
    const scenarioDiffs: string[] = [];
    recomputedAdoption.scenarios.forEach((s, i) => {
      const r = recorded[i];
      if (!r || r.scenarioId !== s.scenarioId) {
        worstDiff = Infinity;
        scenarioDiffs.push(`${s.scenarioName}: 情景顺序/身份不一致`);
        return;
      }
      const du = Math.abs(r.useful.intensity - s.useful.intensity);
      const di = Math.abs(r.interference.intensity - s.interference.intensity);
      const dsu = maxAbsDiff(r.useful.stepIntensities, s.useful.stepIntensities);
      const dsi = maxAbsDiff(r.interference.stepIntensities, s.interference.stepIntensities);
      worstDiff = Math.max(worstDiff, du, di, dsu, dsi);
      if (du > RECHECK_TOL || di > RECHECK_TOL) {
        scenarioDiffs.push(
          `${s.scenarioName}: 有用差 ${du.toExponential(2)} / 干扰差 ${di.toExponential(2)}`,
        );
      }
    });
    const evidenceOk = worstDiff <= RECHECK_TOL && scenarioDiffs.length === 0;
    items.push({
      name: '采用角逐情景重新传播（1e-10 核查）',
      ok: evidenceOk,
      detail: evidenceOk
        ? `全部逐片/终值强度最大偏差 ${worstDiff.toExponential(2)} ≤ 1e-10`
        : `复核偏差超限：${scenarioDiffs.join('；')}（最大偏差 ${worstDiff}）`,
    });

    // 用重算证据重新裁决硬界（不沿用历史合格结论）
    const nowStatus = recomputedAdoption.status;
    const boundsOk = nowStatus === 'qualified';
    items.push({
      name: '按当前 L/U 重新裁决采用方案硬界',
      ok: boundsOk,
      detail:
        nowStatus === 'qualified'
          ? `全部情景合格（最小有用裕量 ${recomputedAdoption.minUsefulMargin.toExponential(3)}，最小干扰裕量 ${recomputedAdoption.minLeakMargin.toExponential(3)}）`
          : `重算状态为 ${nowStatus}（合格/待核/拒绝），历史确认不自动延续`,
    });
  }

  let recomputedSearch: PolarReverifyReport['recomputedSearch'] = null;
  if (doc.recommendation) {
    const rec = doc.recommendation;
    recomputedSearch = searchAll(doc, rec.criterion);
    const sameCoverage = recomputedSearch.evaluated === rec.evaluated &&
      recomputedSearch.totalCandidates === rec.totalCandidates;
    const sameWinner = recomputedSearch.winnerIndex === rec.winnerIndex;
    let metricDiff = 0;
    if (recomputedSearch.winner && rec.winner) {
      metricDiff = Math.max(
        Math.abs(recomputedSearch.winner.nominalUseful - rec.winner.nominalUseful),
        Math.abs(recomputedSearch.winner.worstUseful - rec.winner.worstUseful),
        Math.abs(recomputedSearch.winner.worstLeak - rec.winner.worstLeak),
      );
    }
    const searchOk = sameCoverage && sameWinner && metricDiff <= RECHECK_TOL;
    items.push({
      name: '完整搜索读回重算对照',
      ok: searchOk,
      detail: searchOk
        ? `覆盖 ${recomputedSearch.evaluated}/${recomputedSearch.totalCandidates}，赢家 #${recomputedSearch.winnerIndex} 复现，关键指标差 ${metricDiff.toExponential(2)}`
        : `覆盖一致=${sameCoverage}，赢家一致=${sameWinner}（记录 #${rec.winnerIndex} / 重算 #${recomputedSearch.winnerIndex}），指标差 ${metricDiff}`,
    });
  }

  return {
    ok: items.length > 0 && items.every((it) => it.ok),
    items,
    recomputedAdoption,
    recomputedSearch,
    signatureMatches,
  };
}
