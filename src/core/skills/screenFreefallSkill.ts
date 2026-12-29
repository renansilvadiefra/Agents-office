import {
  AppConfigV1,
  AuditReceiptDto,
  FreefallCommand,
  FreefallMode,
  QueryResultCardDto,
  SixClocksDto
} from '../../shared/types';
import { AppNotesManager } from '../freefall/appNotes';
import {
  formatFreefallCommand,
  matchInstantCommand,
  parseFreefallCommandLine,
  parseFreefallScript
} from '../freefall/commandGrammar';
import { evaluateFreefallSafetyGate } from '../freefall/safetyGate';
import {
  DesktopObservation,
  FreefallWindowsExecutor,
  UiaElementSummary
} from '../freefall/windowsExecutor';
import { ActionJournal } from '../journal';
import { PlanOutcome, SkillWorker } from '../policyKernel';

export interface VolatileFrameData {
  pngBuffer: Buffer;
  width: number;
  height: number;
}

const VISION_PLANNER_SCHEMA = {
  type: 'OBJECT',
  required: ['explanation', 'commands'],
  properties: {
    explanation: { type: 'STRING' },
    commands: {
      type: 'ARRAY',
      items: { type: 'STRING' }
    }
  }
};

function foldAccents(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function inferRequestedMode(
  utterance: string,
  explicitMode: unknown,
  fallbackMode: FreefallMode
): FreefallMode {
  if (
    explicitMode === 'dry_run' ||
    explicitMode === 'background' ||
    explicitMode === 'drive' ||
    explicitMode === 'guide'
  ) {
    return explicitMode;
  }
  const lower = foldAccents(utterance);
  if (
    /\b(modo\s+guide|modo\s+guia|onde\s+eu\s+clico|onde\s+clico|onde\s+fica|me\s+mostr[ae]\s+onde|como\s+faco\s+para\s+achar)\b/i.test(
      lower
    )
  ) {
    return 'guide';
  }
  if (/\b(dry[- ]?run|apenas\s+simul\w*|simular\s+na\s+tela)\b/i.test(lower)) {
    return 'dry_run';
  }
  if (/\b(em\s+segundo\s+plano|modo\s+background|sem\s+mexer\s+meu\s+mouse)\b/i.test(lower)) {
    return 'background';
  }
  return fallbackMode;
}

function findMatchingUiaElement(
  utterance: string,
  elements: UiaElementSummary[]
): UiaElementSummary | null {
  if (elements.length === 0) return null;
  const cleanQuery = foldAccents(utterance)
    .replace(
      /\b(onde|eu|clico|clicar|clica|clique|fica|botao|aba|guia|menu|na|no|em|para|minha|tela|atual|me|mostre|mostra|aponte)\b/g,
      ' '
    )
    .replace(/[?!.,;:"']/g, ' ')
    .trim();

  if (cleanQuery.length >= 2) {
    const queryTokens = cleanQuery.split(/\s+/).filter((t) => t.length >= 2);
    // Exact or phrase substring match first
    for (const el of elements) {
      const en = foldAccents(el.name);
      if (!en) continue;
      if (en === cleanQuery || en.includes(cleanQuery)) {
        return el;
      }
    }
    // Token match
    for (const el of elements) {
      const en = foldAccents(el.name);
      if (!en) continue;
      if (queryTokens.some((tok) => tok.length >= 3 && en.includes(tok))) {
        return el;
      }
    }
  }
  return null;
}

export class ScreenFreefallWorker implements SkillWorker {
  readonly name = 'screen_freefall' as const;
  private lastInstantCommands: FreefallCommand[] = [];

  constructor(
    private readonly executor: FreefallWindowsExecutor,
    private readonly appNotes: AppNotesManager,
    private readonly journal: ActionJournal,
    private readonly getConfig: () => AppConfigV1,
    private readonly captureScreenFrame: () => Promise<VolatileFrameData | null>,
    private readonly getVertexAccessToken: () => Promise<string | null>
  ) {}

  async plan(params: Record<string, unknown>, _operatorEmail: string): Promise<PlanOutcome> {
    const t0 = performance.now();
    const utterance = String(params.utterance ?? params.command ?? '').trim();
    if (!utterance) {
      return {
        kind: 'missing_slots',
        prompt:
          'Diga o que devo fazer na tela (ex.: "rolar para baixo", "próxima aba", "clica em Nova guia", "abrir bloco de notas e digitar Olá", ou "onde clico?").',
        missingSlots: ['utterance']
      };
    }

    const defaultMode = this.getConfig().widget.freefallMode ?? 'drive';
    const mode = inferRequestedMode(utterance, params.mode, defaultMode);
    const targetWindowHint = String(params.targetWindow ?? '');

    // Check Zero-Token Instant Command first before deciding whether deep UIA element walk is needed
    const instant = mode === 'guide' ? null : matchInstantCommand(utterance, this.lastInstantCommands);
    const needUiaElements = !instant || mode === 'guide';

    // Clock 1: Observation
    const obsStart = performance.now();
    const obs = await this.executor.observeDesktop(needUiaElements, targetWindowHint);
    const observationMs = Math.round(performance.now() - obsStart);

    // Clock 2: Inference
    const infStart = performance.now();
    let plannedCommands: FreefallCommand[] = [];
    let explanation = '';
    let instantZeroToken = false;

    if (instant) {
      plannedCommands = instant.commands;
      explanation = instant.description;
      instantZeroToken = true;
    } else {
      const visionPlan = await this.planWithVisionOrUia(utterance, mode, obs);
      plannedCommands = visionPlan.commands;
      explanation = visionPlan.explanation;
      instantZeroToken = visionPlan.instantZeroToken;
    }
    const inferenceMs = Math.round(performance.now() - infStart);

    // Clock 3: Deterministic Safety Gate
    const gateStart = performance.now();
    const gate = evaluateFreefallSafetyGate({
      commands: plannedCommands,
      mode,
      activeWindowTitle: obs.activeTitle,
      userUtterance: utterance
    });
    const gateMs = Math.round(performance.now() - gateStart);

    if (gate.verdict === 'deny') {
      throw new Error(gate.reasons.join(' '));
    }

    if (gate.verdict === 'confirm') {
      const formattedLines = gate.effectiveCommands.map((cmd) => {
        if (gate.containsMaskedSecret && cmd.verb === 'type') {
          return 'type "[REDACTED_CREDENTIAL]"';
        }
        return formatFreefallCommand(cmd);
      });

      return {
        kind: 'mutation_preview',
        title: `Freefall Safety Gate (${mode.toUpperCase()})`,
        summary:
          explanation ||
          `Confirmação exigida antes de controlar a janela "${obs.activeTitle || 'Área de Trabalho'}".`,
        diffs: [
          { label: 'Modo Freefall', after: mode.toUpperCase() },
          { label: 'Janela Alvo', after: obs.activeTitle || '(Área de Trabalho)' },
          {
            label: 'Comandos (Gramática 1-Linha)',
            after: formattedLines.join(' ; ')
          },
          {
            label: 'Planejamento',
            after: instantZeroToken ? '0 tokens (Local / UIA)' : 'Gemini Flash Multimodal'
          }
        ],
        warnings: gate.reasons,
        commitPayload: {
          mode,
          targetWindowHint,
          commands: gate.effectiveCommands.map((c) => formatFreefallCommand(c)),
          activeWindowAtPlan: obs.activeTitle
        },
        preMutationSnapshot: {
          activeTitle: obs.activeTitle,
          cursorX: obs.cursorX,
          cursorY: obs.cursorY
        }
      };
    }

    // Verdict === 'allow': Execute in Drive / Background, Simulate in Dry-run, or Point in Guide!
    const dispStart = performance.now();
    const report = await this.executor.executeBatch(
      gate.effectiveCommands,
      mode,
      targetWindowHint
    );
    const dispatchMs = Math.round(performance.now() - dispStart);
    const totalMs = Math.round(performance.now() - t0);

    if (instantZeroToken && !report.abortedByUser && mode !== 'guide') {
      this.lastInstantCommands = gate.effectiveCommands;
    }

    const sixClocks: SixClocksDto = {
      observationMs,
      inferenceMs,
      gateMs,
      dispatchMs,
      totalMs,
      instantZeroToken
    };

    this.journal.appendLog('freefall_six_clocks', {
      mode,
      activeTitle: obs.activeTitle,
      sixClocks,
      abortedByUser: report.abortedByUser,
      stepsCount: report.stepsExecuted.length
    });

    const card: QueryResultCardDto = {
      skillName: 'screen_freefall',
      title: `Freefall · Modo ${mode.toUpperCase()} → ${obs.activeTitle || 'Tela'}`,
      summaryMetrics: [
        { label: 'Total', value: `${sixClocks.totalMs}ms` },
        {
          label: 'Custo',
          value: sixClocks.instantZeroToken ? '0 tokens (UIA/Instant)' : 'Gemini Flash'
        },
        {
          label: 'Six Clocks',
          value: `Obs ${observationMs}ms · Inf ${inferenceMs}ms · Gate ${gateMs}ms · Act ${dispatchMs}ms`
        }
      ],
      columns: ['#', 'Comando Freefall', 'Resultado'],
      rows: report.stepsExecuted.map((s) => [String(s.stepIndex), s.command, s.outcome])
    };

    const reply = report.abortedByUser
      ? `⚠️ ${report.abortReason}`
      : `${explanation}`;

    return {
      kind: 'query',
      card,
      reply
    };
  }

  async commit(
    traceId: string,
    commitPayload: Record<string, unknown>,
    startStep: number,
    _operatorEmail: string,
    onStepProgress: (step: number, partialReceipt?: unknown, secrets?: string[]) => void
  ): Promise<AuditReceiptDto> {
    const mode = (commitPayload.mode as FreefallMode) || 'drive';
    const targetWindowHint = String(commitPayload.targetWindowHint ?? '');
    const rawLines = Array.isArray(commitPayload.commands)
      ? (commitPayload.commands as string[])
      : [];
    const allCommands = rawLines
      .map((l) => parseFreefallCommandLine(String(l)))
      .filter((c): c is FreefallCommand => c !== null);

    const slice = allCommands.slice(startStep);

    for (let idx = 0; idx < slice.length; idx++) {
      const globalStep = startStep + idx + 1;
      const singleReport = await this.executor.executeBatch(
        [slice[idx]],
        mode,
        targetWindowHint
      );
      if (singleReport.abortedByUser) {
        throw new Error(singleReport.abortReason || 'Execução interrompida pelo usuário.');
      }
      const outcome = singleReport.stepsExecuted[0]?.outcome ?? 'Executado';
      onStepProgress(globalStep, { lastOutcome: outcome });
    }

    return {
      traceId,
      skillName: 'screen_freefall',
      state: 'COMPLETED',
      message: `Automação Freefall (${mode.toUpperCase()}) concluída (${allCommands.length} passo(s)).`,
      completedStep: allCommands.length,
      totalSteps: allCommands.length
    };
  }

  private async planWithVisionOrUia(
    utterance: string,
    mode: FreefallMode,
    obs: DesktopObservation
  ): Promise<{ commands: FreefallCommand[]; explanation: string; instantZeroToken: boolean }> {
    const elements = obs.elements ?? [];
    const matchedEl = findMatchingUiaElement(utterance, elements);

    // 1. Direct UIAutomation Element Match (0 tokens, pixel-exact!)
    if (matchedEl) {
      if (mode === 'guide') {
        const lbl = `Clique aqui: [${matchedEl.role}] ${matchedEl.name}`;
        return {
          commands: [
            {
              raw: `point ${matchedEl.x} ${matchedEl.y} "${lbl}"`,
              verb: 'point',
              x: matchedEl.x,
              y: matchedEl.y,
              label: lbl
            }
          ],
          explanation: `Destaquei na sua tela o controle "${matchedEl.name}" (${matchedEl.role}) na janela "${obs.activeTitle}".`,
          instantZeroToken: true
        };
      }

      return {
        commands: [
          {
            raw: `click ${matchedEl.x} ${matchedEl.y} "${matchedEl.name}"`,
            verb: 'click',
            x: matchedEl.x,
            y: matchedEl.y,
            label: matchedEl.name
          }
        ],
        explanation: `Controle "${matchedEl.name}" localizado em (${matchedEl.x}, ${matchedEl.y}) na janela "${obs.activeTitle}".`,
        instantZeroToken: true
      };
    }

    // 2. Cloud Multimodal Vision + UIA Element Table (when Vertex OAuth is connected)
    const token = await this.getVertexAccessToken().catch(() => null);
    const scopedNotes = this.appNotes.matchForWindowTitle(obs.activeTitle);

    if (token) {
      const frame = await this.captureScreenFrame().catch(() => null);
      if (frame) {
        try {
          const cfg = this.getConfig();
          const url =
            `https://${cfg.gcp.location}-aiplatform.googleapis.com/v1/projects/` +
            `${encodeURIComponent(cfg.gcp.projectId)}/locations/${encodeURIComponent(cfg.gcp.location)}` +
            `/publishers/google/models/${encodeURIComponent(cfg.gcp.modelId)}:generateContent`;

          const uiaSummary = elements
            .slice(0, 30)
            .map((e, idx) => `#${idx + 1} [${e.role}] "${e.name}" @ (${e.x}, ${e.y})`)
            .join('\n');

          const notesBlock =
            scopedNotes.length > 0
              ? `\nNotas do aplicativo ativo:\n- ${scopedNotes.join('\n- ')}`
              : '';

          const res = await fetch(url, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({
              systemInstruction: {
                parts: [
                  {
                    text:
                      `Você é o planejador visual Freefall do DiefraBot no Windows. ` +
                      `Janela alvo: "${obs.activeTitle}". Modo: ${mode}. ` +
                      `Controles UI Automation reais detectados:\n${uiaSummary || '(nenhum)'}\n` +
                      `Gere comandos de 1 linha Freefall: click X Y "rótulo", double_click X Y "rótulo", right_click X Y "rótulo", ` +
                      `move X Y "rótulo", drag X1 Y1 X2 Y2, scroll up|down N, type "texto", press "ctrl+t", focus "janela", point X Y "explicação". ` +
                      `Se o modo for guide, use exclusivamente 'point X Y "explicação"'.` +
                      notesBlock
                  }
                ]
              },
              contents: [
                {
                  role: 'user',
                  parts: [
                    {
                      inlineData: {
                        mimeType: 'image/png',
                        data: frame.pngBuffer.toString('base64')
                      }
                    },
                    { text: utterance }
                  ]
                }
              ],
              generationConfig: {
                responseMimeType: 'application/json',
                responseSchema: VISION_PLANNER_SCHEMA,
                temperature: 0.1
              }
            })
          });

          if (res.ok) {
            const data = (await res.json()) as {
              candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
            };
            const rawJson = data.candidates?.[0]?.content?.parts?.[0]?.text ?? '{}';
            const parsed = JSON.parse(rawJson) as { explanation?: string; commands?: string[] };
            const cmds = parseFreefallScript((parsed.commands ?? []).join('\n'));
            if (cmds.length > 0) {
              return {
                commands: cmds,
                explanation: parsed.explanation || 'Plano visual gerado pela captura de tela',
                instantZeroToken: false
              };
            }
          }
        } finally {
          frame.pngBuffer.fill(0);
        }
      }
    }

    // 3. Zero-Token UIAutomation Guide Mode ("Onde clico na minha tela atual?")
    if (mode === 'guide' || /\b(onde|mostr[ae]|apont[ae]|guia)\b/i.test(foldAccents(utterance))) {
      // Prefer meaningful app/tab controls over generic window chrome (Minimize/Maximize/Close)
      const chromeButtons = new Set([
        'minimize',
        'minimizar',
        'restore',
        'restaurar',
        'maximize',
        'maximizar',
        'close',
        'fechar'
      ]);
      const primaryControls = elements.filter(
        (e) =>
          e.name &&
          e.role !== 'Document' &&
          !chromeButtons.has(foldAccents(e.name))
      );
      const chosenEl = primaryControls[0] ?? elements[0];

      if (chosenEl) {
        const availableNames = (primaryControls.length > 0 ? primaryControls : elements)
          .slice(0, 8)
          .map((e) => `"${e.name}"`)
          .join(', ');
        const lbl = `${chosenEl.name} (${chosenEl.role})`;
        return {
          commands: [
            {
              raw: `point ${chosenEl.x} ${chosenEl.y} "${lbl}"`,
              verb: 'point',
              x: chosenEl.x,
              y: chosenEl.y,
              label: lbl
            }
          ],
          explanation:
            `Apontei para "${chosenEl.name}" na janela "${obs.activeTitle}". ` +
            `Controles visíveis detectados nesta janela: ${availableNames}. ` +
            `(Você pode perguntar: "Onde clico em <nome>?" ou mudar para Drive e pedir "clica em <nome>").`,
          instantZeroToken: true
        };
      }

      const cx = obs.activeRect
        ? Math.round((obs.activeRect.left + obs.activeRect.right) / 2)
        : obs.cursorX;
      const cy = obs.activeRect
        ? Math.round((obs.activeRect.top + obs.activeRect.bottom) / 2)
        : obs.cursorY;
      return {
        commands: [
          {
            raw: `point ${cx} ${cy} "${obs.activeTitle || 'Janela Ativa'}"`,
            verb: 'point',
            x: cx,
            y: cy,
            label: obs.activeTitle || 'Janela Ativa'
          }
        ],
        explanation: `Destaquei o centro da janela "${obs.activeTitle || 'Área de Trabalho'}".`,
        instantZeroToken: true
      };
    }

    // 4. Match open external window by title ("focar / clicar no Chrome / Planilhas")
    const lower = foldAccents(utterance);
    const matchedWin = obs.windows.find((w) =>
      foldAccents(w.title)
        .split(/[\s—-]+/)
        .some((tok) => tok.length >= 4 && lower.includes(tok))
    );

    if (matchedWin && /\b(clic\w*|focar?|ir\s+para|selecionar?)\b/i.test(lower)) {
      const cx = Math.round((matchedWin.rect.left + matchedWin.rect.right) / 2);
      const cy = Math.round((matchedWin.rect.top + matchedWin.rect.bottom) / 2);
      return {
        commands: [
          { raw: `focus "${matchedWin.title}"`, verb: 'focus', text: matchedWin.title },
          {
            raw: `move ${cx} ${cy} "${matchedWin.title}"`,
            verb: 'move',
            x: cx,
            y: cy,
            label: matchedWin.title
          }
        ],
        explanation: `Janela "${matchedWin.title}" focada e apontada em (${cx}, ${cy}).`,
        instantZeroToken: true
      };
    }

    // 5. Fallback target on active external window center (never DiefraBot!) so SafetyGate intercepts risky commands cleanly
    const cx =
      obs.activeRect && obs.activeRect.right > obs.activeRect.left
        ? Math.round((obs.activeRect.left + obs.activeRect.right) / 2)
        : obs.cursorX;
    const cy =
      obs.activeRect && obs.activeRect.bottom > obs.activeRect.top
        ? Math.round((obs.activeRect.top + obs.activeRect.bottom) / 2)
        : obs.cursorY;

    return {
      commands: [
        {
          raw: `click ${cx} ${cy} "${utterance.replace(/"/g, "'").slice(0, 60)}"`,
          verb: 'click',
          x: cx,
          y: cy,
          label: utterance.slice(0, 60)
        }
      ],
      explanation: `Ação sobre a janela "${obs.activeTitle || 'Tela atual'}" em (${cx}, ${cy}).`,
      instantZeroToken: true
    };
  }
}
