/**
 * 偏振设计模式状态中枢：
 * - PolarProjectRecord（doc + past/future）经 IndexedDB polarProjects 落盘，撤销/重做与基础模式同构；
 * - 源混合/器件、候选/情景/阈值、搜索/确认在 doc 内分段保存；
 * - 任何影响证据的输入变更立即换内容签名，旧推荐/确认由签名比对标记为“资格已撤销”；
 * - 搜索为可取消、带预算的异步枚举，带世代令牌：条件变更或取消后的过期结果绝不回填；
 * - 手动预览只是会话态，不改文档、不自动采用；取消预览/搜索不覆盖已确认方案。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  deletePolarProject,
  getAppMeta,
  listPolarProjects,
  patchAppMeta,
  putPolarProject,
  type PolarProjectRecord,
} from '../db';
import {
  buildBlankPolarDoc,
  buildSamplePolarDoc,
  candidateAnglesAt,
  candidateCount,
  cloneDoc,
  newPolarId,
  polarSignature,
  validatePolarDoc,
  type CandidateEvaluation,
  type PolarConfirmation,
  type PolarProjectDoc,
  type PolarRecommendation,
} from './model';
import { evaluateCandidate, evaluateLiveChain, runSearchAsync, type LiveChain, type SearchProgress } from './search';

/** 搜索候选预算安全上限（用户可在面板调整；样例仅 21 个，必然完整搜索） */
export const DEFAULT_SEARCH_BUDGET = 50000;

export interface PreviewState {
  index: number;
  angles: Record<string, number>;
}

export interface SessionSearch {
  signature: string;
  rec: PolarRecommendation;
  evals: CandidateEvaluation[];
}

export interface PolarLabApi {
  ready: boolean;
  records: PolarProjectRecord[];
  record: PolarProjectRecord | null;
  doc: PolarProjectDoc | null;
  signature: string | null;
  validation: ReturnType<typeof validatePolarDoc> | null;
  recStale: boolean;
  confStale: boolean;
  searching: boolean;
  progress: SearchProgress | null;
  sessionSearch: SessionSearch | null;
  preview: PreviewState | null;
  searchError: string | null;
  live: LiveChain | null;
  actions: {
    mutateDoc: (updater: (draft: PolarProjectDoc) => PolarProjectDoc) => void;
    undo: () => void;
    redo: () => void;
    openProject: (id: string) => Promise<void>;
    createSampleProject: () => void;
    createBlankProject: () => void;
    removeProject: (id: string) => Promise<void>;
    importDoc: (doc: PolarProjectDoc) => Promise<string>;
    runSearch: (budget?: number | null) => Promise<void>;
    cancelSearch: () => void;
    setPreview: (index: number | null) => void;
    previewAngles: (angles: Record<string, number>, index?: number) => void;
    clearPreview: () => void;
    adoptCandidate: (index: number) => { ok: boolean; message: string };
    clearConfirmation: () => void;
    beginInteraction: () => void;
    applyInteraction: (updater: (draft: PolarProjectDoc) => PolarProjectDoc) => void;
    endInteraction: () => void;
    setSearchError: (msg: string | null) => void;
  };
}

function persistRecord(rec: PolarProjectRecord): void {
  void putPolarProject(rec);
}

export function usePolarLab(): PolarLabApi {
  const [ready, setReady] = useState(false);
  const [records, setRecords] = useState<PolarProjectRecord[]>([]);
  const [record, setRecord] = useState<PolarProjectRecord | null>(null);
  const [searching, setSearching] = useState(false);
  const [progress, setProgress] = useState<SearchProgress | null>(null);
  const [sessionSearch, setSessionSearch] = useState<SessionSearch | null>(null);
  const [preview, setPreviewState] = useState<PreviewState | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);

  const cancelRef = useRef(false);
  /** 搜索世代：每次新搜索或文档变更 +1；过期世代结果不得回填 */
  const runGenRef = useRef(0);
  const dragBaseRef = useRef<PolarProjectDoc | null>(null);

  const doc = record?.doc ?? null;
  const signature = useMemo(() => (doc ? polarSignature(doc) : null), [doc]);
  const validation = useMemo(() => (doc ? validatePolarDoc(doc) : null), [doc]);

  const recStale = !!doc?.recommendation && signature !== null && doc.recommendation.signature !== signature;
  const confStale = !!doc?.confirmation && signature !== null && doc.confirmation.signature !== signature;

  // 画布逐片实验联动：预览时把可调片当前角临时替换为候选角（仅本会话）
  const live = useMemo(() => {
    if (!doc) return null;
    if (!preview) return evaluateLiveChain(doc);
    const shown = cloneDoc(doc);
    for (const d of shown.devices) {
      if (d.adjustable && preview.angles[d.id] !== undefined) d.angleDeg = preview.angles[d.id];
    }
    return evaluateLiveChain(shown);
  }, [doc, preview]);

  // 初始加载：恢复上次打开的偏振工程；没有则种子题给样例
  useEffect(() => {
    let cancelled = false;
    (async () => {
      let list = await listPolarProjects();
      const meta = await getAppMeta();
      let rec: PolarProjectRecord | undefined;
      if (meta.currentPolarProjectId) rec = list.find((r) => r.id === meta.currentPolarProjectId);
      if (!rec) rec = list[0];
      if (!rec) {
        const seedDoc = buildSamplePolarDoc(Date.now());
        rec = {
          id: seedDoc.id,
          doc: seedDoc,
          past: [],
          future: [],
          createdAt: seedDoc.createdAt,
          updatedAt: seedDoc.updatedAt,
        };
        await putPolarProject(rec);
        await patchAppMeta({ mode: 'polar', currentPolarProjectId: rec.id });
        list = [rec];
      }
      if (cancelled) return;
      setRecords(list);
      setRecord(rec);
      setReady(true);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const saveRecord = useCallback((rec: PolarProjectRecord) => {
    setRecord(rec);
    persistRecord(rec);
    setRecords((prev) => {
      const idx = prev.findIndex((r) => r.id === rec.id);
      const next = [...prev];
      if (idx >= 0) next[idx] = rec;
      else next.push(rec);
      return next;
    });
    void patchAppMeta({ currentPolarProjectId: rec.id });
  }, []);

  /** 使任何在途搜索作废（文档条件已变） */
  const invalidateRuns = useCallback(() => {
    runGenRef.current += 1;
    cancelRef.current = true;
    setSearching(false);
    setProgress(null);
  }, []);

  /** 带撤销历史的文档修改（每次离散编辑一条历史，上限 50） */
  const mutateDoc = useCallback(
    (updater: (draft: PolarProjectDoc) => PolarProjectDoc) => {
      setPreviewState(null);
      invalidateRuns();
      setRecord((prev) => {
        if (!prev) return prev;
        const nextDoc = updater(cloneDoc(prev.doc));
        const rec: PolarProjectRecord = {
          ...prev,
          doc: nextDoc,
          past: [...prev.past, prev.doc].slice(-50),
          future: [],
          updatedAt: Date.now(),
        };
        persistRecord(rec);
        setRecords((old) => {
          const idx = old.findIndex((r) => r.id === rec.id);
          const next = [...old];
          if (idx >= 0) next[idx] = rec;
          else next.push(rec);
          return next;
        });
        return rec;
      });
    },
    [invalidateRuns],
  );

  const undo = useCallback(() => {
    setPreviewState(null);
    invalidateRuns();
    setSessionSearch(null);
    setRecord((prev) => {
      if (!prev || prev.past.length === 0) return prev;
      const past = [...prev.past];
      const previous = past.pop()!;
      const rec: PolarProjectRecord = {
        ...prev,
        doc: previous,
        past,
        future: [prev.doc, ...prev.future].slice(0, 50),
        updatedAt: Date.now(),
      };
      persistRecord(rec);
      return rec;
    });
  }, [invalidateRuns]);

  const redo = useCallback(() => {
    setPreviewState(null);
    invalidateRuns();
    setSessionSearch(null);
    setRecord((prev) => {
      if (!prev || prev.future.length === 0) return prev;
      const future = [...prev.future];
      const nextDoc = future.shift()!;
      const rec: PolarProjectRecord = {
        ...prev,
        doc: nextDoc,
        past: [...prev.past, prev.doc].slice(-50),
        future,
        updatedAt: Date.now(),
      };
      persistRecord(rec);
      return rec;
    });
  }, [invalidateRuns]);

  const openProject = useCallback(
    async (id: string) => {
      const all = await listPolarProjects();
      const rec = all.find((r) => r.id === id);
      if (!rec) return;
      runGenRef.current += 1;
      cancelRef.current = true;
      setSearching(false);
      setProgress(null);
      setSessionSearch(null);
      setPreviewState(null);
      saveRecord(rec);
      setRecords(all);
    },
    [saveRecord],
  );

  const createProject = useCallback(
    (seed: PolarProjectDoc) => {
      const rec: PolarProjectRecord = {
        id: seed.id,
        doc: seed,
        past: [],
        future: [],
        createdAt: seed.createdAt,
        updatedAt: seed.updatedAt,
      };
      runGenRef.current += 1;
      cancelRef.current = true;
      setSearching(false);
      setProgress(null);
      setSessionSearch(null);
      setPreviewState(null);
      saveRecord(rec);
      return rec.id;
    },
    [saveRecord],
  );

  const createSampleProject = useCallback(() => {
    createProject(buildSamplePolarDoc(Date.now()));
  }, [createProject]);

  const createBlankProject = useCallback(() => {
    createProject(buildBlankPolarDoc(Date.now()));
  }, [createProject]);

  const removeProject = useCallback(
    async (id: string) => {
      await deletePolarProject(id);
      const remain = await listPolarProjects();
      setRecords(remain);
      if (record?.id === id) {
        const fallback = remain[0] ?? null;
        runGenRef.current += 1;
        cancelRef.current = true;
        setSearching(false);
        setSessionSearch(null);
        setPreviewState(null);
        if (fallback) {
          setRecord(fallback);
          void patchAppMeta({ currentPolarProjectId: fallback.id });
        } else {
          setRecord(null);
          void patchAppMeta({ currentPolarProjectId: null });
        }
      }
    },
    [record?.id],
  );

  const importDoc = useCallback(
    async (incoming: PolarProjectDoc): Promise<string> => {
      const docIn: PolarProjectDoc = structuredClone(incoming);
      docIn.id = newPolarId('polar');
      docIn.name = `${incoming.name || '偏振工程'}（导入）`;
      docIn.updatedAt = Date.now();
      const id = createProject(docIn);
      return id;
    },
    [createProject],
  );

  // ---- 搜索生命周期 ----
  const runSearch = useCallback(
    async (budget: number | null = DEFAULT_SEARCH_BUDGET) => {
      if (!record || !doc) return;
      const v = validatePolarDoc(doc);
      if (!v.ok) {
        setSearchError(v.errors.join('；'));
        return;
      }
      setSearchError(null);
      // 新一轮搜索：重置取消标志并取得世代令牌
      cancelRef.current = false;
      const gen = runGenRef.current + 1;
      runGenRef.current = gen;
      const snapshot = cloneDoc(doc);
      const total = candidateCount(snapshot);
      setSearching(true);
      setProgress({ evaluated: 0, total, qualified: 0, review: 0 });
      try {
        const { rec, evals } = await runSearchAsync(snapshot, {
          budget: budget === null ? null : Math.max(1, Math.floor(budget)),
          isCancelled: () => cancelRef.current || runGenRef.current !== gen,
          onProgress: (p) => setProgress(p),
        });
        // 过期世代（期间文档被改/切换工程/新一轮）→ 绝不回填
        if (runGenRef.current !== gen) return;
        setProgress({
          evaluated: rec.evaluated,
          total: rec.totalCandidates,
          qualified: rec.qualified.length,
          review: rec.review.length,
        });
        setSessionSearch({ signature: rec.signature, rec, evals });
        setSearching(false);
        // 用户主动取消：保留旧推荐/确认，仅展示本次部分结果
        if (rec.status === 'canceled') return;
        // 完整或预算终止的结果写入文档（非历史动作），作为最新搜索证据持久化
        const nextDoc: PolarProjectDoc = { ...record.doc, recommendation: rec, updatedAt: Date.now() };
        const nextRec: PolarProjectRecord = { ...record, doc: nextDoc, updatedAt: nextDoc.updatedAt };
        saveRecord(nextRec);
      } catch (e) {
        if (runGenRef.current === gen) {
          setSearching(false);
          setSearchError(`搜索失败：${(e as Error).message}`);
        }
      }
    },
    [record, doc, saveRecord],
  );

  const cancelSearch = useCallback(() => {
    cancelRef.current = true;
    setSearching(false);
  }, []);

  // ---- 手动预览（会话态，不自动采用） ----
  const setPreview = useCallback(
    (index: number | null) => {
      if (!doc || index === null) {
        setPreviewState(null);
        return;
      }
      const angles = candidateAnglesAt(doc, index);
      setPreviewState({ index, angles });
    },
    [doc],
  );

  const previewAngles = useCallback((angles: Record<string, number>, index = -1) => {
    setPreviewState({ index, angles: { ...angles } });
  }, []);

  const clearPreview = useCallback(() => setPreviewState(null), []);

  // ---- 采用：仅严格合格候选；写入确认快照并把角落到可调片当前实验角（一次历史） ----
  const adoptCandidate = useCallback(
    (index: number): { ok: boolean; message: string } => {
      if (!record || !doc) return { ok: false, message: '没有打开的工程' };
      const ev = evaluateCandidate(doc, index);
      if (ev.status !== 'qualified') {
        return {
          ok: false,
          message:
            ev.status === 'review'
              ? '该候选存在距硬界 1e-10 内的情景，数值不能可靠判定，请先核查或调整条件（待核）'
              : '该候选未在全部情景满足 L/U 硬界，不能采用',
        };
      }
      const sig = polarSignature(doc);
      const confirmation: PolarConfirmation = {
        kind: 'polar-confirmation',
        signature: sig,
        criterion: doc.criterion,
        candidateIndex: index,
        angles: { ...ev.angles },
        adoptedAt: Date.now(),
        evidence: structuredClone(ev.scenarios),
        nominalUseful: ev.nominalUseful,
        worstUseful: ev.worstUseful,
        worstLeak: ev.worstLeak,
        L: doc.thresholds.L,
        U: doc.thresholds.U,
      };
      const nextDoc: PolarProjectDoc = cloneDoc(doc);
      nextDoc.confirmation = confirmation;
      // 采用角同步到可调片的画布当前角，使画布联动读数与标称证据一致
      for (const d of nextDoc.devices) {
        if (d.adjustable && ev.angles[d.id] !== undefined) d.angleDeg = ev.angles[d.id];
      }
      nextDoc.updatedAt = Date.now();
      const rec: PolarProjectRecord = {
        ...record,
        doc: nextDoc,
        past: [...record.past, record.doc].slice(-50),
        future: [],
        updatedAt: nextDoc.updatedAt,
      };
      setPreviewState(null);
      saveRecord(rec);
      return { ok: true, message: `已采用候选 #${index}（${Object.values(ev.angles).join('°, ')}°）` };
    },
    [record, doc, saveRecord],
  );

  const clearConfirmation = useCallback(() => {
    if (!record) return;
    const nextDoc = { ...record.doc, confirmation: null, updatedAt: Date.now() };
    saveRecord({ ...record, doc: nextDoc, updatedAt: nextDoc.updatedAt });
  }, [record, saveRecord]);

  // ---- 画布拖角事务：begin 存基线，move 只更新不落历史，end 一次入栈 ----
  const beginInteraction = useCallback(() => {
    if (record) {
      dragBaseRef.current = structuredClone(record.doc);
      setPreviewState(null);
    }
  }, [record]);

  const applyInteraction = useCallback(
    (updater: (draft: PolarProjectDoc) => PolarProjectDoc) => {
      setRecord((prev) => {
        if (!prev) return prev;
        if (!dragBaseRef.current) dragBaseRef.current = structuredClone(prev.doc);
        const nextDoc = updater(cloneDoc(prev.doc));
        const rec: PolarProjectRecord = { ...prev, doc: nextDoc, updatedAt: Date.now() };
        persistRecord(rec);
        return rec;
      });
    },
    [],
  );

  const endInteraction = useCallback(() => {
    const base = dragBaseRef.current;
    dragBaseRef.current = null;
    setRecord((prev) => {
      if (!prev || !base || JSON.stringify(base) === JSON.stringify(prev.doc)) return prev;
      const rec: PolarProjectRecord = {
        ...prev,
        past: [...prev.past, base].slice(-50),
        future: [],
        updatedAt: Date.now(),
      };
      persistRecord(rec);
      setRecords((old) => {
        const idx = old.findIndex((r) => r.id === rec.id);
        const next = [...old];
        if (idx >= 0) next[idx] = rec;
        return next;
      });
      return rec;
    });
  }, []);

  return {
    ready,
    records,
    record,
    doc,
    signature,
    validation,
    recStale,
    confStale,
    searching,
    progress,
    sessionSearch,
    preview,
    searchError,
    live,
    actions: {
      mutateDoc,
      undo,
      redo,
      openProject,
      createSampleProject,
      createBlankProject,
      removeProject,
      importDoc,
      runSearch,
      cancelSearch,
      setPreview,
      previewAngles,
      clearPreview,
      adoptCandidate,
      clearConfirmation,
      beginInteraction,
      applyInteraction,
      endInteraction,
      setSearchError,
    },
  };
}
