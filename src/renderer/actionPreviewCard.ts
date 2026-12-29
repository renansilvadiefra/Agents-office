import type { ActionPreviewDto } from '../shared/types';

export interface ActionPreviewCallbacks {
  onApprove: (traceId: string, payloadHash: string) => Promise<void>;
  onReject: (traceId: string) => Promise<void>;
}

/**
 * Renders the structured Plan / Commit confirmation card.
 * Enforces anti-accidental keyboard capture:
 * - Blocks Enter / Space keydown & keyup on the card and buttons.
 * - Requires genuine pointer click (MouseEvent.detail > 0 && event.isTrusted) to fire onApprove.
 */
export function createActionPreviewCardElement(
  doc: Document,
  preview: ActionPreviewDto,
  callbacks: ActionPreviewCallbacks
): HTMLElement {
  const card = doc.createElement('div');
  card.className = 'preview-card';
  card.setAttribute('data-trace-id', preview.traceId);

  const blockKeyboardActivation = (ev: KeyboardEvent) => {
    if (ev.key === 'Enter' || ev.key === ' ' || ev.code === 'Space') {
      ev.preventDefault();
      ev.stopPropagation();
    }
  };
  card.addEventListener('keydown', blockKeyboardActivation);
  card.addEventListener('keyup', blockKeyboardActivation);

  const header = doc.createElement('div');
  header.className = 'preview-card-header';
  const badge = doc.createElement('span');
  badge.className = 'preview-badge';
  badge.textContent = 'CONFIRMAÇÃO OBRIGATÓRIA';
  const hashSpan = doc.createElement('span');
  hashSpan.className = 'preview-hash';
  hashSpan.textContent = `${preview.traceId} · #${preview.payloadHash.slice(0, 8)}`;
  header.append(badge, hashSpan);

  const title = doc.createElement('div');
  title.className = 'preview-title';
  title.textContent = preview.title;

  const summary = doc.createElement('div');
  summary.className = 'preview-summary';
  summary.textContent = preview.summary;

  const diffList = doc.createElement('div');
  diffList.className = 'preview-diffs';
  for (const d of preview.diffs) {
    const row = doc.createElement('div');
    row.className = 'preview-diff-row';
    const lbl = doc.createElement('span');
    lbl.className = 'preview-diff-label';
    lbl.textContent = d.label;

    const val = doc.createElement('span');
    val.className = 'preview-diff-val';
    val.textContent = d.before ? `${d.before} → ${d.after}` : d.after;
    row.append(lbl, val);
    diffList.appendChild(row);
  }

  card.append(header, title, summary, diffList);

  if (preview.warnings.length > 0) {
    const warnBox = doc.createElement('div');
    warnBox.className = 'preview-warnings';
    warnBox.textContent = preview.warnings.join(' ');
    card.appendChild(warnBox);
  }

  const actions = doc.createElement('div');
  actions.className = 'preview-actions';

  const approveBtn = doc.createElement('button');
  approveBtn.type = 'button';
  approveBtn.className = 'btn-approve';
  approveBtn.tabIndex = -1; // Prevent accidental Tab/Enter focus capture
  approveBtn.textContent = 'Aprovar com Clique';

  const rejectBtn = doc.createElement('button');
  rejectBtn.type = 'button';
  rejectBtn.className = 'btn-reject';
  rejectBtn.tabIndex = -1;
  rejectBtn.textContent = 'Cancelar';

  approveBtn.addEventListener('keydown', blockKeyboardActivation);
  approveBtn.addEventListener('keyup', blockKeyboardActivation);

  let settled = false;

  approveBtn.addEventListener('click', async (ev: MouseEvent) => {
    // Keyboard-synthesized clicks on buttons have detail === 0. Require physical pointer click (detail > 0).
    if (!ev.isTrusted || ev.detail <= 0 || settled) {
      ev.preventDefault();
      return;
    }
    settled = true;
    approveBtn.disabled = true;
    rejectBtn.disabled = true;
    approveBtn.textContent = 'Executando...';
    try {
      await callbacks.onApprove(preview.traceId, preview.payloadHash);
      approveBtn.textContent = 'Aprovado ✓';
      card.classList.add('preview-card-done');
    } catch (err) {
      settled = false;
      approveBtn.disabled = false;
      rejectBtn.disabled = false;
      approveBtn.textContent = 'Tentar Aprovar Novamente';
    }
  });

  rejectBtn.addEventListener('click', async (ev: MouseEvent) => {
    if (!ev.isTrusted || ev.detail <= 0 || settled) {
      ev.preventDefault();
      return;
    }
    settled = true;
    approveBtn.disabled = true;
    rejectBtn.disabled = true;
    await callbacks.onReject(preview.traceId);
    rejectBtn.textContent = 'Cancelado';
    card.classList.add('preview-card-rejected');
  });

  actions.append(rejectBtn, approveBtn);
  card.appendChild(actions);

  return card;
}
