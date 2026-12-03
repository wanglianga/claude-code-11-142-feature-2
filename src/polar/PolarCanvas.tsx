/**
 * 偏振设计画布（SVG 示意 + 实时矩阵求值联动）：
 * - 两个互不相干源（有用/干扰）各走一条读数通道，穿过同一组器件链；
 * - 偏振片/延迟片以“方位轴 + 可拖手柄”表示，拖手柄或片体直接改 angleDeg（度）；
 * - 每段光路的颜色/粗细按该段实际透过强度联动，右端探测器卡显示两源终值与偏振度；
 * - 候选预览时可调片轴以预览角（黄色）临时呈现，不写文档；
 * - 画布是“逐片实验”（基准角、零情景偏移）；校准情景偏移只在搜索证据中生效。
 */
import { useRef } from 'react';
import type { PolarLabApi } from './usePolarLab';
import type { PolarDevice } from './model';
import { fmtPower } from '../ui/format';

const W = 1040;
const H = 470;
const CHAIN_Y = 250;
const LANE_Y: Record<'useful' | 'interference', number> = { useful: 168, interference: 332 };
const SOURCE_X = 74;
const DET_X = 892;
const X_START = 232;
const X_END = 796;

const ROLE_COLOR = { useful: '#22d3ee', interference: '#fb7185' } as const;
const KIND_COLOR: Record<PolarDevice['kind'], string> = {
  polarizer: '#38bdf8',
  retarder: '#a78bfa',
};

interface DragState {
  deviceId: string;
  pointerId: number;
}

function stationX(index: number, n: number): number {
  if (n <= 1) return 514;
  return X_START + (index * (X_END - X_START)) / (n - 1);
}

function compositionSummary(lab: PolarLabApi, role: 'useful' | 'interference'): string {
  const src = lab.doc?.sources.find((s) => s.role === role);
  if (!src) return '';
  const parts: string[] = [];
  for (const p of src.pure) {
    const re = Math.abs(p.e.x.im) + Math.abs(p.e.y.im) > 1e-12;
    if (re) parts.push(`纯态w=${fmtPower(p.weight, 3)}(复e)`);
    else {
      const ang = (Math.atan2(p.e.y.re, p.e.x.re) * 180) / Math.PI;
      parts.push(`${fmtPower(p.weight, 3)}×${Math.round(ang)}°`);
    }
  }
  if (src.unpolarizedWeight > 0) parts.push(`未偏振w=${fmtPower(src.unpolarizedWeight, 3)}`);
  return parts.join(' + ') || '—';
}

export default function PolarCanvas({ lab }: { lab: PolarLabApi }) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const { doc, live, preview } = lab;

  if (!doc || !live) return null;
  const devices = doc.devices;
  const xs = devices.map((_, i) => stationX(i, devices.length));

  const toLocal = (e: React.PointerEvent): { x: number; y: number } => {
    const svg = svgRef.current!;
    const ctm = svg.getScreenCTM();
    if (!ctm) return { x: 0, y: 0 };
    const pt = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse());
    return { x: pt.x, y: pt.y };
  };

  const angleFromPointer = (cx: number, cy: number, p: { x: number; y: number }): number => {
    // SVG y 向下；题面数学角在 x-y 平面（y 向上），故取 -(py-cy)
    const ang = (Math.atan2(cy - p.y, p.x - cx) * 180) / Math.PI;
    return Math.round(ang * 10) / 10;
  };

  const onPlatePointerDown = (d: PolarDevice) => (e: React.PointerEvent) => {
    e.stopPropagation();
    (e.target as Element).setPointerCapture(e.pointerId);
    dragRef.current = { deviceId: d.id, pointerId: e.pointerId };
    lab.actions.beginInteraction();
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const p = toLocal(e);
    const idx = devices.findIndex((d) => d.id === drag.deviceId);
    if (idx < 0) return;
    const cx = xs[idx];
    const ang = angleFromPointer(cx, CHAIN_Y, p);
    lab.actions.applyInteraction((draft) => {
      const dev = draft.devices.find((d) => d.id === drag.deviceId);
      if (dev) dev.angleDeg = ang;
      return draft;
    });
  };

  const onPointerUp = (e: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    dragRef.current = null;
    lab.actions.endInteraction();
  };

  const displayAngle = (d: PolarDevice): number => {
    if (d.adjustable && preview?.angles[d.id] !== undefined) return preview.angles[d.id];
    return d.angleDeg;
  };

  /** 画一条源→器件→探测器的分段光路，段粗细/透明度随该段强度联动 */
  const renderLane = (role: 'useful' | 'interference', laneY: number) => {
    const color = ROLE_COLOR[role];
    const initial = role === 'useful' ? live.initialUseful : live.initialInterference;
    const segPowers = [initial, ...(role === 'useful'
      ? live.steps.map((s) => s.usefulIntensity)
      : live.steps.map((s) => s.interferenceIntensity))];
    const segX: Array<[number, number]> = [];
    for (let k = 0; k <= devices.length; k += 1) {
      const xA = k === 0 ? SOURCE_X + 26 : xs[k - 1] + 17;
      const xB = k === devices.length ? DET_X - 8 : xs[k] - 17;
      segX.push([xA, xB]);
    }
    const finalI = role === 'useful' ? live.finalUseful : live.finalInterference;
    const finalDop = role === 'useful' ? live.finalUsefulDop : live.finalInterferenceDop;
    return (
      <g key={role}>
        <line x1={SOURCE_X + 26} y1={laneY} x2={DET_X - 8} y2={laneY} stroke="#1e293b" strokeWidth={2} />
        {segX.map(([xA, xB], k) => {
          const p = Math.max(0, Math.min(1, segPowers[k] ?? 0));
          return (
            <line
              key={k}
              x1={xA}
              y1={laneY}
              x2={xB}
              y2={laneY}
              stroke={color}
              strokeWidth={1.2 + 5 * Math.sqrt(p)}
              opacity={0.3 + 0.65 * p}
              strokeLinecap="round"
            >
              <title>{`${role === 'useful' ? '有用' : '干扰'}通道 第 ${k} 段透过强度=${fmtPower(p, 6)}`}</title>
            </line>
          );
        })}
        {/* 源节点 */}
        <circle cx={SOURCE_X} cy={laneY} r={24} fill="#0f1a2e" stroke={color} strokeWidth={2.5} />
        <SourceGlyph role={role} lab={lab} laneY={laneY} />
        <text x={SOURCE_X} y={laneY - 34} textAnchor="middle" className="polar-src-name" fill={color}>
          {doc.sources.find((s) => s.role === role)?.name ?? role}
        </text>
        <text x={SOURCE_X} y={laneY + 44} textAnchor="middle" className="polar-src-comp" fill="#94a3b8">
          {compositionSummary(lab, role)}
        </text>
        {/* 探测器读数卡 */}
        <g>
          <rect x={DET_X} y={laneY - 48} width={140} height={96} rx={9} fill="#0f1a2e" stroke={color} strokeWidth={1.6} />
          <text x={DET_X + 12} y={laneY - 28} className="polar-det-title" fill={color}>
            {role === 'useful' ? '有用读数 I✓' : '干扰读数 I✗'}
          </text>
          <text x={DET_X + 12} y={laneY - 4} className="polar-det-value" fill="#f8fafc">
            {fmtPower(finalI, 6)}
          </text>
          <rect x={DET_X + 12} y={laneY + 6} width={116} height={7} rx={3.5} fill="#1e293b" />
          <rect
            x={DET_X + 12}
            y={laneY + 6}
            width={Math.max(0, Math.min(116, 116 * finalI))}
            height={7}
            rx={3.5}
            fill={color}
          />
          <text x={DET_X + 12} y={laneY + 38} className="polar-det-dop" fill="#94a3b8">
            归一偏振度 {finalDop === null ? '—（零强度不显示）' : `${(finalDop * 100).toFixed(1)}%`}
          </text>
        </g>
      </g>
    );
  };

  return (
    <svg
      ref={svgRef}
      className="polar-svg"
      viewBox={`0 0 ${W} ${H}`}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      <defs>
        <pattern id="polar-grid" width="40" height="40" patternUnits="userSpaceOnUse">
          <path d="M 40 0 L 0 0 0 40" fill="none" stroke="#16233d" strokeWidth="1" />
        </pattern>
      </defs>
      <rect x={0} y={0} width={W} height={H} fill="url(#polar-grid)" />
      <rect x={0} y={0} width={W} height={H} fill="#0a1326" opacity={0.35} />

      {/* 通道与源/探测器 */}
      {renderLane('useful', LANE_Y.useful)}
      {renderLane('interference', LANE_Y.interference)}

      {/* 器件链 */}
      {devices.map((d, i) => {
        const cx = xs[i];
        const ang = displayAngle(d);
        const rad = (ang * Math.PI) / 180;
        const dx = Math.cos(rad);
        const dy = -Math.sin(rad); // 数学 y 翻转到 SVG
        const half = 62;
        const tipX = cx + half * dx;
        const tipY = CHAIN_Y + half * dy;
        const previewing = !!preview && d.adjustable && preview.angles[d.id] !== undefined;
        const axisColor = previewing ? '#facc15' : '#e2e8f0';
        const color = KIND_COLOR[d.kind];
        return (
          <g key={d.id} className="polar-device">
            {/* 板体（可点按旋转的热区） */}
            <rect
              x={cx - 15}
              y={CHAIN_Y - 82}
              width={30}
              height={164}
              rx={9}
              fill={d.kind === 'polarizer' ? 'rgba(56,189,248,0.10)' : 'rgba(167,139,250,0.12)'}
              stroke={color}
              strokeWidth={2}
              className="polar-plate-hit"
              onPointerDown={onPlatePointerDown(d)}
            >
              <title>{`${d.label}：拖动板体或黄色手柄改变方位角（当前 ${ang}°）`}</title>
            </rect>
            {/* 方位轴 */}
            <line
              x1={cx - half * dx}
              y1={CHAIN_Y - half * dy}
              x2={tipX}
              y2={tipY}
              stroke={axisColor}
              strokeWidth={3.5}
              strokeLinecap="round"
              pointerEvents="none"
            />
            {/* 轴端拖柄 */}
            <circle
              cx={tipX}
              cy={tipY}
              r={9}
              className="polar-angle-handle"
              onPointerDown={onPlatePointerDown(d)}
            >
              <title>拖动改变 {d.label} 角度</title>
            </circle>
            {/* 中心轴点 */}
            <circle cx={cx} cy={CHAIN_Y} r={4} fill={axisColor} pointerEvents="none" />
            {/* 标签 */}
            <text x={cx} y={CHAIN_Y - 92} textAnchor="middle" className="polar-device-label" fill={color}>
              {d.label}
              {d.adjustable ? ' · 可调' : ''}
            </text>
            <text x={cx} y={CHAIN_Y + 100} textAnchor="middle" className="polar-device-angle" fill="#cbd5e1">
              {d.kind === 'polarizer' ? '偏振片' : '延迟片 δ'} {fmtPower(ang, 1)}°
              {d.kind === 'retarder' ? ` / δ=${fmtPower(d.deltaDeg, 0)}°` : ''}
              {previewing ? ' · 预览' : ''}
            </text>
          </g>
        );
      })}

      {devices.length === 0 && (
        <text x={W / 2} y={CHAIN_Y} textAnchor="middle" className="polar-empty">
          器件链为空：请在左侧「器件链」添加偏振片或理想延迟片
        </text>
      )}

      <text x={16} y={H - 14} className="polar-footnote">
        示意：角度按题面二维矩阵定义（0° 沿基矢 x，逆时针为正）；画布为逐片实验基准角，校准偏移在推荐证据中逐情景叠加。
      </text>
    </svg>
  );
}

/** 源节点内的偏振方向小 glyph（取权重最大纯态的实方向；混合态以圆环表示） */
function SourceGlyph({ role, lab, laneY }: { role: 'useful' | 'interference'; lab: PolarLabApi; laneY: number }) {
  const src = lab.doc?.sources.find((s) => s.role === role);
  const color = ROLE_COLOR[role];
  if (!src || src.pure.length === 0) {
    return <circle cx={SOURCE_X} cy={laneY} r={10} fill="none" stroke={color} strokeWidth={1.5} strokeDasharray="3 3" />;
  }
  const top = [...src.pure].sort((a, b) => b.weight - a.weight)[0];
  const imag = Math.abs(top.e.x.im) + Math.abs(top.e.y.im) > 1e-12;
  if (imag) {
    return (
      <g pointerEvents="none">
        <ellipse cx={SOURCE_X} cy={laneY} rx={12} ry={7} fill="none" stroke={color} strokeWidth={1.8} />
        <circle cx={SOURCE_X} cy={laneY} r={2.5} fill={color} />
      </g>
    );
  }
  const ang = (Math.atan2(top.e.y.re, top.e.x.re) * 180) / Math.PI;
  const rad = (ang * Math.PI) / 180;
  const vx = Math.cos(rad);
  const vy = -Math.sin(rad);
  return (
    <line
      x1={SOURCE_X - 13 * vx}
      y1={laneY - 13 * vy}
      x2={SOURCE_X + 13 * vx}
      y2={laneY + 13 * vy}
      stroke={color}
      strokeWidth={2.6}
      strokeLinecap="round"
      pointerEvents="none"
    />
  );
}
