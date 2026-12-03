/**
 * 偏振模式的精确矩阵语义（题面指定，不得用“亮度标签”近似）。
 *
 * 所有运算均在二维复空间进行：
 * - 纯态用复二维单位向量 e 表示，相干矩阵贡献为 w·e e†（e† = 共轭转置）；
 * - 未偏振部分贡献为 wu·I/2；
 * - 源的相干矩阵 J = Σ w_k e_k e_k† + wu·I/2；
 * - 器件算子 M：线偏振片 P(α)=u uᵀ，u=(cosα,sinα)（实向量）；
 *   理想延迟片 M = R(α)·diag(1, e^{iδ})·R(-α)，R 为标准二维旋转；
 * - 每片后 J ← M J M†，透过强度 = tr(J)；
 * - 两个源互不相干，必须分别构造 J、分别过同一组器件，
 *   绝不允许先把两源振幅（或 J）相加再猜各自贡献。
 */

/** 复数（直角坐标） */
export interface Cx {
  re: number;
  im: number;
}

export const c = (re: number, im = 0): Cx => ({ re, im });
export const cZero = (): Cx => ({ re: 0, im: 0 });
export const cOne = (): Cx => ({ re: 1, im: 0 });

export function cAdd(a: Cx, b: Cx): Cx {
  return { re: a.re + b.re, im: a.im + b.im };
}

export function cSub(a: Cx, b: Cx): Cx {
  return { re: a.re - b.re, im: a.im - b.im };
}

export function cMul(a: Cx, b: Cx): Cx {
  return { re: a.re * b.re - a.im * b.im, im: a.re * b.im + a.im * b.re };
}

export function cScale(a: Cx, s: number): Cx {
  return { re: a.re * s, im: a.im * s };
}

export function cConj(a: Cx): Cx {
  return { re: a.re, im: -a.im };
}

export function cAbs2(a: Cx): number {
  return a.re * a.re + a.im * a.im;
}

/** 二维复矩阵，行优先：M[row][col] */
export type Mat2 = [[Cx, Cx], [Cx, Cx]];

/** 复二维向量（列向量） */
export interface CVec2 {
  x: Cx;
  y: Cx;
}

export function matIdentity(): Mat2 {
  return [
    [cOne(), cZero()],
    [cZero(), cOne()],
  ];
}

export function matZero(): Mat2 {
  return [
    [cZero(), cZero()],
    [cZero(), cZero()],
  ];
}

export function matMul(a: Mat2, b: Mat2): Mat2 {
  return [
    [
      cAdd(cMul(a[0][0], b[0][0]), cMul(a[0][1], b[1][0])),
      cAdd(cMul(a[0][0], b[0][1]), cMul(a[0][1], b[1][1])),
    ],
    [
      cAdd(cMul(a[1][0], b[0][0]), cMul(a[1][1], b[1][0])),
      cAdd(cMul(a[1][0], b[0][1]), cMul(a[1][1], b[1][1])),
    ],
  ];
}

/** M† = 共轭转置 */
export function matConjTranspose(m: Mat2): Mat2 {
  return [
    [cConj(m[0][0]), cConj(m[1][0])],
    [cConj(m[0][1]), cConj(m[1][1])],
  ];
}

/** 矩阵迹（取实部；物理 J 的迹为实数） */
export function matTraceReal(m: Mat2): number {
  return m[0][0].re + m[1][1].re;
}

/** 行列式（复数） */
export function matDet(m: Mat2): Cx {
  return cSub(cMul(m[0][0], m[1][1]), cMul(m[0][1], m[1][0]));
}

/**
 * 标准二维旋转 R(θ) = [[cosθ, -sinθ],[sinθ, cosθ]]。
 * 注意 R(0°)·e_x = (1,0)，R(α)·e_x = (cosα, sinα)，与偏振片方向向量一致。
 */
export function rotationMatrix(angleRad: number): Mat2 {
  const co = Math.cos(angleRad);
  const si = Math.sin(angleRad);
  return [
    [c(co), c(-si)],
    [c(si), c(co)],
  ];
}

/**
 * 线偏振片算子 P(α) = u uᵀ，u=(cosα, sinα)。
 * P 为实对称投影矩阵：P† = P，P² = P，透过强度 tr(P J P†) = uᵀ J u。
 */
export function polarizerMatrix(angleDeg: number): Mat2 {
  const a = (angleDeg * Math.PI) / 180;
  const co = Math.cos(a);
  const si = Math.sin(a);
  return [
    [c(co * co), c(co * si)],
    [c(co * si), c(si * si)],
  ];
}

/**
 * 理想延迟片：M = R(α)·diag(1, e^{iδ})·R(-α)。
 * δ 为延迟量（度），α 为快轴/光轴方位角（度）。
 * 幺正矩阵：M M† = I，故单独使用不改变总强度（保强度）。
 */
export function retarderMatrix(angleDeg: number, deltaDeg: number): Mat2 {
  const alpha = (angleDeg * Math.PI) / 180;
  const delta = (deltaDeg * Math.PI) / 180;
  const rAlpha = rotationMatrix(alpha);
  const rMinus = rotationMatrix(-alpha);
  const diag: Mat2 = [
    [c(1, 0), c(0, 0)],
    [c(0, 0), c(Math.cos(delta), Math.sin(delta))],
  ];
  return matMul(matMul(rAlpha, diag), rMinus);
}

/** 纯态相干矩阵 e e†（e 为复单位列向量） */
export function pureCoherence(e: CVec2): Mat2 {
  return [
    [cMul(e.x, cConj(e.x)), cMul(e.x, cConj(e.y))],
    [cMul(e.y, cConj(e.x)), cMul(e.y, cConj(e.y))],
  ];
}

/**
 * 构造源的相干矩阵：
 * J = Σ_k w_k e_k e_k† + w_unpol · I/2。
 * 权重均非负；题面保证 w_unpol + Σ w_k = 1（由模型校验核查）。
 */
export function buildCoherence(
  pure: Array<{ weight: number; e: CVec2 }>,
  unpolarizedWeight: number,
): Mat2 {
  let j = matZero();
  for (const comp of pure) {
    const ee = pureCoherence(comp.e);
    const w = comp.weight;
    j = [
      [cAdd(j[0][0], cScale(ee[0][0], w)), cAdd(j[0][1], cScale(ee[0][1], w))],
      [cAdd(j[1][0], cScale(ee[1][0], w)), cAdd(j[1][1], cScale(ee[1][1], w))],
    ];
  }
  const u = unpolarizedWeight / 2;
  j = [
    [cAdd(j[0][0], c(u)), j[0][1]],
    [j[1][0], cAdd(j[1][1], c(u))],
  ];
  return j;
}

/** J ← M J M† */
export function applyDevice(j: Mat2, m: Mat2): Mat2 {
  const mj = matMul(m, j);
  return matMul(mj, matConjTranspose(m));
}

/** 透过强度 = tr(J)（初始总强度为 1；偏振片只减不增，延迟片保强） */
export function transmittedIntensity(j: Mat2): number {
  return matTraceReal(j);
}

/**
 * 归一偏振度 DoP = sqrt(1 - 4|det J| / (tr J)²)（二维相干矩阵）。
 * 纯态 det=0 → 1；未偏振 J=I/2 → det=1/4、tr=1 → 0。
 * 零强度（tr 近似 0）时返回 null —— 界面不得显示归一偏振度。
 */
export function degreeOfPolarization(j: Mat2): number | null {
  const tr = transmittedIntensity(j);
  if (!Number.isFinite(tr) || tr <= ZERO_INTENSITY) return null;
  const det = matDet(j);
  const ratio = (4 * cAbs2(det)) / (tr * tr);
  const clamped = Math.min(1, Math.max(0, ratio));
  return Math.sqrt(Math.max(0, 1 - clamped));
}

/**
 * 零强度判定阈值：低于该值视为物理零（浮点残差通常在 1e-30 量级，
 * 而近界裁决带为 1e-10，二者尺度分离）。
 */
export const ZERO_INTENSITY = 1e-12;

/** 边界裁决数值核查带（题面要求数值误差按 1e-10 核查） */
export const JUDGE_EPS = 1e-10;

/** 把 UI 的实向量分量组装为复向量（虚部缺省 0） */
export function realVec(x: number, y: number): CVec2 {
  return { x: c(x, 0), y: c(y, 0) };
}

/** 角度差归一到 [-180,180]（度），仅用于展示 */
export function angleDiffDeg(a: number, b: number): number {
  let d = (a - b) % 360;
  if (d > 180) d -= 360;
  if (d < -180) d += 360;
  return d;
}
