// 原创 16×16 像素风小蜜蜂 SVG 精灵（纯手写 SVG，无任何外链资源）
import { formatActorDisplayName } from './labels.js';

function escapeAttr(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

// 根据成员名或序号确定柔彩圆角方形头像底色（与明暗双主题协调，保证多工人视觉区分）
const PASTEL_TONES = [
  'pastel-mint',
  'pastel-sky',
  'pastel-peach',
  'pastel-lavender',
  'pastel-sage',
  'pastel-rose',
];

function hashName(name) {
  const s = String(name || '');
  let h = 0;
  for (let i = 0; i < s.length; i++) {
    h = ((h << 5) - h + s.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}

export function getMemberToneClass(member, indexHint = null) {
  const tier = member?.tier || 'bottom';
  if (tier === 'top') return 'avatar-top-hex';
  if (tier === 'mid') return 'avatar-mid-pastel';
  const idx = typeof indexHint === 'number' && indexHint >= 0
    ? indexHint % PASTEL_TONES.length
    : hashName(member?.name || member?.id || '') % PASTEL_TONES.length;
  return PASTEL_TONES[idx];
}

// 16×16 像素精灵：L3 顶层金色王冠蜂王 / L2 中层蓝紫工蜂 / L1 底层青绿工蜂
export function renderPixelBeeSvg(tier = 'bottom', size = 16) {
  const t = tier === 'top' || tier === 'mid' ? tier : 'bottom';

  if (t === 'top') {
    // L3 顶层：金色王冠蜂王
    return `<svg class="pixel-bee" width="${size}" height="${size}" viewBox="0 0 16 16" shape-rendering="crispEdges" aria-hidden="true">
      <rect x="4" y="1" width="1" height="2" fill="#facc15"/>
      <rect x="7" y="0" width="2" height="3" fill="#fde047"/>
      <rect x="11" y="1" width="1" height="2" fill="#facc15"/>
      <rect x="4" y="3" width="8" height="1" fill="#eab308"/>
      <rect x="3" y="4" width="3" height="2" fill="#e0f2fe" fill-opacity="0.92"/>
      <rect x="10" y="4" width="3" height="2" fill="#e0f2fe" fill-opacity="0.92"/>
      <rect x="2" y="5" width="2" height="2" fill="#ffffff" fill-opacity="0.78"/>
      <rect x="12" y="5" width="2" height="2" fill="#ffffff" fill-opacity="0.78"/>
      <rect x="4" y="6" width="8" height="7" fill="#fbbf24"/>
      <rect x="3" y="7" width="1" height="5" fill="#f59e0b"/>
      <rect x="12" y="7" width="1" height="5" fill="#f59e0b"/>
      <rect x="5" y="13" width="6" height="1" fill="#d97706"/>
      <rect x="7" y="14" width="2" height="1" fill="#292524"/>
      <rect x="4" y="8" width="8" height="1" fill="#292524"/>
      <rect x="4" y="11" width="8" height="1" fill="#292524"/>
    </svg>`;
  }

  if (t === 'mid') {
    // L2 中层：蓝紫工蜂
    return `<svg class="pixel-bee" width="${size}" height="${size}" viewBox="0 0 16 16" shape-rendering="crispEdges" aria-hidden="true">
      <rect x="5" y="2" width="1" height="2" fill="#4338ca"/>
      <rect x="10" y="2" width="1" height="2" fill="#4338ca"/>
      <rect x="4" y="1" width="1" height="1" fill="#818cf8"/>
      <rect x="11" y="1" width="1" height="1" fill="#818cf8"/>
      <rect x="2" y="4" width="4" height="2" fill="#ede9fe" fill-opacity="0.92"/>
      <rect x="10" y="4" width="4" height="2" fill="#ede9fe" fill-opacity="0.92"/>
      <rect x="3" y="3" width="2" height="1" fill="#ffffff" fill-opacity="0.8"/>
      <rect x="11" y="3" width="2" height="1" fill="#ffffff" fill-opacity="0.8"/>
      <rect x="4" y="5" width="8" height="8" fill="#818cf8"/>
      <rect x="3" y="6" width="1" height="6" fill="#6366f1"/>
      <rect x="12" y="6" width="1" height="6" fill="#6366f1"/>
      <rect x="5" y="13" width="6" height="1" fill="#4f46e5"/>
      <rect x="7" y="14" width="2" height="1" fill="#1e1b4b"/>
      <rect x="4" y="8" width="8" height="1" fill="#1e1b4b"/>
      <rect x="4" y="11" width="8" height="1" fill="#1e1b4b"/>
    </svg>`;
  }

  // L1 底层：青绿工蜂
  return `<svg class="pixel-bee" width="${size}" height="${size}" viewBox="0 0 16 16" shape-rendering="crispEdges" aria-hidden="true">
    <rect x="5" y="2" width="1" height="2" fill="#0f766e"/>
    <rect x="10" y="2" width="1" height="2" fill="#0f766e"/>
    <rect x="4" y="1" width="1" height="1" fill="#2dd4bf"/>
    <rect x="11" y="1" width="1" height="1" fill="#2dd4bf"/>
    <rect x="2" y="4" width="4" height="2" fill="#ecfeff" fill-opacity="0.94"/>
    <rect x="10" y="4" width="4" height="2" fill="#ecfeff" fill-opacity="0.94"/>
    <rect x="3" y="3" width="2" height="1" fill="#ffffff" fill-opacity="0.82"/>
    <rect x="11" y="3" width="2" height="1" fill="#ffffff" fill-opacity="0.82"/>
    <rect x="4" y="5" width="8" height="8" fill="#2dd4bf"/>
    <rect x="3" y="6" width="1" height="6" fill="#14b8a6"/>
    <rect x="12" y="6" width="1" height="6" fill="#14b8a6"/>
    <rect x="5" y="13" width="6" height="1" fill="#0d9488"/>
    <rect x="7" y="14" width="2" height="1" fill="#134e4a"/>
    <rect x="4" y="8" width="8" height="1" fill="#134e4a"/>
    <rect x="4" y="11" width="8" height="1" fill="#134e4a"/>
  </svg>`;
}

// 深色六边形暗纹 SVG（用于顶层协调者头像底纹）
function renderHexPatternBg() {
  return `<svg class="hex-bg-svg" viewBox="0 0 36 36" fill="none" aria-hidden="true">
    <path d="M9 3l6 3.5v7L9 17l-6-3.5v-7L9 3zm18 0l6 3.5v7L27 17l-6-3.5v-7L27 3zM18 15l6 3.5v7L18 29l-6-3.5v-7L18 15z" stroke="rgba(255,255,255,0.11)" stroke-width="0.9"/>
  </svg>`;
}

export function renderBeeAvatar(member, { size = 30, showStatusDot = false, toneIndex = null } = {}) {
  const tier = member?.tier || 'bottom';
  const tone = getMemberToneClass(member, toneIndex);
  const beeSize = Math.max(14, Math.round(size * 0.62));
  const status = member?.status || 'idle';
  const statusCls = status === 'running'
    ? 'is-running'
    : status === 'done'
      ? 'is-done'
      : (status === 'error' || status === 'aborted')
        ? 'is-error'
        : status === 'waiting'
          ? 'is-waiting'
          : 'is-idle';

  return `
    <span class="bee-avatar ${tone}" style="width:${size}px;height:${size}px;">
      ${tier === 'top' ? renderHexPatternBg() : ''}
      ${renderPixelBeeSvg(tier, beeSize)}
      ${showStatusDot ? `<span class="avatar-status-dot ${statusCls}"></span>` : ''}
    </span>
  `;
}

export function renderBeeCapsule(member, { clickable = true } = {}) {
  if (!member) return '';
  const rawName = member.name || member.id || 'worker';
  const displayName = formatActorDisplayName(rawName);
  const tier = member.tier || 'bottom';
  const tone = getMemberToneClass(member);
  const tag = clickable ? 'button' : 'span';
  const attrs = clickable
    ? `type="button" data-action="open-member-detail" data-member-id="${escapeAttr(member.id || rawName)}"`
    : '';

  return `<${tag} class="bee-capsule ${tone} ${clickable ? 'is-clickable' : ''}" ${attrs} title="查看 @${escapeAttr(displayName)} 详情">
    ${renderPixelBeeSvg(tier, 13)}
    <span class="bee-capsule-name">@${escapeAttr(displayName)}</span>
  </${tag}>`;
}
