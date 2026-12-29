import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDefaultConfig } from '../core/config';
import { AppNotesManager } from '../core/freefall/appNotes';
import {
  matchInstantCommand,
  parseFreefallCommandLine
} from '../core/freefall/commandGrammar';
import { evaluateFreefallSafetyGate } from '../core/freefall/safetyGate';
import {
  DesktopObservation,
  FreefallWindowsExecutor,
  OsAutomationDriver
} from '../core/freefall/windowsExecutor';
import { ActionJournal } from '../core/journal';
import { OrchestratorRouter } from '../core/orchestrator';
import { PolicyKernel } from '../core/policyKernel';
import { ScreenFreefallWorker } from '../core/skills/screenFreefallSkill';
import { OverlayCueDto } from '../shared/types';

function createMockDriver(overrides?: Partial<DesktopObservation>) {
  let cursorX = overrides?.cursorX ?? 400;
  let cursorY = overrides?.cursorY ?? 300;
  let simulateHumanMouseDriftOnStep = -1;
  let callIndex = 0;

  const calls: string[] = [];

  const driver: OsAutomationDriver & {
    calls: string[];
    setHumanDriftAtObserveCall(idx: number): void;
  } = {
    calls,
    setHumanDriftAtObserveCall(idx: number) {
      simulateHumanMouseDriftOnStep = idx;
    },
    async observe(): Promise<DesktopObservation> {
      callIndex++;
      if (callIndex === simulateHumanMouseDriftOnStep) {
        cursorX += 150; // User physically grabbed the mouse!
      }
      return {
        cursorX,
        cursorY,
        screenWidth: 1920,
        screenHeight: 1080,
        activeHwnd: 101,
        activeTitle: overrides?.activeTitle ?? 'TOTVS Fluig - Google Chrome',
        activeRect: overrides?.activeRect ?? { left: 100, top: 80, right: 1400, bottom: 900 },
        escapePressed: overrides?.escapePressed ?? false,
        elements: overrides?.elements ?? [],
        windows: overrides?.windows ?? [
          {
            hwnd: 101,
            title: 'TOTVS Fluig - Google Chrome',
            rect: { left: 100, top: 80, right: 1400, bottom: 900 }
          }
        ]
      };
    },
    async moveCursor(x, y) {
      cursorX = x;
      cursorY = y;
      calls.push(`move:${x},${y}`);
    },
    async mouseClick(x, y, button, clicks) {
      if (typeof x === 'number') cursorX = x;
      if (typeof y === 'number') cursorY = y;
      calls.push(`click:${cursorX},${cursorY}:${button}:${clicks}`);
      return { x: cursorX, y: cursorY };
    },
    async mouseDrag(x1, y1, x2, y2) {
      cursorX = x2;
      cursorY = y2;
      calls.push(`drag:${x1},${y1}->${x2},${y2}`);
    },
    async mouseScroll(dir, amt) {
      calls.push(`scroll:${dir}:${amt}`);
    },
    async typeUnicodeText(txt) {
      calls.push(`type:${txt}`);
    },
    async pressKeyChord(chord) {
      calls.push(`press:${chord}`);
    },
    async focusWindow(q) {
      calls.push(`focus:${q}`);
      return `Focused ${q}`;
    },
    async openTarget(t) {
      calls.push(`open:${t}`);
      return `Opened ${t}`;
    },
    async backgroundAct(title, cmd) {
      calls.push(`bg:${title}:${cmd.verb}`);
      return `[Background] ${cmd.verb} em ${title}`;
    },
    async releaseAllModifiers() {
      calls.push('release_modifiers');
    },
    dispose() {}
  };

  return driver;
}

describe('Freefall Screen Control, 4 Modes, Instant Commands & Hard Safety Gate', () => {
  let tmpDir: string;
  let journal: ActionJournal;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'diefra-freefall-test-'));
    journal = new ActionJournal(tmpDir);
  });

  afterEach(() => {
    journal.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('1. Instant Commands parse PT-BR/EN phrases in ~0ms with 0 LLM tokens and support "de novo"', () => {
    const scroll = matchInstantCommand('rolar para baixo');
    expect(scroll).not.toBeNull();
    expect(scroll!.commands[0].verb).toBe('scroll');
    expect(scroll!.commands[0].direction).toBe('down');

    const repeat = matchInstantCommand('de novo', scroll!.commands);
    expect(repeat).not.toBeNull();
    expect(repeat!.commands[0].verb).toBe('scroll');

    const notepad = matchInstantCommand('abrir bloco de notas e digitar Rotina TI OK');
    expect(notepad).not.toBeNull();
    expect(notepad!.commands.map((c) => c.verb)).toEqual(['open', 'type']);
    expect(notepad!.commands[0].text).toBe('notepad');
    expect(notepad!.commands[1].text).toBe('Rotina TI OK');
  });

  it('2. Dry-run and Guide modes emit visual overlay cues and send ZERO OS mouse/keyboard input', async () => {
    const cues: OverlayCueDto[] = [];
    const driver = createMockDriver();
    const executor = new FreefallWindowsExecutor(driver, (c) => cues.push(c));

    const cmd = parseFreefallCommandLine('click 640 480 "Salvar"')!;

    // Dry-run
    const dryReport = await executor.executeBatch([cmd], 'dry_run');
    expect(dryReport.abortedByUser).toBe(false);
    expect(driver.calls).toEqual([]); // ZERO OS calls!
    expect(cues.some((c) => c.mode === 'dry_run' && c.x === 640 && c.y === 480)).toBe(true);

    // Guide mode via SafetyGate converts click -> point and posts ZERO OS calls
    const gate = evaluateFreefallSafetyGate({
      commands: [cmd],
      mode: 'guide',
      activeWindowTitle: 'Fluig',
      userUtterance: 'onde clico para salvar?'
    });
    expect(gate.verdict).toBe('allow');
    expect(gate.effectiveCommands[0].verb).toBe('point');

    const guideReport = await executor.executeBatch(gate.effectiveCommands, 'guide');
    expect(guideReport.abortedByUser).toBe(false);
    expect(driver.calls).toEqual([]); // ZERO OS calls!
    expect(cues.some((c) => c.mode === 'guide' && c.x === 640)).toBe(true);
  });

  it('3. Background mode acts on target window without moving physical mouse; Drive mode aborts on Human Mouse Takeover', async () => {
    const bgDriver = createMockDriver();
    const bgExec = new FreefallWindowsExecutor(bgDriver);
    const scrollCmd = parseFreefallCommandLine('scroll down 4')!;
    await bgExec.executeBatch([scrollCmd], 'background', 'Fluig');
    expect(bgDriver.calls).toEqual(['bg:Fluig:scroll']);

    // Drive mode with Human Mouse Takeover between step 1 and step 2
    const driveDriver = createMockDriver();
    driveDriver.setHumanDriftAtObserveCall(2); // User moves physical mouse right after step 1!
    const driveExec = new FreefallWindowsExecutor(driveDriver);
    const step1 = parseFreefallCommandLine('click 500 400 "Campo"')!;
    const step2 = parseFreefallCommandLine('type "Texto bloqueado"')!;

    const rep = await driveExec.executeBatch([step1, step2], 'drive');
    expect(rep.abortedByUser).toBe(true);
    expect(rep.abortReason).toContain('Human Takeover');
    expect(rep.stepsExecuted.length).toBe(1); // Step 2 never typed!
    expect(driveDriver.calls).toContain('release_modifiers');
  });

  it('4. Hard Safety Gate blocks shell launches and forces explicit Plan/Commit approval on Google Admin Console & file deletions', async () => {
    // 4a. Deny powershell launch
    const denyShell = evaluateFreefallSafetyGate({
      commands: [parseFreefallCommandLine('open "powershell.exe"')!],
      mode: 'drive',
      activeWindowTitle: 'Desktop',
      userUtterance: 'abrir powershell'
    });
    expect(denyShell.verdict).toBe('deny');

    // 4b. Google Admin Console active window -> MUST halt at ActionPreviewCard even for a simple click!
    const adminDriver = createMockDriver({
      activeTitle: 'Google Admin Console - admin.google.com - Chrome'
    });
    const adminExec = new FreefallWindowsExecutor(adminDriver);
    const appNotes = new AppNotesManager(tmpDir);
    const cfg = getDefaultConfig();
    const kernel = new PolicyKernel(journal);
    kernel.registerWorker(
      new ScreenFreefallWorker(
        adminExec,
        appNotes,
        journal,
        () => cfg,
        async () => null,
        async () => null
      )
    );

    const vertexFetchSpy = vi.fn();
    const router = new OrchestratorRouter(kernel, () => cfg, async () => {
      vertexFetchSpy();
      return null;
    });

    // Instant command "clicar em 520, 340" inside Admin Console:
    // 1) Bypasses Vertex Router (0 tokens), 2) Intercepted by SafetyGate -> returns ActionPreviewCard!
    const adminTurn = await router.handleUserTurn(
      'clicar em 520, 340',
      'analista.ti@empresa.com.br'
    );
    expect(vertexFetchSpy).not.toHaveBeenCalled(); // Zero-token fast path!
    expect(adminTurn.actionPreviews.length).toBe(1);
    expect(adminTurn.actionPreviews[0].warnings.join(' ')).toContain('Admin Console');
    expect(adminDriver.calls).toEqual([]); // Nothing clicked before approval!

    // Approve explicitly via PolicyKernel SHA-256 hash -> executes click
    const receipt = await kernel.approveAndCommit(
      adminTurn.actionPreviews[0].traceId,
      adminTurn.actionPreviews[0].payloadHash,
      'analista.ti@empresa.com.br'
    );
    expect(receipt.state).toBe('COMPLETED');
    expect(adminDriver.calls).toContain('click:520,340:left:1');

    // 4c. Deleting files ("excluir arquivo relatorio.pdf na tela") -> MUST halt for approval!
    const delDriver = createMockDriver({ activeTitle: 'Explorador de Arquivos' });
    const delKernel = new PolicyKernel(journal);
    delKernel.registerWorker(
      new ScreenFreefallWorker(
        new FreefallWindowsExecutor(delDriver),
        appNotes,
        journal,
        () => cfg,
        async () => null,
        async () => null
      )
    );
    const delRouter = new OrchestratorRouter(delKernel, () => cfg, async () => null);
    const delTurn = await delRouter.handleUserTurn(
      'excluir arquivo relatorio.pdf na tela',
      'analista.ti@empresa.com.br'
    );
    expect(delTurn.actionPreviews.length).toBe(1);
    expect(delTurn.actionPreviews[0].warnings.join(' ')).toContain('exclusão/remoção');
    expect(delDriver.calls).toEqual([]);
  });

  it('5. Per-App Notes scope strictly to matching window title', () => {
    const notes = new AppNotesManager(tmpDir);
    notes.saveAll([
      { appPattern: 'Fluig', notes: ['Checar SLA do chamado'] },
      { appPattern: 'AutoCAD', notes: ['Não fechar desenho sem salvar'] }
    ]);

    expect(notes.matchForWindowTitle('TOTVS Fluig - Chrome')).toEqual([
      '[Fluig] Checar SLA do chamado'
    ]);
    expect(notes.matchForWindowTitle('Bloco de Notas')).toEqual([]);
  });

  it('6. UIAutomation element grounding resolves named clicks ("clica em Nova guia") & Guide mode ("Onde clico?") with 0 tokens', async () => {
    const cues: OverlayCueDto[] = [];
    const uiaDriver = createMockDriver({
      activeTitle: 'Listas_Softwares - Google Planilhas',
      activeRect: { left: 100, top: 80, right: 1300, bottom: 880 },
      elements: [
        { name: 'Minimizar', role: 'Button', x: 1200, y: 95, width: 30, height: 24 },
        { name: 'Nova guia', role: 'Button', x: 340, y: 96, width: 28, height: 28 },
        { name: 'Compartilhar', role: 'Button', x: 1120, y: 145, width: 95, height: 34 }
      ]
    });

    const instantNamed = matchInstantCommand('clica em Nova guia');
    expect(instantNamed).not.toBeNull();
    expect(instantNamed!.commands[0]).toMatchObject({ verb: 'click', label: 'Nova guia' });

    const cfg = getDefaultConfig();
    cfg.widget.freefallMode = 'guide';
    const worker = new ScreenFreefallWorker(
      new FreefallWindowsExecutor(uiaDriver, (c) => cues.push(c)),
      new AppNotesManager(tmpDir),
      journal,
      () => cfg,
      async () => null,
      async () => null
    );

    // Specific Guide query hits exact UIA element coordinates (1120, 145)
    const specificGuide = await worker.plan(
      { utterance: 'Onde clico em Compartilhar?' },
      'analista.ti@empresa.com.br'
    );
    expect(specificGuide.kind).toBe('query');
    expect(cues.some((c) => c.mode === 'guide' && c.x === 1120 && c.y === 145)).toBe(true);
    expect(uiaDriver.calls).toEqual([]); // Guide mode NEVER clicks!

    // Generic "Onde clico na minha tela atual?" skips "Minimizar" chrome button and highlights "Nova guia" + lists controls
    const genericGuide = await worker.plan(
      { utterance: 'Onde clico na minha tela atual?' },
      'analista.ti@empresa.com.br'
    );
    expect(genericGuide.kind).toBe('query');
    if (genericGuide.kind === 'query') {
      expect(genericGuide.reply).toContain('Nova guia');
      expect(genericGuide.reply).toContain('Compartilhar');
    }
  });
});
