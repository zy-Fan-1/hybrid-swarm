// 纯原创 SVG 蜂巢拓扑图与消息流向图渲染（支持蜂巢密铺靠近磁吸、手动拖拽排布、旁侧展开简介卡、时间轴回放与缩放复位）
import { renderBeeAvatar, renderPixelBeeSvg } from './bees.js';
import {
  EVENT_KIND_LABELS,
  STATUS_LABELS,
  TIER_META,
  buildActorResolver,
  formatActorDisplayName,
  reasoningLabel,
} from './labels.js';

export const HIVE_HEX_R = 54;
export const HIVE_HEX_GAP = 7;
export const HIVE_HEX_STEP = HIVE_HEX_R * Math.sqrt(3) + HIVE_HEX_GAP; // ~100.5px，保留均匀细缝密铺

const HEX_RING1_AXIAL = [
  { q: 1, r: -1 },
  { q: 1, r: 0 },
  { q: 0, r: 1 },
  { q: -1, r: 1 },
  { q: -1, r: 0 },
  { q: 0, r: -1 },
];

const HEX_RING2_AXIAL = [
  { q: 2, r: -1 },
  { q: 1, r: 1 },
  { q: -1, r: 2 },
  { q: -2, r: 1 },
  { q: -1, r: -1 },
  { q: 1, r: -2 },
  { q: 2, r: -2 },
  { q: 2, r: 0 },
  { q: 0, r: 2 },
  { q: -2, r: 2 },
  { q: -2, r: 0 },
  { q: 0, r: -2 },
];

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function truncateText(text, maxLen = 12) {
  const s = String(text || '');
  return s.length > maxLen ? `${s.slice(0, maxLen - 1)}…` : s;
}

function estimateVisualTextWidth(text) {
  let w = 0;
  for (const ch of String(text || '')) {
    w += ch.charCodeAt(0) > 255 ? 11.4 : 6.8;
  }
  return w;
}

function formatDurationShort(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return '0秒';
  if (ms < 1000) return `${Math.round(ms)}毫秒`;
  const sec = Math.floor(ms / 1000);
  if (sec < 60) return `${sec}秒`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return s > 0 ? `${m}分${s}秒` : `${m}分钟`;
}

function hexPoints(cx, cy, r) {
  const pts = [];
  for (let i = 0; i < 6; i++) {
    const angle = ((60 * i - 90) * Math.PI) / 180;
    const x = cx + r * Math.cos(angle);
    const y = cy + r * Math.sin(angle);
    pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
  }
  return pts.join(' ');
}

function axialToPixel(q, r, originX, originY) {
  return {
    x: originX + HIVE_HEX_STEP * (q + r / 2),
    y: originY + HIVE_HEX_STEP * (Math.sqrt(3) / 2) * r,
  };
}

function pixelToAxial(x, y, originX, originY) {
  const px = x - originX;
  const py = y - originY;
  const qf = (px - py / Math.sqrt(3)) / HIVE_HEX_STEP;
  const rf = ((py * 2) / Math.sqrt(3)) / HIVE_HEX_STEP;
  const sf = -qf - rf;
  let rq = Math.round(qf);
  let rr = Math.round(rf);
  let rs = Math.round(sf);
  const qDiff = Math.abs(rq - qf);
  const rDiff = Math.abs(rr - rf);
  const sDiff = Math.abs(rs - sf);
  if (qDiff > rDiff && qDiff > sDiff) rq = -rr - rs;
  else if (rDiff > sDiff) rr = -rq - rs;
  return { q: rq, r: rr };
}

function getStatusStroke(status) {
  if (status === 'done') return { stroke: 'var(--sw-sage)', fill: 'var(--sw-sage-bg)', dash: '' };
  if (status === 'running') return { stroke: 'var(--sw-blue)', fill: 'var(--sw-blue-bg)', dash: '' };
  if (status === 'waiting') return { stroke: 'var(--sw-amber)', fill: 'var(--sw-amber-bg)', dash: '5 4' };
  if (status === 'error' || status === 'aborted') {
    return { stroke: 'var(--sw-red)', fill: 'var(--sw-red-bg)', dash: '' };
  }
  return { stroke: 'var(--hs-border-strong)', fill: 'var(--hs-bg-secondary)', dash: '' };
}

function computeVisibleEvents(swarmView, graphUi) {
  const all = Array.isArray(swarmView?.events) ? swarmView.events : [];
  if (graphUi.live || all.length === 0) {
    return { visible: all, cursor: all.length, total: all.length, activeEvent: all[all.length - 1] || null };
  }
  const cursor = Math.max(0, Math.min(all.length, graphUi.cursor));
  const visible = all.slice(0, cursor);
  return { visible, cursor, total: all.length, activeEvent: cursor > 0 ? visible[cursor - 1] : null };
}

function renderEmbeddedBee(tier, x, y, size = 18) {
  const raw = renderPixelBeeSvg(tier, size);
  const inner = raw.replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '');
  return `<svg x="${(x - size / 2).toFixed(1)}" y="${(y - size / 2).toFixed(1)}" width="${size}" height="${size}" viewBox="0 0 16 16" shape-rendering="crispEdges">${inner}</svg>`;
}

function buildCurvedPath(x1, y1, x2, y2, bend = 26, padStartMax = 34, padEndMax = 38) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const dist = Math.hypot(dx, dy) || 1;
  const padStart = Math.min(padStartMax, dist * 0.25);
  const padEnd = Math.min(padEndMax, dist * 0.28);
  const sx = x1 + (dx / dist) * padStart;
  const sy = y1 + (dy / dist) * padStart;
  const ex = x2 - (dx / dist) * padEnd;
  const ey = y2 - (dy / dist) * padEnd;
  const mx = (sx + ex) / 2;
  const my = (sy + ey) / 2;
  const nx = -dy / dist;
  const ny = dx / dist;
  const cx = mx + nx * bend;
  const cy = my + ny * bend;
  return {
    d: `M ${sx.toFixed(1)} ${sy.toFixed(1)} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}`,
    lx: (0.25 * sx + 0.5 * cx + 0.25 * ex).toFixed(1),
    ly: (0.25 * sy + 0.5 * cy + 0.25 * ey).toFixed(1),
    nx,
    ny,
  };
}

function getNodeOffset(graphUi, mode, nodeId) {
  const off = graphUi?.nodeOffsets?.[mode]?.[nodeId];
  if (!off || typeof off.x !== 'number' || typeof off.y !== 'number') {
    return { x: 0, y: 0 };
  }
  return off;
}

function clampNodeCoord(x, y, W, H, marginX = 48, marginY = 34) {
  return {
    x: Math.max(marginX, Math.min(W - marginX, x)),
    y: Math.max(marginY, Math.min(H - marginY, y)),
  };
}

function buildMemberHoverMeta(member, events, resolveActorId) {
  const canonicalId = member.id || member.name;
  let sentCount = 0;
  let recvCount = 0;
  for (const ev of events) {
    const src = resolveActorId(ev.from);
    const dst = resolveActorId(ev.to);
    if (src === canonicalId) sentCount += 1;
    if (dst === canonicalId) recvCount += 1;
  }

  return {
    kind: 'member',
    member,
    sentCount,
    recvCount,
  };
}

/**
 * 统一计算蜂巢拓扑的基准晶格与当前节点位置（供渲染和靠近磁吸共享）
 */
export function getHiveLayoutMeta(swarmView, graphUi) {
  const members = Array.isArray(swarmView?.members) ? swarmView.members : [];
  const threads = Array.isArray(swarmView?.threads) ? swarmView.threads : [];
  const coordinator = members.find((m) => m.id === 'coordinator' || m.tier === 'top') || {
    id: 'coordinator',
    name: 'coordinator',
    tier: 'top',
    difficulty: 'L1',
    roleLabel: '顶层总控',
    status: 'idle',
  };

  const nonTopMembers = members.filter((m) => m.id !== coordinator.id);
  const cells = [];
  if (threads.length > 0) {
    for (const th of threads) {
      const mList = (th.memberIds || [])
        .map((id) => members.find((m) => m.id === id || m.name === id))
        .filter(Boolean);
      cells.push({
        id: th.id,
        title: th.title || th.id,
        goal: th.goal || '',
        status: th.status || 'idle',
        members: mList,
        doneTasks: th.doneTasks ?? 0,
        totalTasks: th.totalTasks ?? mList.length,
        isThread: true,
      });
    }
  } else if (nonTopMembers.length > 0) {
    for (const m of nonTopMembers.slice(0, 12)) {
      cells.push({
        id: m.id,
        title: formatActorDisplayName(m.name || m.id),
        goal: m.taskSummary || '',
        status: m.status || 'idle',
        members: [m],
        doneTasks: m.status === 'done' ? 1 : 0,
        totalTasks: 1,
        isThread: false,
      });
    }
  }

  const hasSecondRing = cells.length > 6;
  const W = hasSecondRing ? 600 : 480;
  const H = hasSecondRing ? 496 : 384;
  const baseCx = W / 2;
  const baseCy = H / 2;

  const coordOff = getNodeOffset(graphUi, 'hive', 'coordinator');
  const coordPos = clampNodeCoord(baseCx + coordOff.x, baseCy + coordOff.y, W, H, 58, HIVE_HEX_R + 6);

  const slotsAxial = [...HEX_RING1_AXIAL, ...HEX_RING2_AXIAL];
  const cellNodes = cells.map((cell, idx) => {
    const ax = slotsAxial[idx] || { q: idx - 12, r: 2 };
    const base = axialToPixel(ax.q, ax.r, baseCx, baseCy);
    const off = getNodeOffset(graphUi, 'hive', cell.id);
    const pos = clampNodeCoord(base.x + off.x, base.y + off.y, W, H, 58, HIVE_HEX_R + 6);
    return {
      ...cell,
      baseX: base.x,
      baseY: base.y,
      x: pos.x,
      y: pos.y,
    };
  });

  return {
    W,
    H,
    baseCx,
    baseCy,
    coordinator,
    nonTopMembers,
    coordBase: { x: baseCx, y: baseCy },
    coordPos,
    cellNodes,
  };
}

/**
 * 蜂巢靠近磁吸计算：在任意节点靠近空白密铺晶格时自动对齐，并输出吸附目标槽位预览
 */
export function computeHiveSnap(swarmView, graphUi, movingNodeId, rawOffset) {
  const layout = getHiveLayoutMeta(swarmView, graphUi);
  const { W, H, baseCx, baseCy, coordBase, coordPos, cellNodes } = layout;

  const movingNode = movingNodeId === 'coordinator'
    ? { id: 'coordinator', baseX: coordBase.x, baseY: coordBase.y }
    : cellNodes.find((c) => c.id === movingNodeId);

  if (!movingNode) {
    return { snapped: false, previewSlot: null, offset: rawOffset };
  }

  const target = clampNodeCoord(
    movingNode.baseX + (rawOffset?.x || 0),
    movingNode.baseY + (rawOffset?.y || 0),
    W,
    H,
    58,
    HIVE_HEX_R + 6
  );
  const clampedRawOffset = {
    x: Math.round((target.x - movingNode.baseX) * 10) / 10,
    y: Math.round((target.y - movingNode.baseY) * 10) / 10,
  };

  if (graphUi?.hexSnap === false) {
    return { snapped: false, previewSlot: null, offset: clampedRawOffset };
  }

  // 收集其他所有已放置节点，避免吸附到已被占用的位置
  const others = [];
  if (movingNodeId !== 'coordinator') {
    others.push({ x: coordPos.x, y: coordPos.y });
  }
  for (const c of cellNodes) {
    if (c.id !== movingNodeId) {
      others.push({ x: c.x, y: c.y });
    }
  }

  // 候选晶格：围绕各已有节点的 6 个密铺邻接位 + 指针所在最近晶格的 6 邻接位（保证随时靠近任何模块都能无缝密铺）
  const candidateMap = new Map();
  const addAxialCandidate = (q, r) => {
    const key = `${q},${r}`;
    if (candidateMap.has(key)) return;
    const pt = axialToPixel(q, r, baseCx, baseCy);
    if (pt.x < 56 || pt.x > W - 56 || pt.y < HIVE_HEX_R + 4 || pt.y > H - (HIVE_HEX_R + 4)) return;
    // 检查是否被其他节点占据
    const occupied = others.some((o) => Math.hypot(o.x - pt.x, o.y - pt.y) < HIVE_HEX_STEP * 0.65);
    if (!occupied) {
      candidateMap.set(key, { q, r, x: pt.x, y: pt.y });
    }
  };

  // 以已有节点的最近晶格为锚点扩展 6 个密铺邻位（这样拖出任意一个节点再拖回来都能紧贴周围密铺）
  for (const o of others) {
    const centerAx = pixelToAxial(o.x, o.y, baseCx, baseCy);
    addAxialCandidate(centerAx.q, centerAx.r);
    for (const d of HEX_RING1_AXIAL) {
      addAxialCandidate(centerAx.q + d.q, centerAx.r + d.r);
    }
  }
  // 兜底也加入中心标准 2 圈空位
  addAxialCandidate(0, 0);
  for (const a of [...HEX_RING1_AXIAL, ...HEX_RING2_AXIAL]) {
    addAxialCandidate(a.q, a.r);
  }

  let bestSlot = null;
  let bestDist = Infinity;
  for (const slot of candidateMap.values()) {
    const d = Math.hypot(slot.x - target.x, slot.y - target.y);
    if (d < bestDist) {
      bestDist = d;
      bestSlot = slot;
    }
  }

  const SNAP_THRESHOLD = 38;
  const GUIDE_THRESHOLD = 62;

  if (bestSlot && bestDist <= SNAP_THRESHOLD) {
    return {
      snapped: true,
      previewSlot: bestSlot,
      offset: {
        x: Math.round((bestSlot.x - movingNode.baseX) * 10) / 10,
        y: Math.round((bestSlot.y - movingNode.baseY) * 10) / 10,
      },
    };
  }

  if (bestSlot && bestDist <= GUIDE_THRESHOLD) {
    return {
      snapped: false,
      previewSlot: bestSlot,
      offset: clampedRawOffset,
    };
  }

  return {
    snapped: false,
    previewSlot: null,
    offset: clampedRawOffset,
  };
}

function renderHiveSvg(swarmView, graphUi, visibleEvents, activeEvent) {
  const members = Array.isArray(swarmView?.members) ? swarmView.members : [];
  const summary = swarmView?.summary || {};
  const layout = getHiveLayoutMeta(swarmView, graphUi);
  const { W, H, coordinator, nonTopMembers, coordPos, cellNodes } = layout;
  const cx = coordPos.x;
  const cy = coordPos.y;

  const resolveActorId = buildActorResolver(members);
  const hoverItems = new Map();
  const nodeCoords = new Map();
  nodeCoords.set('coordinator', { x: cx, y: cy });
  nodeCoords.set(coordinator.id, { x: cx, y: cy });
  nodeCoords.set(coordinator.name, { x: cx, y: cy });
  nodeCoords.set('顶层总控', { x: cx, y: cy });

  for (const cell of cellNodes) {
    for (const m of cell.members) {
      nodeCoords.set(m.id, { x: cell.x, y: cell.y });
      nodeCoords.set(m.name, { x: cell.x, y: cell.y });
      nodeCoords.set(formatActorDisplayName(m.name || m.id), { x: cell.x, y: cell.y });
    }
  }

  // 吸附引导虚线槽位（拖拽靠近密铺位时显示）
  let snapGhostSvg = '';
  const preview = graphUi?.snapPreview;
  if (preview && preview.slot) {
    const s = preview.slot;
    snapGhostSvg = `
      <polygon
        points="${hexPoints(s.x, s.y, HIVE_HEX_R)}"
        class="graph-snap-ghost ${preview.snapped ? 'is-snapped' : ''}"
      />
    `;
  }

  // 正在等待的虚线连接（中心指向 waiting 节点）
  const waitingLines = cellNodes
    .filter((c) => c.status === 'waiting')
    .map((c) => {
      const p = buildCurvedPath(cx, cy, c.x, c.y, 14, 46, 46);
      const waitHoverKey = `wait:${c.id}`;
      hoverItems.set(waitHoverKey, {
        kind: 'waiting',
        fromName: '顶层总控',
        toName: c.title,
        text: '正在等待该节点返回或等待确认决策',
      });
      return `<path class="graph-edge" data-hover-key="${escapeHtml(waitHoverKey)}" d="${p.d}" fill="none" stroke="var(--sw-amber)" stroke-width="1.8" stroke-dasharray="5 4" marker-end="url(#arrow-amber)" opacity="0.88"/>`;
    })
    .join('');

  // 活跃最新消息蓝色弧线
  let activeArcSvg = '';
  if (activeEvent) {
    const fromKey = resolveActorId(activeEvent.from) || activeEvent.from;
    const toKey = resolveActorId(activeEvent.to) || activeEvent.to;
    const fromPt = nodeCoords.get(fromKey);
    const toPt = nodeCoords.get(toKey);
    if (fromPt && toPt && (fromPt.x !== toPt.x || fromPt.y !== toPt.y)) {
      // 始终让焦点消息弧线向偏上方拱起，并将 #序号 徽章置于蓝线上方不压线
      const bendSign = toPt.x < fromPt.x ? 1 : -1;
      const p = buildCurvedPath(fromPt.x, fromPt.y, toPt.x, toPt.y, 28 * bendSign, 44, 46);
      let ox = p.nx * bendSign;
      let oy = p.ny * bendSign;
      if (oy > -0.25) {
        // 接近垂直连线时向右侧或上方微偏，保持在蓝线旁侧/上方清晰可读
        ox = ox >= 0 ? Math.max(ox, 0.7) : Math.min(ox, -0.7);
        oy = -0.7;
        const olen = Math.hypot(ox, oy) || 1;
        ox /= olen;
        oy /= olen;
      }
      const badgeX = (Number(p.lx) + ox * 16).toFixed(1);
      const badgeY = (Number(p.ly) + oy * 16).toFixed(1);
      const edgeHoverKey = `active:${activeEvent.seq}`;
      hoverItems.set(edgeHoverKey, {
        kind: 'edge',
        fromName: formatActorDisplayName(activeEvent.from),
        toName: formatActorDisplayName(activeEvent.to),
        count: 1,
        isActive: true,
        events: [activeEvent],
      });
      activeArcSvg = `
        <g class="graph-edge" data-hover-key="${escapeHtml(edgeHoverKey)}">
          <path d="${p.d}" fill="none" stroke="transparent" stroke-width="14"/>
          <path d="${p.d}" fill="none" stroke="var(--sw-blue)" stroke-width="2.4" marker-end="url(#arrow-blue)" class="graph-active-arc"/>
          <g transform="translate(${badgeX}, ${badgeY})">
            <rect x="-15" y="-9" width="30" height="18" rx="9" fill="var(--hs-bg-primary)" stroke="var(--sw-blue)" stroke-width="1.2"/>
            <text x="0" y="3.5" text-anchor="middle" class="graph-edge-label" fill="var(--sw-blue)">#${escapeHtml(activeEvent.seq)}</text>
          </g>
        </g>
      `;
    }
  }

  // 外圈线程/成员六边形
  const outerHexSvg = cellNodes
    .map((cell) => {
      const st = getStatusStroke(cell.status);
      const singleMember = cell.members.length === 1 ? cell.members[0] : null;
      const hoverKey = `node:hive:${cell.id}`;
      if (singleMember) {
        hoverItems.set(hoverKey, buildMemberHoverMeta(singleMember, visibleEvents, resolveActorId));
      } else {
        hoverItems.set(hoverKey, {
          kind: 'thread',
          thread: cell,
        });
      }

      const clickAction = singleMember
        ? `data-action="open-member-detail" data-member-id="${escapeHtml(singleMember.id || singleMember.name)}"`
        : cell.isThread
          ? `data-action="open-thread-detail" data-thread-id="${escapeHtml(cell.id)}"`
          : '';

      const bees = cell.members.slice(0, 3);
      let beesSvg = '';
      if (bees.length === 0) {
        beesSvg = renderEmbeddedBee('bottom', cell.x, cell.y - 11, 20);
      } else if (bees.length === 1) {
        beesSvg = renderEmbeddedBee(bees[0].tier || 'bottom', cell.x, cell.y - 11, 22);
      } else {
        const gap = 20;
        const startX = cell.x - ((bees.length - 1) * gap) / 2;
        beesSvg = bees
          .map((m, i) => renderEmbeddedBee(m.tier || 'bottom', startX + i * gap, cell.y - 10, 17))
          .join('');
      }

      const subLabel =
        cell.members.length > 1
          ? `${cell.doneTasks}/${cell.totalTasks} 项 · ${cell.members.length} 位成员`
          : STATUS_LABELS[cell.status] || '待命中';

      return `
        <g
          class="graph-node"
          data-node-id="${escapeHtml(cell.id)}"
          data-node-mode="hive"
          data-hover-key="${escapeHtml(hoverKey)}"
          ${clickAction}
          role="button"
          tabindex="0"
        >
          <polygon
            points="${hexPoints(cell.x, cell.y, HIVE_HEX_R)}"
            fill="${st.fill}"
            stroke="${st.stroke}"
            stroke-width="${cell.status === 'running' ? '2.2' : '1.6'}"
            ${st.dash ? `stroke-dasharray="${st.dash}"` : ''}
          />
          ${beesSvg}
          <text x="${cell.x.toFixed(1)}" y="${(cell.y + 15).toFixed(1)}" text-anchor="middle" class="graph-node-title">${escapeHtml(truncateText(cell.title, 12))}</text>
          <text x="${cell.x.toFixed(1)}" y="${(cell.y + 29).toFixed(1)}" text-anchor="middle" class="graph-node-sub">${escapeHtml(subLabel)}</text>
        </g>
      `;
    })
    .join('');

  const doneCount = summary.doneTasks ?? nonTopMembers.filter((m) => m.status === 'done').length;
  const totalCount = summary.totalTasks ?? nonTopMembers.length;

  const coordHoverKey = 'node:hive:coordinator';
  hoverItems.set(coordHoverKey, buildMemberHoverMeta(coordinator, visibleEvents, resolveActorId));

  const centerHexSvg = `
    <g
      class="graph-node is-coord"
      data-node-id="coordinator"
      data-node-mode="hive"
      data-hover-key="${escapeHtml(coordHoverKey)}"
      data-action="open-member-detail"
      data-member-id="${escapeHtml(coordinator.id)}"
      role="button"
      tabindex="0"
    >
      <polygon
        points="${hexPoints(cx, cy, HIVE_HEX_R)}"
        fill="var(--sw-top-hex-fill)"
        stroke="var(--sw-top-hex-stroke)"
        stroke-width="2"
      />
      ${renderEmbeddedBee('top', cx, cy - 13, 24)}
      <text x="${cx.toFixed(1)}" y="${(cy + 14).toFixed(1)}" text-anchor="middle" class="graph-center-title">顶层总控</text>
      <text x="${cx.toFixed(1)}" y="${(cy + 29).toFixed(1)}" text-anchor="middle" class="graph-center-sub">${doneCount}/${totalCount} 项已完成</text>
    </g>
  `;

  const scale = graphUi.zoom || 1;
  const tx = (W / 2) * (1 - scale);
  const ty = (H / 2) * (1 - scale);

  return {
    hoverItems,
    svgHtml: `
      <svg class="graph-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">
        <defs>
          <marker id="arrow-blue" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="var(--sw-blue)"/>
          </marker>
          <marker id="arrow-amber" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="var(--sw-amber)"/>
          </marker>
        </defs>
        <g class="graph-viewport" transform="translate(${tx.toFixed(1)}, ${ty.toFixed(1)}) scale(${scale.toFixed(2)})">
          ${snapGhostSvg}
          ${waitingLines}
          ${outerHexSvg}
          ${centerHexSvg}
          ${activeArcSvg}
        </g>
      </svg>
    `,
  };
}

function renderMentionSvg(swarmView, graphUi, visibleEvents, activeEvent) {
  const members = Array.isArray(swarmView?.members) ? swarmView.members : [];
  const coordinator = members.find((m) => m.id === 'coordinator' || m.tier === 'top') || {
    id: 'coordinator',
    name: 'coordinator',
    tier: 'top',
    difficulty: 'L1',
    roleLabel: '顶层总控',
    status: 'idle',
  };
  const others = members.filter((m) => m.id !== coordinator.id);
  const resolveActorId = buildActorResolver([coordinator, ...others]);

  const W = 680;
  const H = 400;
  const baseCx = W / 2;
  const baseCy = H / 2;
  const rx = others.length > 5 ? 235 : 210;
  const ry = others.length > 5 ? 142 : 126;

  const coordOff = getNodeOffset(graphUi, 'mention', coordinator.id);
  const coordPos = clampNodeCoord(baseCx + coordOff.x, baseCy + coordOff.y, W, H, 76, 26);

  const nodes = [
    { ...coordinator, x: coordPos.x, y: coordPos.y, isTop: true },
    ...others.map((m, i) => {
      const count = others.length;
      const angle = count === 1 ? 0 : (2 * Math.PI * i) / count - Math.PI / 2;
      const bx = baseCx + rx * Math.cos(angle);
      const by = baseCy + ry * Math.sin(angle);
      const off = getNodeOffset(graphUi, 'mention', m.id);
      const pos = clampNodeCoord(bx + off.x, by + off.y, W, H, 76, 26);
      return {
        ...m,
        x: pos.x,
        y: pos.y,
        isTop: false,
      };
    }),
  ];

  const byId = new Map(nodes.map((n) => [n.id, n]));
  const hoverItems = new Map();

  const edgeMap = new Map();
  for (const ev of visibleEvents) {
    const srcId = resolveActorId(ev.from);
    const dstId = resolveActorId(ev.to);
    const src = srcId ? byId.get(srcId) : null;
    const dst = dstId ? byId.get(dstId) : null;
    if (!src || !dst || src.id === dst.id) continue;
    const key = `${src.id}-->${dst.id}`;
    const existing = edgeMap.get(key) || { src, dst, count: 0, latestSeq: 0, events: [] };
    existing.count += 1;
    existing.latestSeq = ev.seq || existing.latestSeq;
    existing.events.push(ev);
    edgeMap.set(key, existing);
  }

  const activeSrcId = activeEvent ? resolveActorId(activeEvent.from) : null;
  const activeDstId = activeEvent ? resolveActorId(activeEvent.to) : null;

  const edgesSvg = Array.from(edgeMap.values())
    .map((edge) => {
      const isActive = activeEvent && activeSrcId === edge.src.id && activeDstId === edge.dst.id;
      const hasReverse = edgeMap.has(`${edge.dst.id}-->${edge.src.id}`);
      const bend = hasReverse ? 28 : 16;
      const p = buildCurvedPath(edge.src.x, edge.src.y, edge.dst.x, edge.dst.y, bend);
      const strokeW = Math.min(3.4, 1.4 + Math.log2(edge.count + 1) * 0.85);
      const color = isActive ? 'var(--sw-blue)' : 'var(--hs-text-tertiary)';
      const marker = isActive ? 'url(#m-arrow-blue)' : 'url(#m-arrow-muted)';

      const edgeHoverKey = `edge:${edge.src.id}-->${edge.dst.id}`;
      hoverItems.set(edgeHoverKey, {
        kind: 'edge',
        fromName: formatActorDisplayName(edge.src.name || edge.src.id),
        toName: formatActorDisplayName(edge.dst.name || edge.dst.id),
        count: edge.count,
        isActive,
        events: edge.events,
      });

      return `
        <g class="graph-edge" data-hover-key="${escapeHtml(edgeHoverKey)}">
          <path d="${p.d}" fill="none" stroke="transparent" stroke-width="14"/>
          <path d="${p.d}" fill="none" stroke="${color}" stroke-width="${strokeW.toFixed(2)}" marker-end="${marker}" opacity="${isActive ? '1' : '0.72'}"/>
          <circle cx="${p.lx}" cy="${p.ly}" r="10" fill="var(--hs-bg-primary)" stroke="${color}" stroke-width="1.2"/>
          <text x="${p.lx}" y="${(Number(p.ly) + 3.5).toFixed(1)}" text-anchor="middle" class="graph-edge-label" fill="${isActive ? 'var(--sw-blue)' : 'var(--hs-text-secondary)'}">${edge.count}</text>
        </g>
      `;
    })
    .join('');

  const capsulesSvg = nodes
    .map((n) => {
      const st = getStatusStroke(n.status);
      const displayName = formatActorDisplayName(n.name || n.id);
      const tierCode = TIER_META[n.tier]?.code || 'L3';
      const label = `@${truncateText(displayName, 14)}`;
      const textW = estimateVisualTextWidth(label);
      const capW = Math.max(122, Math.min(204, Math.ceil(textW + 72)));
      const capH = 34;
      const x0 = n.x - capW / 2;
      const y0 = n.y - capH / 2;

      const hoverKey = `node:mention:${n.id}`;
      hoverItems.set(hoverKey, buildMemberHoverMeta(n, visibleEvents, resolveActorId));

      const tierPillX = x0 + capW - 30;
      const tierPillY = n.y - 8;

      if (n.isTop) {
        return `
          <g
            class="graph-node is-coord"
            data-node-id="${escapeHtml(n.id)}"
            data-node-mode="mention"
            data-hover-key="${escapeHtml(hoverKey)}"
            data-action="open-member-detail"
            data-member-id="${escapeHtml(n.id)}"
            role="button"
            tabindex="0"
          >
            <rect x="${(x0 - 4).toFixed(1)}" y="${(y0 - 4).toFixed(1)}" width="${(capW + 8).toFixed(1)}" height="${(capH + 8).toFixed(1)}" rx="21" fill="none" stroke="var(--hs-border-strong)" stroke-width="1.2" stroke-dasharray="4 3"/>
            <rect x="${x0.toFixed(1)}" y="${y0.toFixed(1)}" width="${capW.toFixed(1)}" height="${capH}" rx="17" fill="var(--sw-top-hex-fill)" stroke="var(--sw-top-hex-stroke)" stroke-width="1.5"/>
            ${renderEmbeddedBee('top', x0 + 19, n.y, 17)}
            <text x="${(x0 + 34).toFixed(1)}" y="${(n.y + 4).toFixed(1)}" class="graph-center-title" style="font-size:11.5px;">${escapeHtml(label)}</text>
            <rect x="${tierPillX.toFixed(1)}" y="${tierPillY.toFixed(1)}" width="22" height="16" rx="5" fill="rgba(250,204,21,0.18)"/>
            <text x="${(tierPillX + 11).toFixed(1)}" y="${(n.y + 3.5).toFixed(1)}" text-anchor="middle" class="graph-tier-tag is-l1">${tierCode}</text>
          </g>
        `;
      }

      const tierTagCls = n.tier === 'mid' ? 'is-l2' : 'is-l3';
      const tierTagFill = n.tier === 'mid' ? 'rgba(99,102,241,0.14)' : 'rgba(20,184,166,0.14)';

      return `
        <g
          class="graph-node"
          data-node-id="${escapeHtml(n.id)}"
          data-node-mode="mention"
          data-hover-key="${escapeHtml(hoverKey)}"
          data-action="open-member-detail"
          data-member-id="${escapeHtml(n.id)}"
          role="button"
          tabindex="0"
        >
          <rect x="${x0.toFixed(1)}" y="${y0.toFixed(1)}" width="${capW.toFixed(1)}" height="${capH}" rx="17" fill="${st.fill}" stroke="${st.stroke}" stroke-width="1.5" ${st.dash ? `stroke-dasharray="${st.dash}"` : ''}/>
          ${renderEmbeddedBee(n.tier || 'bottom', x0 + 19, n.y, 16)}
          <text x="${(x0 + 34).toFixed(1)}" y="${(n.y + 4).toFixed(1)}" class="graph-node-title">${escapeHtml(label)}</text>
          <rect x="${tierPillX.toFixed(1)}" y="${tierPillY.toFixed(1)}" width="22" height="16" rx="5" fill="${tierTagFill}"/>
          <text x="${(tierPillX + 11).toFixed(1)}" y="${(n.y + 3.5).toFixed(1)}" text-anchor="middle" class="graph-tier-tag ${tierTagCls}">${tierCode}</text>
        </g>
      `;
    })
    .join('');

  const scale = graphUi.zoom || 1;
  const tx = (W / 2) * (1 - scale);
  const ty = (H / 2) * (1 - scale);

  return {
    hoverItems,
    svgHtml: `
      <svg class="graph-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">
        <defs>
          <marker id="m-arrow-blue" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="var(--sw-blue)"/>
          </marker>
          <marker id="m-arrow-muted" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="var(--hs-text-tertiary)"/>
          </marker>
        </defs>
        <g class="graph-viewport" transform="translate(${tx.toFixed(1)}, ${ty.toFixed(1)}) scale(${scale.toFixed(2)})">
          ${edgesSvg}
          ${capsulesSvg}
        </g>
      </svg>
    `,
  };
}

/**
 * 渲染鼠标悬停时在模块旁侧展开的简介卡片内容
 */
export function renderGraphHoverCardContent(item) {
  if (!item) return '';

  if (item.kind === 'waiting') {
    return `
      <div class="gh-head">
        <span class="pill pill-warning">等待响应</span>
        <span class="gh-title">@${escapeHtml(item.fromName)} ⇢ @${escapeHtml(item.toName)}</span>
      </div>
      <div class="gh-desc">${escapeHtml(item.text)}</div>
    `;
  }

  if (item.kind === 'edge') {
    const recent = (item.events || []).slice(-2).reverse();
    return `
      <div class="gh-head">
        <span class="pill ${item.isActive ? 'pill-info' : 'pill-subtle'}">${item.isActive ? '当前焦点消息' : '历史消息连线'}</span>
        <span class="gh-title">@${escapeHtml(item.fromName)} → @${escapeHtml(item.toName)}</span>
      </div>
      <div class="gh-meta">累计发送 <strong>${item.count}</strong> 条消息（圆圈数字表示往来次数）</div>
      ${recent.length > 0 ? `
        <div class="gh-edge-list">
          ${recent.map((ev) => {
            const kLabel = EVENT_KIND_LABELS[ev.kind] || '消息';
            return `
              <div class="gh-edge-row">
                <span class="mono gh-seq">#${escapeHtml(ev.seq)}</span>
                <span class="gh-kind">${escapeHtml(kLabel)}</span>
                <span class="gh-edge-text">${escapeHtml(truncateText(ev.text || '', 54))}</span>
              </div>
            `;
          }).join('')}
        </div>
      ` : ''}
    `;
  }

  if (item.kind === 'thread') {
    const th = item.thread;
    const statusLabel = STATUS_LABELS[th.status] || '待命中';
    const members = Array.isArray(th.members) ? th.members : [];
    return `
      <div class="gh-head">
        <span class="gh-title">${escapeHtml(th.title)}</span>
        <span class="pill pill-subtle">${escapeHtml(statusLabel)}</span>
        <span class="pill pill-info pill-num">${th.doneTasks}/${th.totalTasks} 已完成</span>
      </div>
      ${th.goal ? `<div class="gh-desc">${escapeHtml(truncateText(th.goal, 96))}</div>` : ''}
      ${members.length > 0 ? `
        <div class="gh-thread-members">
          ${members.slice(0, 4).map((m) => `
            <div class="gh-thread-row">
              ${renderBeeAvatar(m, { size: 18 })}
              <span>@${escapeHtml(formatActorDisplayName(m.name || m.id))}</span>
              <span class="field-hint">${escapeHtml(STATUS_LABELS[m.status] || '待命中')}</span>
            </div>
          `).join('')}
        </div>
      ` : ''}
      <div class="gh-foot">点击查看线程详情 · 拖动可靠近磁吸密铺</div>
    `;
  }

  const m = item.member;
  const displayName = formatActorDisplayName(m.name || m.id);
  const tierInfo = TIER_META[m.tier] || TIER_META.bottom;
  const statusLabel = STATUS_LABELS[m.status] || '待命中';
  const statusCls = m.status === 'done'
    ? 'pill-success'
    : m.status === 'running'
      ? 'pill-info'
      : m.status === 'waiting'
        ? 'pill-warning'
        : (m.status === 'error' || m.status === 'aborted')
          ? 'pill-danger'
          : 'pill-subtle';
  const diffCls = m.tier === 'top' ? 'diff-l1' : m.tier === 'mid' ? 'diff-l2' : 'diff-l3';
  const modeText = m.mode === 'workspace-write' ? '可写改码' : m.mode === 'read-only' ? '只读探路' : '';
  const modCount = Array.isArray(m.modifiedFiles) ? m.modifiedFiles.length : 0;
  const summaryText = m.taskSummary || m.roleLabel || tierInfo.full;

  return `
    <div class="gh-head">
      ${renderBeeAvatar(m, { size: 24, showStatusDot: true })}
      <div class="gh-head-copy">
        <div class="gh-name-row">
          <span class="gh-title">@${escapeHtml(displayName)}</span>
          <span class="diff-badge ${diffCls}">${escapeHtml(tierInfo.code)} ${escapeHtml(tierInfo.short)}</span>
          <span class="pill ${statusCls}">${escapeHtml(statusLabel)}</span>
        </div>
        ${m.model ? `
          <div class="gh-model mono">
            ${escapeHtml(m.model)}${m.reasoningEffort ? ` · 思考深度：${escapeHtml(reasoningLabel(m.reasoningEffort))}` : ''}${modeText ? ` · ${escapeHtml(modeText)}` : ''}
          </div>
        ` : ''}
      </div>
    </div>
    <div class="gh-desc">${escapeHtml(truncateText(summaryText, 100))}</div>
    <div class="gh-stats">
      ${m.elapsedMs ? `<span>耗时 <strong>${escapeHtml(formatDurationShort(m.elapsedMs))}</strong></span>` : ''}
      ${m.steps !== undefined ? `<span>步数 <strong>${escapeHtml(m.maxSteps ? `${m.steps}/${m.maxSteps}` : m.steps)}</strong></span>` : ''}
      ${modCount > 0 ? `<span>改文件 <strong>${modCount} 个</strong></span>` : ''}
      <span>消息 <strong>发 ${item.sentCount} / 收 ${item.recvCount}</strong></span>
    </div>
    ${m.latestMessage ? `
      <div class="gh-latest">最新动态：${escapeHtml(truncateText(m.latestMessage, 76))}</div>
    ` : ''}
    <div class="gh-foot">点击查看完整详情 · 拖动可调整或磁吸密铺</div>
  `;
}

export function buildGraphScene(swarmView, graphUi) {
  const { visible, cursor, total, activeEvent } = computeVisibleEvents(swarmView, graphUi);
  const mode = graphUi.mode === 'mention' ? 'mention' : 'hive';
  const scene = mode === 'hive'
    ? renderHiveSvg(swarmView, graphUi, visible, activeEvent)
    : renderMentionSvg(swarmView, graphUi, visible, activeEvent);
  return {
    ...scene,
    visible,
    cursor,
    total,
    activeEvent,
    mode,
  };
}

export function renderGraphTab(swarmView, graphUi) {
  const scene = buildGraphScene(swarmView, graphUi);
  const { cursor, total, activeEvent, mode, svgHtml } = scene;
  const elapsedMs = swarmView?.summary?.elapsedMs || 0;
  const isLive = graphUi.live || total === 0;
  const hasManualOffsets = Object.keys(graphUi?.nodeOffsets?.[mode] || {}).length > 0;
  const hexSnapOn = graphUi.hexSnap !== false;

  return {
    hoverItems: scene.hoverItems,
    html: `
      <section class="graph-shell">
        <!-- 播放回放控制条 -->
        <div class="graph-playback-bar">
          <div class="graph-transport">
            <button type="button" class="icon-btn" data-action="graph-start" title="回到第 0 条（起点）" ${total === 0 ? 'disabled' : ''}>|&lt;</button>
            <button type="button" class="icon-btn" data-action="graph-prev" title="上一步动态" ${cursor <= 0 ? 'disabled' : ''}>&lt;</button>
            <button type="button" class="icon-btn" data-action="graph-toggle-play" title="${graphUi.playing ? '暂停回放' : '自动回放消息流转过程'}" ${total === 0 ? 'disabled' : ''}>
              ${graphUi.playing ? '⏸' : '▶'}
            </button>
            <button type="button" class="icon-btn" data-action="graph-next" title="下一步动态" ${cursor >= total ? 'disabled' : ''}>&gt;</button>
          </div>

          <input
            id="graph-timeline-slider"
            type="range"
            class="graph-slider"
            min="0"
            max="${total}"
            value="${cursor}"
            data-action="graph-scrub"
            title="拖动滑块回放任意时刻的协作状态"
            ${total === 0 ? 'disabled' : ''}
          />

          <span class="graph-step-counter mono" title="当前回放进度">${cursor}/${total}</span>

          <button
            type="button"
            class="live-pill ${isLive ? 'is-live' : ''}"
            data-action="graph-live"
            title="跳回并保持追踪最新实时状态"
          >
            <span class="live-dot"></span>${isLive ? '实时追踪' : '回到最新'}
          </button>
        </div>

        <!-- 第二行控制栏 -->
        <div class="graph-subbar">
          <div class="graph-subbar-left">
            <span class="graph-stat-text">共 ${total} 条消息动态 · 总耗时 ${escapeHtml(formatDurationShort(elapsedMs))}</span>
            ${activeEvent ? `
              <span class="graph-active-hint" title="${escapeHtml(activeEvent.text || '')}">
                #${escapeHtml(activeEvent.seq)} @${escapeHtml(formatActorDisplayName(activeEvent.from))} → @${escapeHtml(formatActorDisplayName(activeEvent.to))}
              </span>
            ` : ''}
          </div>

          <div class="graph-subbar-right">
            <div class="mini-segmented" role="group" aria-label="视图切换">
              <button type="button" class="mini-seg-btn ${mode === 'hive' ? 'active' : ''}" data-action="graph-mode" data-value="hive" title="以六边形蜂巢结构查看任务分组">蜂巢视图</button>
              <button type="button" class="mini-seg-btn ${mode === 'mention' ? 'active' : ''}" data-action="graph-mode" data-value="mention" title="查看成员之间的消息往来与次数流向">消息流向</button>
            </div>

            ${mode === 'hive' ? `
              <button
                type="button"
                class="mini-toggle ${hexSnapOn ? 'active' : ''}"
                data-action="graph-toggle-hex-snap"
                title="开启后，拖动六边形靠近空位时会自动吸附为均匀密铺蜂巢"
              >磁吸密铺</button>
            ` : ''}

            <button
              type="button"
              class="mini-toggle ${graphUi.uniformPace ? 'active' : ''}"
              data-action="graph-toggle-uniform"
              title="按固定节奏逐条播放协作历史"
            >匀速回放</button>

            <button
              type="button"
              class="mini-toggle mono"
              data-action="graph-toggle-speed"
              title="切换回放倍速（1× / 2×）"
            >${graphUi.speed}× 倍速</button>

            <div class="zoom-group">
              <button type="button" class="icon-btn" data-action="graph-zoom-out" title="缩小画布">−</button>
              <button type="button" class="icon-btn" data-action="graph-zoom-in" title="放大画布">+</button>
              <button type="button" class="icon-btn" data-action="graph-zoom-reset" title="重置画布缩放比例">1:1</button>
            </div>

            ${hasManualOffsets ? `
              <button
                type="button"
                class="mini-toggle active"
                data-action="graph-reset-layout"
                title="将手动拖动过的模块恢复为初始默认排布"
              >复原排布</button>
            ` : ''}
          </div>
        </div>

        <!-- 主画布与悬停旁侧展开简介卡 -->
        <div id="graph-stage" class="graph-stage">
          <div id="graph-canvas" class="graph-canvas">
            ${svgHtml}
          </div>
          <div id="graph-hover-card" class="graph-hover-card" data-expand-dir="right" aria-hidden="true"></div>
        </div>

        <!-- 底部清晰图例与操作 -->
        <div class="graph-footer">
          <div class="graph-legend-stack">
            <div class="graph-legend">
              <span class="legend-title">连线含义：</span>
              <span class="legend-item"><span class="legend-line is-active"></span>当前焦点消息</span>
              <span class="legend-item"><span class="legend-line is-history"></span>历史消息往来（圆圈内为累计次数）</span>
              <span class="legend-item"><span class="legend-line is-wait"></span>正在等待响应</span>
            </div>
            <div class="graph-legend">
              <span class="legend-title">模块边框：</span>
              <span class="legend-item"><span class="legend-box is-done"></span>已完成</span>
              <span class="legend-item"><span class="legend-box is-running"></span>运行中</span>
              <span class="legend-item"><span class="legend-box is-wait"></span>等待中</span>
              <span class="legend-item"><span class="legend-box is-err"></span>执行异常</span>
              <span class="legend-tip">· 提示：拖动模块靠近空位可磁吸密铺，悬停在旁侧展开简介</span>
            </div>
          </div>
          <button type="button" class="btn btn-ghost btn-xs" data-action="reset-topology" title="清空当前蜂群的拓扑视图与动态记录（保留配置和密钥）">
            清空当前拓扑
          </button>
        </div>
      </section>
    `,
  };
}
