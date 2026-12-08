// 全站统一中文映射、角色别名解析与常用格式化函数

export const STATUS_LABELS = {
  running: '运行中',
  done: '已完成',
  waiting: '等待中',
  error: '执行失败',
  aborted: '已中止',
  idle: '待命中',
};

export const TIER_META = {
  top: { code: 'L3', short: '顶层总控', full: 'L3 顶层规划与总控' },
  mid: { code: 'L2', short: '中层攻坚', full: 'L2 中层原生蜂群' },
  bottom: { code: 'L1', short: '底层执行', full: 'L1 底层中转站工人' },
};

export const EVENT_KIND_LABELS = {
  dispatch: '派发任务',
  rework: '打回返工',
  report: '完成汇报',
  card: '任务确认卡',
  status: '状态变更',
  message: '协作消息',
};

export const REASONING_LABELS = {
  off: '关闭',
  low: '低',
  high: '高',
  max: '极高',
};

export function reasoningLabel(effort) {
  return REASONING_LABELS[effort] || effort || '高';
}

export function formatActorDisplayName(actorNameOrId) {
  const raw = String(actorNameOrId ?? '').trim();
  if (!raw) return '系统';
  const lower = raw.toLowerCase();
  if (lower === 'coordinator' || raw === '顶层总控' || raw === '总控') {
    return '顶层总控';
  }
  if (lower === 'user' || raw === '用户') {
    return '用户';
  }
  if (lower === 'all' || raw === '全体' || raw === '全体成员') {
    return '全体成员';
  }
  if (lower === 'system' || raw === '系统') {
    return '系统';
  }
  return raw;
}

/**
 * 将动态事件里的 from/to（可能是英文 id、中文名、或 roleLabel）解析为图上的规范节点 ID
 */
export function buildActorResolver(members) {
  const map = new Map();
  const list = Array.isArray(members) ? members : [];

  for (const m of list) {
    if (!m) continue;
    const canonical = m.id || m.name;
    if (!canonical) continue;

    if (m.id) map.set(String(m.id), canonical);
    if (m.name) map.set(String(m.name), canonical);
    if (m.roleLabel) map.set(String(m.roleLabel), canonical);
    if (m.workerId) map.set(String(m.workerId), canonical);

    const displayName = formatActorDisplayName(m.name || m.id);
    if (displayName) map.set(displayName, canonical);

    if (m.tier === 'top' || m.id === 'coordinator') {
      map.set('coordinator', canonical);
      map.set('顶层总控', canonical);
      map.set('总控', canonical);
      map.set('顶层规划总控', canonical);
    }
  }

  return function resolveActorId(rawActor) {
    const key = String(rawActor ?? '').trim();
    if (!key) return null;
    if (map.has(key)) return map.get(key);
    const lower = key.toLowerCase();
    if (map.has(lower)) return map.get(lower);
    const zh = formatActorDisplayName(key);
    if (map.has(zh)) return map.get(zh);
    return null;
  };
}
