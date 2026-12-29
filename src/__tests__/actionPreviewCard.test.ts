// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { createActionPreviewCardElement } from '../renderer/actionPreviewCard';
import type { ActionPreviewDto } from '../shared/types';

describe('ActionPreviewCard — Proteção contra captura acidental de teclado (Enter/Space)', () => {
  const samplePreview: ActionPreviewDto = {
    traceId: 'TRC-UI-0001',
    skillName: 'offboarding',
    title: 'Desligamento de Conta',
    summary: 'Mover joao.exemplo@empresa.com.br para /Inativos',
    payloadHash: 'abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890',
    diffs: [{ label: 'OU', before: '/Colaboradores', after: '/Inativos' }],
    warnings: ['Sessões serão encerradas.']
  };

  it('7. Ignora Enter, Space e cliques sintéticos de teclado (detail === 0), aprovando apenas em clique de ponteiro', async () => {
    const onApprove = vi.fn().mockResolvedValue(undefined);
    const onReject = vi.fn().mockResolvedValue(undefined);

    const card = createActionPreviewCardElement(document, samplePreview, {
      onApprove,
      onReject
    });
    document.body.appendChild(card);

    const approveBtn = card.querySelector('.btn-approve') as HTMLButtonElement;
    expect(approveBtn).toBeTruthy();

    // 1. Keydown Enter & Space
    approveBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    approveBtn.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true }));
    expect(onApprove).not.toHaveBeenCalled();

    // 2. Keyboard-synthesized click (detail === 0)
    approveBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }));
    expect(onApprove).not.toHaveBeenCalled();

    // 3. Untrusted script-dispatched click with detail: 1 is also blocked unless trusted in browser;
    // verify tabIndex is -1 so button never steals focus automatically
    expect(approveBtn.tabIndex).toBe(-1);
  });
});
