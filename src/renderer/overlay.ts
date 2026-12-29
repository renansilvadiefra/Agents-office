import type { OverlayCueDto } from '../shared/types';

declare global {
  interface Window {
    diefraOverlay?: {
      onCue(cb: (cue: OverlayCueDto) => void): void;
      onClear(cb: () => void): void;
    };
  }
}

const marker = document.getElementById('target-marker')!;
const labelEl = document.getElementById('target-label')!;

function renderCue(cue: OverlayCueDto): void {
  const color = cue.mode === 'dry_run' ? '#f59e0b' : '#38bdf8';
  document.documentElement.style.setProperty('--cue-color', color);
  labelEl.textContent = cue.label || cue.mode.toUpperCase();
  marker.classList.remove('hidden');
}

function clearOverlay(): void {
  marker.classList.add('hidden');
}

window.diefraOverlay?.onCue(renderCue);
window.diefraOverlay?.onClear(clearOverlay);
