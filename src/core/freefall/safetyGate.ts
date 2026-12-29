import { FreefallCommand, FreefallMode } from '../../shared/types';

export type GateVerdict = 'allow' | 'confirm' | 'deny';

export interface SafetyGateEvaluation {
  verdict: GateVerdict;
  effectiveCommands: FreefallCommand[];
  reasons: string[];
  containsMaskedSecret: boolean;
}

const ADMIN_CONSOLE_PATTERNS =
  /\b(admin\.google\.com|google\s+admin|admin\s+console|painel\s+admin\w*|console\s+do\s+administrador)\b/i;

const DELETE_DESTRUCTIVE_PATTERNS =
  /\b(exclu\w*|apag\w*|delet\w*|remov\w*|lixeira|trash|esvaziar|formatar|drop\s+table|rm\s+-rf|del\s+\/[fsq]|remove-item|shift\+del\w*)\b/i;

const SEND_PAYMENT_CLOSE_PATTERNS =
  /\b(enviar\s+e-?mail|disparar|publicar|pagar|pagamento|pix|boleto|transfer[êe]ncia|comprar|checkout|encerrar\s+sistema|desligar\s+pc|shutdown|alt\+f4|ctrl\+enter)\b/i;

const CREDENTIAL_SECRET_PATTERNS =
  /\b(senha|password|passwd|credencial|secret|chave\s+privada|token|2fa|otp|c[óo]digo\s+de\s+verifica[çc][ãa]o)\b/i;

const SHELL_LAUNCH_DENY =
  /\b(powershell|pwsh|cmd\.exe|cmd\b|wscript|cscript|regedit|mshta|rundll32|schtasks| format )\b/i;

/**
 * Freefall + Diefra Deterministic Safety Gate.
 * Every single command line — whether from Zero-Token Instant Commands or Vision LLM —
 * passes through this gate BEFORE touching the OS.
 *
 * Hard Invariants:
 * 1. Guide mode NEVER clicks, types, presses, opens, or scrolls: converts to visual `point` or blocks acting.
 * 2. Google Admin Console (`admin.google.com` / `Google Admin` in active window or command) ALWAYS requires explicit user confirmation (`confirm`).
 * 3. Any file/item deletion (`excluir`, `apagar`, `delete`, `shift+delete`, `lixeira`) ALWAYS requires explicit user confirmation (`confirm`).
 * 4. Shell/Interpreter execution via `open` (`cmd`, `powershell`, `regedit`) is strictly denied (`deny`).
 * 5. External sends, financial actions, `alt+f4`, or credential typing ALWAYS require explicit confirmation (`confirm`).
 */
export function evaluateFreefallSafetyGate(params: {
  commands: FreefallCommand[];
  mode: FreefallMode;
  activeWindowTitle: string;
  userUtterance: string;
}): SafetyGateEvaluation {
  const { commands, mode, activeWindowTitle, userUtterance } = params;
  const reasons: string[] = [];
  let verdict: GateVerdict = 'allow';
  let containsMaskedSecret = false;

  if (commands.length === 0) {
    return {
      verdict: 'deny',
      effectiveCommands: [],
      reasons: ['Nenhum comando de tela válido gerado para execução.'],
      containsMaskedSecret: false
    };
  }

  // Mode 4: GUIDE — strictly visual explanation, zero OS input ever!
  if (mode === 'guide') {
    const guideCommands: FreefallCommand[] = commands.map((cmd) => {
      if (cmd.verb === 'point' || cmd.verb === 'wait') {
        return cmd;
      }
      if (typeof cmd.x === 'number' && typeof cmd.y === 'number') {
        return {
          raw: `point ${cmd.x} ${cmd.y} "${cmd.label || cmd.text || cmd.verb}"`,
          verb: 'point',
          x: cmd.x,
          y: cmd.y,
          label: cmd.label || cmd.text || `Aqui: ${cmd.verb}`
        };
      }
      return {
        raw: `point 640 380 "${cmd.label || cmd.text || 'Siga este passo na tela'}"`,
        verb: 'point',
        x: 640,
        y: 380,
        label: cmd.label || cmd.text || `Passo sugerido: ${cmd.verb}`
      };
    });

    return {
      verdict: 'allow',
      effectiveCommands: guideCommands,
      reasons: ['Modo Guide ativo: apenas indicação visual na tela (zero cliques ou digitação).'],
      containsMaskedSecret: false
    };
  }

  const combinedContext = `${activeWindowTitle} \n ${userUtterance}`;

  // Check shell launch abuse first
  for (const cmd of commands) {
    if (cmd.verb === 'open' && cmd.text && SHELL_LAUNCH_DENY.test(cmd.text)) {
      return {
        verdict: 'deny',
        effectiveCommands: [],
        reasons: [
          `Bloqueado pelo Safety Gate: abertura de interpretador/sistema (${cmd.text}) não permitida via automação de tela.`
        ],
        containsMaskedSecret: false
      };
    }
  }

  // Dry-run posts zero OS events, so it is safe to preview visually on screen, while redacting secrets
  if (mode === 'dry_run') {
    for (const cmd of commands) {
      if (cmd.verb === 'type' && cmd.text && CREDENTIAL_SECRET_PATTERNS.test(combinedContext)) {
        containsMaskedSecret = true;
      }
    }
    return {
      verdict: 'allow',
      effectiveCommands: commands,
      reasons: ['Modo Dry-run: simulação visual no overlay sem enviar cliques ou teclas ao Windows.'],
      containsMaskedSecret
    };
  }

  // Hard Invariant A: Google Admin Console requires explicit confirmation for ANY acting command
  const touchesAdminConsole =
    ADMIN_CONSOLE_PATTERNS.test(combinedContext) ||
    commands.some(
      (c) =>
        ADMIN_CONSOLE_PATTERNS.test(c.text ?? '') || ADMIN_CONSOLE_PATTERNS.test(c.label ?? '')
    );

  if (touchesAdminConsole) {
    verdict = 'confirm';
    reasons.push(
      'Regra Estrita Diefra: ação detectada no Google Admin Console / Painel Admin exige sua confirmação explícita.'
    );
  }

  // Hard Invariant B: Deleting files/items/rows NEVER runs without explicit user permission
  const touchesDelete =
    DELETE_DESTRUCTIVE_PATTERNS.test(userUtterance) ||
    commands.some(
      (c) =>
        DELETE_DESTRUCTIVE_PATTERNS.test(c.text ?? '') ||
        DELETE_DESTRUCTIVE_PATTERNS.test(c.label ?? '') ||
        (c.verb === 'press' && /\b(del|delete|backspace)\b/i.test(c.text ?? '') && /exclu|apag|delet|arquivo/i.test(combinedContext)) ||
        (c.verb === 'press' && /^shift\+del/i.test(c.text ?? ''))
    );

  if (touchesDelete) {
    verdict = 'confirm';
    reasons.push(
      'Regra Estrita Diefra: ação de exclusão/remoção detectada — proibido executar sem sua aprovação explícita.'
    );
  }

  // Hard Invariant C: External sending, payments, closing apps, or typing credentials
  const touchesSendOrClose =
    SEND_PAYMENT_CLOSE_PATTERNS.test(userUtterance) ||
    commands.some(
      (c) =>
        SEND_PAYMENT_CLOSE_PATTERNS.test(c.text ?? '') ||
        SEND_PAYMENT_CLOSE_PATTERNS.test(c.label ?? '') ||
        (c.verb === 'press' && /\b(alt\+f4|ctrl\+enter|ctrl\+w)\b/i.test(c.text ?? ''))
    );

  if (touchesSendOrClose) {
    verdict = 'confirm';
    reasons.push(
      'Safety Gate Freefall: envio externo, fechamento de janela ou transação sensível requer aprovação.'
    );
  }

  const touchesCredentials =
    CREDENTIAL_SECRET_PATTERNS.test(combinedContext) ||
    commands.some(
      (c) =>
        c.verb === 'type' &&
        (CREDENTIAL_SECRET_PATTERNS.test(c.label ?? '') || CREDENTIAL_SECRET_PATTERNS.test(userUtterance))
    );

  if (touchesCredentials) {
    verdict = 'confirm';
    containsMaskedSecret = true;
    reasons.push(
      'Safety Gate Freefall: digitação envolvendo credencial/senha mascarada requer confirmação explícita.'
    );
  }

  return {
    verdict,
    effectiveCommands: commands,
    reasons,
    containsMaskedSecret
  };
}
