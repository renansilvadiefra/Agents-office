import type { AvatarPreset } from '../shared/types';

export type MascotReactionState = 'idle' | 'listening' | 'thinking' | 'working' | 'alert';

/**
 * Diefra Tech 2D Reactive Mascot SVG Engine.
 * Renders crisp vector mascots with 5 animated emotional/operational expressions:
 * - idle: calm breathing, periodic eye blink, soft lime/accent visor glow
 * - listening: expanding voice sonar rings + animated audio equalizer mouth
 * - thinking: horizontal laser scan visor + upward gaze + orbiting thought nodes
 * - working: focused chevron eyes + spinning hex tech ring
 * - alert: amber/coral shield halo + raised alert expression (Safety Gate / Approval)
 */
export function getReactiveMascotSvg(
  preset: AvatarPreset,
  accent: string,
  state: MascotReactionState = 'idle',
  size = 38
): string {
  const stateColor =
    state === 'alert'
      ? '#F59E0B'
      : state === 'listening'
        ? '#38BDF8'
        : state === 'thinking'
          ? '#A78BFA'
          : accent;

  const auraLayer =
    state === 'listening'
      ? `<circle cx="24" cy="24" r="20" stroke="${stateColor}" stroke-width="1.4" stroke-opacity="0.55" class="mascot-sonar" />
         <circle cx="24" cy="24" r="22.5" stroke="${stateColor}" stroke-width="1" stroke-opacity="0.3" class="mascot-sonar mascot-sonar-delay" />`
      : state === 'working'
        ? `<circle cx="24" cy="24" r="21.5" stroke="${stateColor}" stroke-width="1.5" stroke-dasharray="5 4" class="mascot-spin-ring" />`
        : state === 'thinking'
          ? `<g class="mascot-orbit">
               <circle cx="38" cy="10" r="2.1" fill="${stateColor}" />
               <circle cx="42" cy="16" r="1.4" fill="${accent}" fill-opacity="0.8" />
             </g>`
          : state === 'alert'
            ? `<circle cx="24" cy="24" r="21.5" stroke="#F59E0B" stroke-width="1.8" stroke-opacity="0.75" class="mascot-alert-pulse" />`
            : `<circle cx="24" cy="24" r="20.5" stroke="${accent}" stroke-width="1" stroke-opacity="0.18" />`;

  const renderEyes = (leftX: number, rightX: number, y: number): string => {
    if (state === 'working') {
      return `
        <path d="M${leftX - 2.6} ${y - 1.8} L${leftX + 1.8} ${y} L${leftX - 2.6} ${y + 1.8}" stroke="${stateColor}" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/>
        <path d="M${rightX + 2.6} ${y - 1.8} L${rightX - 1.8} ${y} L${rightX + 2.6} ${y + 1.8}" stroke="${stateColor}" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/>
      `;
    }
    if (state === 'thinking') {
      return `
        <circle cx="${leftX + 1.2}" cy="${y - 1.3}" r="2.5" fill="${stateColor}"/>
        <circle cx="${rightX + 1.2}" cy="${y - 1.3}" r="2.5" fill="${stateColor}"/>
        <circle cx="${leftX + 1.9}" cy="${y - 2}" r="0.9" fill="#ffffff"/>
        <circle cx="${rightX + 1.9}" cy="${y - 2}" r="0.9" fill="#ffffff"/>
      `;
    }
    if (state === 'alert') {
      return `
        <line x1="${leftX - 3}" y1="${y - 4.2}" x2="${leftX + 2.5}" y2="${y - 2.8}" stroke="#FBBF24" stroke-width="1.6" stroke-linecap="round"/>
        <line x1="${rightX + 3}" y1="${y - 4.2}" x2="${rightX - 2.5}" y2="${y - 2.8}" stroke="#FBBF24" stroke-width="1.6" stroke-linecap="round"/>
        <circle cx="${leftX}" cy="${y + 0.4}" r="2.6" fill="#FBBF24"/>
        <circle cx="${rightX}" cy="${y + 0.4}" r="2.6" fill="#FBBF24"/>
      `;
    }
    if (state === 'listening') {
      return `
        <circle cx="${leftX}" cy="${y}" r="3.1" fill="${stateColor}"/>
        <circle cx="${rightX}" cy="${y}" r="3.1" fill="${stateColor}"/>
        <circle cx="${leftX - 0.8}" cy="${y - 0.9}" r="1.1" fill="#ffffff"/>
        <circle cx="${rightX - 0.8}" cy="${y - 0.9}" r="1.1" fill="#ffffff"/>
      `;
    }
    return `
      <g class="mascot-blink">
        <rect x="${leftX - 2.6}" y="${y - 2.8}" width="5.2" height="5.6" rx="2.6" fill="${stateColor}"/>
        <rect x="${rightX - 2.6}" y="${y - 2.8}" width="5.2" height="5.6" rx="2.6" fill="${stateColor}"/>
        <circle cx="${leftX - 0.7}" cy="${y - 1}" r="1" fill="#ffffff" fill-opacity="0.9"/>
        <circle cx="${rightX - 0.7}" cy="${y - 1}" r="1" fill="#ffffff" fill-opacity="0.9"/>
      </g>
    `;
  };

  const renderMouth = (cx: number, y: number): string => {
    if (state === 'listening') {
      return `
        <g class="mascot-eq">
          <rect x="${cx - 6}" y="${y - 2}" width="2.2" height="4.5" rx="1" fill="${stateColor}"/>
          <rect x="${cx - 1.1}" y="${y - 3.5}" width="2.2" height="7" rx="1" fill="#ffffff"/>
          <rect x="${cx + 3.8}" y="${y - 2}" width="2.2" height="4.5" rx="1" fill="${stateColor}"/>
        </g>
      `;
    }
    if (state === 'thinking') {
      return `<rect x="${cx - 6}" y="${y - 1}" width="12" height="2.2" rx="1.1" fill="${stateColor}" class="mascot-scan-bar"/>`;
    }
    if (state === 'alert') {
      return `<rect x="${cx - 4.5}" y="${y - 0.5}" width="9" height="2.2" rx="1.1" fill="#FBBF24"/>`;
    }
    if (state === 'working') {
      return `<path d="M${cx - 5} ${y} Q${cx} ${y + 3.6} ${cx + 5} ${y}" stroke="#ffffff" stroke-width="1.9" stroke-linecap="round" fill="none"/>`;
    }
    return `<path d="M${cx - 4.5} ${y - 0.5} Q${cx} ${y + 2.8} ${cx + 4.5} ${y - 0.5}" stroke="#e2edf5" stroke-width="1.7" stroke-linecap="round" fill="none"/>`;
  };

  if (preset === 'cat') {
    return `<svg width="${size}" height="${size}" viewBox="0 0 48 48" fill="none" class="mascot-svg state-${state}">
      ${auraLayer}
      <path d="M11 21 L13 9 L20.5 15.5 L27.5 15.5 L35 9 L37 21 Z" fill="#0D2231" stroke="${stateColor}" stroke-width="1.8" stroke-linejoin="round"/>
      <path d="M14 17 L15 12 L19 15.5 Z" fill="${stateColor}" fill-opacity="0.45"/>
      <path d="M34 17 L33 12 L29 15.5 Z" fill="${stateColor}" fill-opacity="0.45"/>
      <rect x="9" y="15.5" width="30" height="22" rx="11" fill="#071520" stroke="${stateColor}" stroke-width="2"/>
      <rect x="12.5" y="19" width="23" height="12.5" rx="6" fill="#0E2536"/>
      ${renderEyes(18.5, 29.5, 24.5)}
      ${renderMouth(24, 32.5)}
    </svg>`;
  }

  if (preset === 'owl') {
    return `<svg width="${size}" height="${size}" viewBox="0 0 48 48" fill="none" class="mascot-svg state-${state}">
      ${auraLayer}
      <path d="M13 15 L9 10 L18 13 Z" fill="${stateColor}"/>
      <path d="M35 15 L39 10 L30 13 Z" fill="${stateColor}"/>
      <circle cx="24" cy="25" r="14.5" fill="#071520" stroke="${stateColor}" stroke-width="2"/>
      <circle cx="18.5" cy="23.5" r="5.2" fill="#0F293C" stroke="${stateColor}" stroke-width="1.4"/>
      <circle cx="29.5" cy="23.5" r="5.2" fill="#0F293C" stroke="${stateColor}" stroke-width="1.4"/>
      ${renderEyes(18.5, 29.5, 23.5)}
      <polygon points="24,26.5 21.5,31.2 26.5,31.2" fill="${stateColor}"/>
    </svg>`;
  }

  if (preset === 'orb') {
    return `<svg width="${size}" height="${size}" viewBox="0 0 48 48" fill="none" class="mascot-svg state-${state}">
      ${auraLayer}
      <defs>
        <radialGradient id="diefraOrbGrad" cx="35%" cy="30%" r="70%">
          <stop offset="0%" stop-color="#ffffff" stop-opacity="0.9"/>
          <stop offset="35%" stop-color="${stateColor}" stop-opacity="0.95"/>
          <stop offset="100%" stop-color="#071520" stop-opacity="0.98"/>
        </radialGradient>
      </defs>
      <circle cx="24" cy="24" r="14.5" fill="url(#diefraOrbGrad)" stroke="${stateColor}" stroke-width="1.8"/>
      <ellipse cx="24" cy="24" rx="17.5" ry="6.5" transform="rotate(-24 24 24)" stroke="${stateColor}" stroke-width="1.2" stroke-opacity="0.65"/>
      ${renderEyes(19.5, 28.5, 23.5)}
    </svg>`;
  }

  // Default: DiefraBot Modern Tech Mascot
  return `<svg width="${size}" height="${size}" viewBox="0 0 48 48" fill="none" class="mascot-svg state-${state}">
    ${auraLayer}
    <line x1="24" y1="6.5" x2="24" y2="12.5" stroke="${stateColor}" stroke-width="2" stroke-linecap="round"/>
    <circle cx="24" cy="6" r="2.6" fill="${stateColor}"/>
    <rect x="6.5" y="21" width="3" height="8" rx="1.5" fill="${stateColor}" fill-opacity="0.8"/>
    <rect x="38.5" y="21" width="3" height="8" rx="1.5" fill="${stateColor}" fill-opacity="0.8"/>
    <rect x="9.5" y="12.5" width="29" height="24" rx="9.5" fill="#071520" stroke="${stateColor}" stroke-width="2"/>
    <rect x="13" y="16.5" width="22" height="12.5" rx="5.5" fill="#0E2738" stroke="${stateColor}" stroke-opacity="0.32" stroke-width="1"/>
    ${renderEyes(18.8, 29.2, 22.8)}
    ${renderMouth(24, 32)}
  </svg>`;
}

export type UiIconName =
  | 'crm'
  | 'chat'
  | 'server'
  | 'history'
  | 'customize'
  | 'collapse'
  | 'mic'
  | 'speakerOn'
  | 'speakerOff'
  | 'camera'
  | 'scissors'
  | 'stop'
  | 'send';

export function getUiIconSvg(name: UiIconName, size = 15): string {
  switch (name) {
    case 'crm':
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18"/><path d="M9 4v6"/></svg>`;
    case 'chat':
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>`;
    case 'server':
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="7" rx="2"/><rect x="2" y="14" width="20" height="7" rx="2"/><circle cx="6" cy="6.5" r="1"/><circle cx="6" cy="17.5" r="1"/></svg>`;
    case 'history':
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 8v4l3 3"/><circle cx="12" cy="12" r="9"/></svg>`;
    case 'customize':
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.08a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`;
    case 'collapse':
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>`;
    case 'mic':
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="2" width="6" height="11" rx="3"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="22"/></svg>`;
    case 'speakerOn':
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/></svg>`;
    case 'speakerOff':
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>`;
    case 'camera':
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>`;
    case 'scissors':
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><line x1="20" y1="4" x2="8.12" y2="15.88"/><line x1="14.47" y1="14.48" x2="20" y2="20"/></svg>`;
    case 'stop':
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>`;
    case 'send':
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>`;
  }
}
