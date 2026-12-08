// 纯原创 SVG 蜂巢图与提及图渲染（支持时间轴回放、缩放复位与节点钻取）
import { renderPixelBeeSvg } from './bees.js';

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
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return '0s';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const sec = Math.floor(ms / 1000);
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return s > 0 ? `${m}分${s}秒` : `${m}分`;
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

function buildCurvedPath(x1, y1, x2, y2, bend = 26) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const dist = Math.hypot(dx, dy) || 1;
  // 留出节点边缘空隙
  const padStart = Math.min(34, dist * 0.25);
  const padEnd = Math.min(38, dist * 0.28);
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
  };
}

function renderHiveSvg(swarmView, graphUi, visibleEvents, activeEvent) {
  const members = Array.isArray(swarmView?.members) ? swarmView.members : [];
  const threads = Array.isArray(swarmView?.threads) ? swarmView.threads : [];
  const summary = swarmView?.summary || {};
  const coordinator = members.find((m) => m.id === 'coordinator' || m.tier === 'top') || {
    id: 'coordinator',
    name: 'coordinator',
    tier: 'top',
    status: 'idle',
  };

  // 若无线程但有非协调者成员，兜底为每成员一格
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
        status: th.status || 'idle',
        members: mList,
        doneTasks: th.doneTasks ?? 0,
        totalTasks: th.totalTasks ?? mList.length,
        isThread: true,
      });
    }
  } else if (nonTopMembers.length > 0) {
    for (const m of nonTopMembers.slice(0, 6)) {
      cells.push({
        id: m.id,
        title: m.name || m.id,
        status: m.status || 'idle',
        members: [m],
        doneTasks: m.status === 'done' ? 1 : 0,
        totalTasks: 1,
        isThread: false,
      });
    }
  }

  const hasSecondRing = cells.length > 6;
  const W = 640;
  const H = hasSecondRing ? 430 : 350;
  const cx = W / 2;
  const cy = H / 2;
  const centerR = 56;
  const outerR = 54;
  // 尖顶六边形内切圆半径 a = R * sqrt(3)/2，两格贴合留 ~7px 细缝
  const ring1Dist = Math.round((centerR + outerR) * 0.866 + 7); // ~102px
  const ring2Dist = Math.round(ring1Dist * 1.732); // ~177px 嵌在外圈两格凹槽处
  // 沿六边形 6 条平边法向（-60°, 0°, 60°, 120°, 180°, 240°）紧密咬合
  const ring1AnglesDeg = [-60, 0, 60, 120, 180, -120];

  const nodeCoords = new Map();
  nodeCoords.set(coordinator.id, { x: cx, y: cy });
  nodeCoords.set(coordinator.name, { x: cx, y: cy });

  const cellNodes = cells.map((cell, idx) => {
    let x;
    let y;
    if (idx < 6) {
      const deg = ring1AnglesDeg[idx];
      const rad = (deg * Math.PI) / 180;
      x = cx + ring1Dist * Math.cos(rad);
      y = cy + ring1Dist * Math.sin(rad);
    } else {
      const deg = ((idx - 6) * 60 - 30);
      const rad = (deg * Math.PI) / 180;
      x = cx + ring2Dist * Math.cos(rad);
      y = cy + ring2Dist * Math.sin(rad);
    }
    for (const m of cell.members) {
      nodeCoords.set(m.id, { x, y });
      nodeCoords.set(m.name, { x, y });
    }
    return { ...cell, x, y };
  });

  // 正在等待的虚线连接（中心指向 waiting 节点）
  const waitingLines = cellNodes
    .filter((c) => c.status === 'waiting')
    .map((c) => {
      const p = buildCurvedPath(cx, cy, c.x, c.y, 14);
      return `<path d="${p.d}" fill="none" stroke="var(--sw-amber)" stroke-width="1.6" stroke-dasharray="5 4" marker-end="url(#arrow-amber)" opacity="0.85"/>`;
    })
    .join('');

  // 活跃最新消息蓝色弧线
  let activeArcSvg = '';
  if (activeEvent) {
    const fromPt = nodeCoords.get(activeEvent.from);
    const toPt = nodeCoords.get(activeEvent.to);
    if (fromPt && toPt && (fromPt.x !== toPt.x || fromPt.y !== toPt.y)) {
      const p = buildCurvedPath(fromPt.x, fromPt.y, toPt.x, toPt.y, 28);
      activeArcSvg = `
        <path d="${p.d}" fill="none" stroke="var(--sw-blue)" stroke-width="2.2" marker-end="url(#arrow-blue)" class="graph-active-arc"/>
        <g transform="translate(${p.lx}, ${p.ly})">
          <rect x="-15" y="-9" width="30" height="18" rx="9" fill="var(--hs-bg-primary)" stroke="var(--sw-blue)" stroke-width="1.2"/>
          <text x="0" y="3.5" text-anchor="middle" class="graph-edge-label" fill="var(--sw-blue)">#${escapeHtml(activeEvent.seq)}</text>
        </g>
      `;
    }
  }

  // 外圈线程六边形
  const outerHexSvg = cellNodes.map((cell) => {
    const st = getStatusStroke(cell.status);
    const singleMember = cell.members.length === 1 ? cell.members[0] : null;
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

    const subLabel = cell.members.length > 1
      ? `${cell.doneTasks}/${cell.totalTasks} · ${cell.members.length}人`
      : cell.status === 'done'
        ? '已完成'
        : cell.status === 'running'
          ? '进行中'
          : cell.status === 'waiting'
            ? '等待中'
            : (cell.status === 'error' || cell.status === 'aborted')
              ? '异常'
              : '待命';

    return `
      <g class="graph-node" ${clickAction} role="button" tabindex="0">
        <polygon
          points="${hexPoints(cell.x, cell.y, outerR)}"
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
  }).join('');

  const doneCount = summary.doneTasks ?? nonTopMembers.filter((m) => m.status === 'done').length;
  const totalCount = summary.totalTasks ?? nonTopMembers.length;

  // 中心六边形（顶层总控）
  const centerHexSvg = `
    <g class="graph-node" data-action="open-member-detail" data-member-id="${escapeHtml(coordinator.id)}" role="button" tabindex="0">
      <polygon
        points="${hexPoints(cx, cy, centerR)}"
        fill="var(--sw-top-hex-fill)"
        stroke="var(--sw-top-hex-stroke)"
        stroke-width="2"
      />
      ${renderEmbeddedBee('top', cx, cy - 13, 24)}
      <text x="${cx}" y="${cy + 14}" text-anchor="middle" class="graph-center-title">顶层总控</text>
      <text x="${cx}" y="${cy + 29}" text-anchor="middle" class="graph-center-sub">${doneCount}/${totalCount} 已完成</text>
    </g>
  `;

  const scale = graphUi.zoom || 1;
  const tx = (W / 2) * (1 - scale);
  const ty = (H / 2) * (1 - scale);

  return `
    <svg class="graph-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">
      <defs>
        <marker id="arrow-blue" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="var(--sw-blue)"/>
        </marker>
        <marker id="arrow-amber" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="var(--sw-amber)"/>
        </marker>
      </defs>
      <g transform="translate(${tx.toFixed(1)}, ${ty.toFixed(1)}) scale(${scale.toFixed(2)})">
        ${waitingLines}
        ${outerHexSvg}
        ${centerHexSvg}
        ${activeArcSvg}
      </g>
    </svg>
  `;
}

function renderMentionSvg(swarmView, graphUi, visibleEvents, activeEvent) {
  const members = Array.isArray(swarmView?.members) ? swarmView.members : [];
  const coordinator = members.find((m) => m.id === 'coordinator' || m.tier === 'top') || {
    id: 'coordinator',
    name: 'coordinator',
    tier: 'top',
    status: 'idle',
  };
  const others = members.filter((m) => m.id !== coordinator.id);

  const W = 680;
  const H = 400;
  const cx = W / 2;
  const cy = H / 2;
  const rx = others.length > 5 ? 235 : 210;
  const ry = others.length > 5 ? 142 : 126;

  const nodes = [
    { ...coordinator, x: cx, y: cy, isTop: true },
    ...others.map((m, i) => {
      const count = others.length;
      const angle = count === 1
        ? 0
        : ((2 * Math.PI * i) / count) - Math.PI / 2;
      return {
        ...m,
        x: cx + rx * Math.cos(angle),
        y: cy + ry * Math.sin(angle),
        isTop: false,
      };
    }),
  ];

  const byKey = new Map();
  for (const n of nodes) {
    byKey.set(n.id, n);
    byKey.set(n.name, n);
  }

  // 统计有向边频次
  const edgeMap = new Map();
  for (const ev of visibleEvents) {
    const src = byKey.get(ev.from);
    const dst = byKey.get(ev.to);
    if (!src || !dst || src.id === dst.id) continue;
    const key = `${src.id}-->${dst.id}`;
    const existing = edgeMap.get(key) || { src, dst, count: 0, latestSeq: 0 };
    existing.count += 1;
    existing.latestSeq = ev.seq || existing.latestSeq;
    edgeMap.set(key, existing);
  }

  const edgesSvg = Array.from(edgeMap.values()).map((edge) => {
    const isActive = activeEvent
      && byKey.get(activeEvent.from)?.id === edge.src.id
      && byKey.get(activeEvent.to)?.id === edge.dst.id;
    const hasReverse = edgeMap.has(`${edge.dst.id}-->${edge.src.id}`);
    const bend = hasReverse ? 28 : 16;
    const p = buildCurvedPath(edge.src.x, edge.src.y, edge.dst.x, edge.dst.y, bend);
    const strokeW = Math.min(3.4, 1.3 + Math.log2(edge.count + 1) * 0.85);
    const color = isActive ? 'var(--sw-blue)' : 'var(--hs-text-tertiary)';
    const marker = isActive ? 'url(#m-arrow-blue)' : 'url(#m-arrow-muted)';

    return `
      <g>
        <path d="${p.d}" fill="none" stroke="${color}" stroke-width="${strokeW.toFixed(2)}" marker-end="${marker}" opacity="${isActive ? '1' : '0.68'}"/>
        <circle cx="${p.lx}" cy="${p.ly}" r="9.5" fill="var(--hs-bg-primary)" stroke="${color}" stroke-width="1.1"/>
        <text x="${p.lx}" y="${(Number(p.ly) + 3.5).toFixed(1)}" text-anchor="middle" class="graph-edge-label" fill="${isActive ? 'var(--sw-blue)' : 'var(--hs-text-secondary)'}">${edge.count}</text>
      </g>
    `;
  }).join('');

  const capsulesSvg = nodes.map((n) => {
    const st = getStatusStroke(n.status);
    const label = `@${truncateText(n.name || n.id, 16)}`;
    const textW = estimateVisualTextWidth(label);
    const capW = Math.max(106, Math.min(184, Math.ceil(textW + 46)));
    const capH = 34;
    const x0 = n.x - capW / 2;
    const y0 = n.y - capH / 2;

    if (n.isTop) {
      return `
        <g class="graph-node" data-action="open-member-detail" data-member-id="${escapeHtml(n.id)}" role="button" tabindex="0">
          <rect x="${(x0 - 4).toFixed(1)}" y="${(y0 - 4).toFixed(1)}" width="${(capW + 8).toFixed(1)}" height="${(capH + 8).toFixed(1)}" rx="21" fill="none" stroke="var(--hs-border-strong)" stroke-width="1.2" stroke-dasharray="4 3"/>
          <rect x="${x0.toFixed(1)}" y="${y0.toFixed(1)}" width="${capW.toFixed(1)}" height="${capH}" rx="17" fill="var(--sw-top-hex-fill)" stroke="var(--sw-top-hex-stroke)" stroke-width="1.5"/>
          ${renderEmbeddedBee('top', x0 + 19, n.y, 17)}
          <text x="${(x0 + 34).toFixed(1)}" y="${(n.y + 4).toFixed(1)}" class="graph-center-title" style="font-size:11.5px;">${escapeHtml(label)}</text>
        </g>
      `;
    }

    return `
      <g class="graph-node" data-action="open-member-detail" data-member-id="${escapeHtml(n.id)}" role="button" tabindex="0">
        <rect x="${x0.toFixed(1)}" y="${y0.toFixed(1)}" width="${capW.toFixed(1)}" height="${capH}" rx="17" fill="${st.fill}" stroke="${st.stroke}" stroke-width="1.5" ${st.dash ? `stroke-dasharray="${st.dash}"` : ''}/>
        ${renderEmbeddedBee(n.tier || 'bottom', x0 + 19, n.y, 16)}
        <text x="${(x0 + 34).toFixed(1)}" y="${(n.y + 4).toFixed(1)}" class="graph-node-title">${escapeHtml(label)}</text>
      </g>
    `;
  }).join('');

  const scale = graphUi.zoom || 1;
  const tx = (W / 2) * (1 - scale);
  const ty = (H / 2) * (1 - scale);

  return `
    <svg class="graph-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">
      <defs>
        <marker id="m-arrow-blue" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="var(--sw-blue)"/>
        </marker>
        <marker id="m-arrow-muted" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="var(--hs-text-tertiary)"/>
        </marker>
      </defs>
      <g transform="translate(${tx.toFixed(1)}, ${ty.toFixed(1)}) scale(${scale.toFixed(2)})">
        ${edgesSvg}
        ${capsulesSvg}
      </g>
    </svg>
  `;
}

export function renderGraphTab(swarmView, graphUi) {
  const { visible, cursor, total, activeEvent } = computeVisibleEvents(swarmView, graphUi);
  const elapsedMs = swarmView?.summary?.elapsedMs || 0;
  const isLive = graphUi.live || total === 0;
  const mode = graphUi.mode === 'mention' ? 'mention' : 'hive';

  return `
    <section class="graph-shell">
      <!-- 播放回放控制条 -->
      <div class="graph-playback-bar">
        <div class="graph-transport">
          <button type="button" class="icon-btn" data-action="graph-start" title="回到起点" ${total === 0 ? 'disabled' : ''}>|&lt;</button>
          <button type="button" class="icon-btn" data-action="graph-prev" title="上一条动态" ${cursor <= 0 ? 'disabled' : ''}>&lt;</button>
          <button type="button" class="icon-btn" data-action="graph-toggle-play" title="${graphUi.playing ? '暂停回放' : '播放回放'}" ${total === 0 ? 'disabled' : ''}>
            ${graphUi.playing ? '⏸' : '▶'}
          </button>
          <button type="button" class="icon-btn" data-action="graph-next" title="下一条动态" ${cursor >= total ? 'disabled' : ''}>&gt;</button>
        </div>

        <input
          id="graph-timeline-slider"
          type="range"
          class="graph-slider"
          min="0"
          max="${total}"
          value="${cursor}"
          data-action="graph-scrub"
          ${total === 0 ? 'disabled' : ''}
        />

        <button
          type="button"
          class="live-pill ${isLive ? 'is-live' : ''}"
          data-action="graph-live"
          title="切回实时最新状态"
        >
          <span class="live-dot"></span>实时
        </button>
      </div>

      <!-- 第二行控制栏 -->
      <div class="graph-subbar">
        <div class="graph-subbar-left">
          <span class="graph-stat-text">${total} 条动态 · 历时 ${escapeHtml(formatDurationShort(elapsedMs))}</span>
          ${activeEvent ? `
            <span class="graph-active-hint" title="${escapeHtml(activeEvent.text || '')}">
              #${escapeHtml(activeEvent.seq)} @${escapeHtml(activeEvent.from)} → @${escapeHtml(activeEvent.to)}
            </span>
          ` : ''}
        </div>

        <div class="graph-subbar-right">
          <div class="mini-segmented" role="group" aria-label="视图切换">
            <button type="button" class="mini-seg-btn ${mode === 'hive' ? 'active' : ''}" data-action="graph-mode" data-value="hive">蜂巢</button>
            <button type="button" class="mini-seg-btn ${mode === 'mention' ? 'active' : ''}" data-action="graph-mode" data-value="mention">提及图</button>
          </div>

          <button
            type="button"
            class="mini-toggle ${graphUi.uniformPace ? 'active' : ''}"
            data-action="graph-toggle-uniform"
            title="按固定节奏逐条播放"
          >匀速回放</button>

          <button
            type="button"
            class="mini-toggle mono"
            data-action="graph-toggle-speed"
            title="切换回放倍速"
          >${graphUi.speed}×</button>

          <div class="zoom-group">
            <button type="button" class="icon-btn" data-action="graph-zoom-out" title="缩小">−</button>
            <button type="button" class="icon-btn" data-action="graph-zoom-in" title="放大">+</button>
            <button type="button" class="icon-btn" data-action="graph-zoom-reset" title="重置缩放">[ ]</button>
          </div>
        </div>
      </div>

      <!-- 主画布 -->
      <div class="graph-canvas">
        ${mode === 'hive'
          ? renderHiveSvg(swarmView, graphUi, visible, activeEvent)
          : renderMentionSvg(swarmView, graphUi, visible, activeEvent)}
      </div>

      <!-- 底部极简图例与重置拓扑 -->
      <div class="graph-footer">
        <div class="graph-legend">
          <span class="legend-item"><span class="legend-line is-done"></span>已完成任务</span>
          <span class="legend-item"><span class="legend-line is-active"></span>刚发出的消息</span>
          <span class="legend-item"><span class="legend-line is-wait"></span>正在等待</span>
        </div>
        <button type="button" class="btn btn-ghost btn-xs" data-action="reset-topology" title="仅清空当前拓扑视图与动态，保留配置和密钥">
          重置拓扑
        </button>
      </div>
    </section>
  `;
}
