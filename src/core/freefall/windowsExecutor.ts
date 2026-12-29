import { ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { FreefallCommand, FreefallMode, OverlayCueDto } from '../../shared/types';
import { formatFreefallCommand } from './commandGrammar';

export interface WindowSummary {
  hwnd: number;
  title: string;
  rect: { left: number; top: number; right: number; bottom: number };
}

export interface UiaElementSummary {
  name: string;
  role: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DesktopObservation {
  cursorX: number;
  cursorY: number;
  virtualLeft?: number;
  virtualTop?: number;
  screenWidth: number;
  screenHeight: number;
  activeHwnd: number;
  activeTitle: string;
  activeRect?: { left: number; top: number; right: number; bottom: number };
  escapePressed: boolean;
  windows: WindowSummary[];
  elements?: UiaElementSummary[];
}

export interface OsAutomationDriver {
  observe(includeElements?: boolean, titleHint?: string): Promise<DesktopObservation>;
  trackForegroundWindow?(): Promise<void>;
  triggerNativeVoiceTyping?(): Promise<void>;
  resolveCommandPoint?(
    targetHint: string,
    labelHint?: string
  ): Promise<{ x: number; y: number; matchedLabel: string }>;
  moveCursor(x: number, y: number): Promise<void>;
  mouseClick(
    x: number | undefined,
    y: number | undefined,
    button: 'left' | 'right',
    clicks: 1 | 2,
    labelHint?: string
  ): Promise<{ x: number; y: number; label?: string }>;
  mouseDrag(x1: number, y1: number, x2: number, y2: number): Promise<void>;
  mouseScroll(
    direction: 'up' | 'down' | 'left' | 'right',
    amount: number
  ): Promise<{ x?: number; y?: number } | void>;
  typeUnicodeText(text: string): Promise<{ x?: number; y?: number } | void>;
  pressKeyChord(chord: string): Promise<string | void>;
  focusWindow(titleQuery: string): Promise<string>;
  openTarget(target: string): Promise<string>;
  backgroundAct(targetTitle: string, cmd: FreefallCommand): Promise<string>;
  releaseAllModifiers(): Promise<void>;
  dispose(): void;
}

/**
 * Persistent PowerShell + Compiled C# (`FreefallNativeBridge.cs`) Worker.
 * Combines Win32 `user32.dll` (`SendInput`, `AttachThreadInput` focus unlock, `PostMessage`)
 * AND `.NET System.Windows.Automation` (`TreeWalker.ControlViewWalker` live UIA tree)
 * in a single warm process with sub-millisecond Win32 dispatch!
 */
export class RealWin32UiaDriver implements OsAutomationDriver {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private seq = 0;
  private readonly pending = new Map<
    number,
    { resolve: (val: unknown) => void; reject: (err: Error) => void }
  >();

  private resolveBridgeCsPath(): string {
    const candidates = [
      path.join(__dirname, 'FreefallNativeBridge.cs'),
      path.join(process.cwd(), 'src', 'core', 'freefall', 'FreefallNativeBridge.cs'),
      path.join(process.cwd(), 'dist', 'core', 'freefall', 'FreefallNativeBridge.cs')
    ];
    for (const c of candidates) {
      if (fs.existsSync(c)) return c;
    }
    throw new Error('Arquivo nativo FreefallNativeBridge.cs não encontrado.');
  }

  private ensureBridge(): ChildProcessWithoutNullStreams {
    if (this.proc && !this.proc.killed) {
      return this.proc;
    }
    const csPath = this.resolveBridgeCsPath().replace(/'/g, "''");

    const psHostScript = `
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, WindowsBase, System.Web.Extensions
$csCode = [System.IO.File]::ReadAllText('${csPath}', [System.Text.Encoding]::UTF8)
Add-Type -TypeDefinition $csCode -ReferencedAssemblies 'UIAutomationClient', 'UIAutomationTypes', 'WindowsBase', 'System.Web.Extensions'
[FreefallNativeBridge]::InitDpi()
$ser = New-Object System.Web.Script.Serialization.JavaScriptSerializer
$ser.MaxJsonLength = 8388608

while ($null -ne ($line = [Console]::In.ReadLine())) {
  if ([string]::IsNullOrWhiteSpace($line)) { continue }
  $reqId = 0
  try {
    $req = $ser.DeserializeObject($line)
    $reqId = [int]$req['id']
    $op = [string]$req['op']
    $p = $req['params']
    $res = $null

    switch ($op) {
      'track_fg' {
        [FreefallNativeBridge]::TrackForegroundIfExternal()
        $res = $true
      }
      'observe' {
        $inc = [bool]$p['includeElements']
        $hint = if ($p.ContainsKey('titleHint') -and $null -ne $p['titleHint']) { [string]$p['titleHint'] } else { '' }
        $res = [FreefallNativeBridge]::Observe($hint, $inc)
      }
      'resolve_point' {
        $th = if ($p.ContainsKey('targetHint') -and $null -ne $p['targetHint']) { [string]$p['targetHint'] } else { '' }
        $lh = if ($p.ContainsKey('labelHint') -and $null -ne $p['labelHint']) { [string]$p['labelHint'] } else { '' }
        $res = [FreefallNativeBridge]::ResolvePointForLabelOrCenter($th, $lh)
      }
      'move' {
        [void][FreefallNativeBridge]::SetCursorPos([int]$p['x'], [int]$p['y'])
        $res = $true
      }
      'click' {
        $nx = if ($p.ContainsKey('x') -and $null -ne $p['x']) { [Nullable[int]][int]$p['x'] } else { $null }
        $ny = if ($p.ContainsKey('y') -and $null -ne $p['y']) { [Nullable[int]][int]$p['y'] } else { $null }
        $lh = if ($p.ContainsKey('labelHint') -and $null -ne $p['labelHint']) { [string]$p['labelHint'] } else { '' }
        $res = [FreefallNativeBridge]::ClickDrive($nx, $ny, [string]$p['button'], [int]$p['clicks'], $lh)
      }
      'drag' {
        [FreefallNativeBridge]::DragDrive([int]$p['x1'], [int]$p['y1'], [int]$p['x2'], [int]$p['y2'])
        $res = $true
      }
      'scroll' {
        $res = [FreefallNativeBridge]::ScrollDrive([string]$p['direction'], [int]$p['amount'])
      }
      'type' {
        $res = [FreefallNativeBridge]::TypeDrive([string]$p['text'])
      }
      'press' {
        $res = [FreefallNativeBridge]::PressDrive([string]$p['chord'])
      }
      'focus' {
        $res = [FreefallNativeBridge]::FocusByTitle([string]$p['titleQuery'])
      }
      'open' {
        $res = [FreefallNativeBridge]::OpenSafeTarget([string]$p['target'])
      }
      'background_act' {
        $nx = if ($p.ContainsKey('x') -and $null -ne $p['x']) { [Nullable[int]][int]$p['x'] } else { $null }
        $ny = if ($p.ContainsKey('y') -and $null -ne $p['y']) { [Nullable[int]][int]$p['y'] } else { $null }
        $th = if ($null -ne $p['targetTitle']) { [string]$p['targetTitle'] } else { '' }
        $dir = if ($null -ne $p['direction']) { [string]$p['direction'] } else { 'down' }
        $amt = if ($null -ne $p['amount']) { [int]$p['amount'] } else { 5 }
        $txt = if ($null -ne $p['text']) { [string]$p['text'] } else { '' }
        $lbl = if ($null -ne $p['label']) { [string]$p['label'] } else { '' }
        $res = [FreefallNativeBridge]::BackgroundAct($th, [string]$p['verb'], $nx, $ny, $dir, $amt, $txt, $lbl)
      }
      'win_h_voice' {
        [FreefallNativeBridge]::TriggerWinHVoiceTyping()
        $res = $true
      }
      'release_modifiers' {
        [FreefallNativeBridge]::ReleaseModifiers()
        $res = $true
      }
      default {
        throw ("Operação nativa desconhecida: " + $op)
      }
    }

    $outJson = $ser.Serialize(@{ id = $reqId; ok = $true; result = $res })
    [Console]::Out.WriteLine($outJson)
    [Console]::Out.Flush()
  } catch {
    $errMsg = $_.Exception.InnerException.Message
    if ([string]::IsNullOrWhiteSpace($errMsg)) { $errMsg = $_.Exception.Message }
    $errJson = $ser.Serialize(@{ id = $reqId; ok = $false; error = $errMsg })
    [Console]::Out.WriteLine($errJson)
    [Console]::Out.Flush()
  }
}
`;

    const encodedCommand = Buffer.from(psHostScript, 'utf16le').toString('base64');
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodedCommand],
      {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true
      }
    );

    const rl = readline.createInterface({ input: child.stdout });
    rl.on('line', (line) => {
      try {
        const msg = JSON.parse(line) as {
          id: number;
          ok: boolean;
          result?: unknown;
          error?: string;
        };
        const waiter = this.pending.get(msg.id);
        if (!waiter) return;
        this.pending.delete(msg.id);
        if (msg.ok) waiter.resolve(msg.result);
        else waiter.reject(new Error(msg.error || 'Erro na ponte nativa Windows'));
      } catch {
        // ignore startup banner noise if any
      }
    });

    child.on('exit', () => {
      this.proc = null;
      for (const [, waiter] of this.pending) {
        waiter.reject(new Error('Ponte Win32/UIA encerrada.'));
      }
      this.pending.clear();
    });

    this.proc = child;
    return child;
  }

  private call<T>(op: string, params: Record<string, unknown> = {}, timeoutMs = 9000): Promise<T> {
    const child = this.ensureBridge();
    const id = ++this.seq;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error(`Timeout Win32/UIA na operação "${op}".`));
        }
      }, timeoutMs);

      this.pending.set(id, {
        resolve: (val) => {
          clearTimeout(timer);
          resolve(val as T);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        }
      });

      child.stdin.write(JSON.stringify({ id, op, params }) + '\n');
    });
  }

  async trackForegroundWindow(): Promise<void> {
    await this.call('track_fg', {}, 2500).catch(() => undefined);
  }

  async triggerNativeVoiceTyping(): Promise<void> {
    await this.call('win_h_voice', {}, 3000);
  }

  observe(includeElements = false, titleHint = ''): Promise<DesktopObservation> {
    return this.call<DesktopObservation>('observe', { includeElements, titleHint });
  }

  resolveCommandPoint(
    targetHint: string,
    labelHint = ''
  ): Promise<{ x: number; y: number; matchedLabel: string }> {
    return this.call<{ x: number; y: number; matchedLabel: string }>('resolve_point', {
      targetHint,
      labelHint
    });
  }

  async moveCursor(x: number, y: number): Promise<void> {
    await this.call('move', { x, y });
  }

  mouseClick(
    x: number | undefined,
    y: number | undefined,
    button: 'left' | 'right',
    clicks: 1 | 2,
    labelHint = ''
  ): Promise<{ x: number; y: number; label?: string }> {
    return this.call<{ x: number; y: number; label?: string }>('click', {
      x: x ?? null,
      y: y ?? null,
      button,
      clicks,
      labelHint
    });
  }

  async mouseDrag(x1: number, y1: number, x2: number, y2: number): Promise<void> {
    await this.call('drag', { x1, y1, x2, y2 });
  }

  mouseScroll(
    direction: 'up' | 'down' | 'left' | 'right',
    amount: number
  ): Promise<{ x?: number; y?: number }> {
    return this.call<{ x?: number; y?: number }>('scroll', { direction, amount });
  }

  typeUnicodeText(text: string): Promise<{ x?: number; y?: number }> {
    return this.call<{ x?: number; y?: number }>('type', { text }, 15000);
  }

  pressKeyChord(chord: string): Promise<string> {
    return this.call<string>('press', { chord });
  }

  focusWindow(titleQuery: string): Promise<string> {
    return this.call<string>('focus', { titleQuery });
  }

  openTarget(target: string): Promise<string> {
    return this.call<string>('open', { target }, 12000);
  }

  backgroundAct(targetTitle: string, cmd: FreefallCommand): Promise<string> {
    return this.call<string>('background_act', {
      targetTitle,
      verb: cmd.verb,
      x: cmd.x ?? null,
      y: cmd.y ?? null,
      direction: cmd.direction ?? 'down',
      amount: cmd.amount ?? 5,
      text: cmd.text ?? '',
      label: cmd.label ?? ''
    });
  }

  async releaseAllModifiers(): Promise<void> {
    await this.call('release_modifiers').catch(() => undefined);
  }

  dispose(): void {
    if (this.proc && !this.proc.killed) {
      this.proc.kill();
      this.proc = null;
    }
  }
}

// Preserve alias compatibility
export { RealWin32UiaDriver as RealWin32PythonDriver };

export interface StepExecutionResult {
  stepIndex: number;
  command: string;
  outcome: string;
}

export interface BatchExecutionReport {
  mode: FreefallMode;
  abortedByUser: boolean;
  abortReason?: string;
  stepsExecuted: StepExecutionResult[];
}

const HUMAN_MOUSE_DRIFT_PX = 28;

export class FreefallWindowsExecutor {
  private emergencyStopRequested = false;
  private lastEscTimestampMs = 0;

  constructor(
    private readonly driver: OsAutomationDriver,
    private readonly onOverlayCue?: (cue: OverlayCueDto) => void,
    private readonly beforeDriveStep?: () => Promise<void> | void
  ) {}

  triggerEmergencyStop(): void {
    this.emergencyStopRequested = true;
    this.driver.releaseAllModifiers().catch(() => undefined);
    this.onOverlayCue?.({
      mode: 'drive',
      companionState: 'paused',
      statusText: 'Parada imediata acionada (Esc)',
      durationMs: 1800
    });
  }

  registerEscKeyPress(): boolean {
    const now = Date.now();
    const isDoubleEsc = now - this.lastEscTimestampMs <= 1000;
    this.lastEscTimestampMs = now;
    this.triggerEmergencyStop();
    return isDoubleEsc;
  }

  observeDesktop(includeElements = false, titleHint = ''): Promise<DesktopObservation> {
    return this.driver.observe(includeElements, titleHint);
  }

  private async resolvePreviewCoordinates(
    cmd: FreefallCommand,
    obs: DesktopObservation,
    targetWindowHint: string
  ): Promise<{ x: number; y: number; resolvedLabel: string }> {
    if (typeof cmd.x === 'number' && typeof cmd.y === 'number') {
      return { x: cmd.x, y: cmd.y, resolvedLabel: cmd.label || formatFreefallCommand(cmd) };
    }
    if (this.driver.resolveCommandPoint) {
      const pt = await this.driver
        .resolveCommandPoint(targetWindowHint || obs.activeTitle, cmd.label || '')
        .catch(() => null);
      if (pt) {
        return { x: pt.x, y: pt.y, resolvedLabel: pt.matchedLabel || cmd.label || cmd.verb };
      }
    }
    if (obs.activeRect && obs.activeRect.right > obs.activeRect.left) {
      return {
        x: Math.round((obs.activeRect.left + obs.activeRect.right) / 2),
        y: Math.round((obs.activeRect.top + obs.activeRect.bottom) / 2),
        resolvedLabel: cmd.label || obs.activeTitle || cmd.verb
      };
    }
    return {
      x: obs.cursorX,
      y: obs.cursorY,
      resolvedLabel: cmd.label || formatFreefallCommand(cmd)
    };
  }

  async executeBatch(
    commands: FreefallCommand[],
    mode: FreefallMode,
    targetWindowHint = ''
  ): Promise<BatchExecutionReport> {
    this.emergencyStopRequested = false;
    const stepsExecuted: StepExecutionResult[] = [];
    let expectedCursor: { x: number; y: number } | null = null;

    if (mode === 'drive' && this.beforeDriveStep) {
      await this.beforeDriveStep();
    }

    try {
      for (let i = 0; i < commands.length; i++) {
        const cmd = commands[i];
        const formatted = formatFreefallCommand(cmd);

        if (this.emergencyStopRequested) {
          await this.driver.releaseAllModifiers();
          return {
            mode,
            abortedByUser: true,
            abortReason: 'Interrompido imediatamente por solicitação do usuário (Esc / Parar).',
            stepsExecuted
          };
        }

        const obs = await this.driver.observe(false, targetWindowHint);

        // Mode 1: DRY-RUN — resolves exact UIA/window coordinates and shows pulsing ring on target monitor, ZERO OS input!
        if (mode === 'dry_run') {
          const targetPt = await this.resolvePreviewCoordinates(cmd, obs, targetWindowHint);
          this.onOverlayCue?.({
            mode: 'dry_run',
            companionState: 'working',
            statusText: `[Dry-run] Simulado em "${obs.activeTitle || 'Tela'}": ${formatted}`,
            x: targetPt.x,
            y: targetPt.y,
            x2: cmd.x2,
            y2: cmd.y2,
            label: `[Dry-run] ${targetPt.resolvedLabel}`,
            durationMs: 3200
          });
          stepsExecuted.push({
            stepIndex: i + 1,
            command: formatted,
            outcome: `Simulado no overlay em (${targetPt.x}, ${targetPt.y}) sobre "${obs.activeTitle || 'Área de Trabalho'}" (0 eventos enviados ao Windows)`
          });
          continue;
        }

        // Mode 4: GUIDE — visual tutorial arrow/ring on exact UIA control or target window, ZERO OS input!
        if (mode === 'guide') {
          const targetPt = await this.resolvePreviewCoordinates(cmd, obs, targetWindowHint);
          this.onOverlayCue?.({
            mode: 'guide',
            companionState: 'done',
            statusText: `[Guia Visual] ${cmd.label || targetPt.resolvedLabel}`,
            x: targetPt.x,
            y: targetPt.y,
            label: cmd.label || targetPt.resolvedLabel,
            durationMs: 5200
          });
          stepsExecuted.push({
            stepIndex: i + 1,
            command: formatted,
            outcome: `Indicador visual exibido em (${targetPt.x}, ${targetPt.y}) — "${cmd.label || targetPt.resolvedLabel}" (zero cliques)`
          });
          continue;
        }

        // Check physical Esc & Human Takeover before acting in Drive/Background
        if (obs.escapePressed || this.emergencyStopRequested) {
          await this.driver.releaseAllModifiers();
          return {
            mode,
            abortedByUser: true,
            abortReason: 'Tecla Esc detectada — execução interrompida e teclas liberadas.',
            stepsExecuted
          };
        }

        if (mode === 'drive' && expectedCursor !== null) {
          const dx = Math.abs(obs.cursorX - expectedCursor.x);
          const dy = Math.abs(obs.cursorY - expectedCursor.y);
          if (dx > HUMAN_MOUSE_DRIFT_PX || dy > HUMAN_MOUSE_DRIFT_PX) {
            await this.driver.releaseAllModifiers();
            this.onOverlayCue?.({
              mode: 'drive',
              companionState: 'paused',
              statusText: 'Pausado: você assumiu o mouse (Human Takeover)',
              durationMs: 2600
            });
            return {
              mode,
              abortedByUser: true,
              abortReason:
                'Pausado automaticamente (Human Takeover): você moveu o mouse físico durante a automação.',
              stepsExecuted
            };
          }
        }

        // Mode 2: BACKGROUND — UIAutomation Invoke/Select + Child HWND PostMessage without moving physical mouse!
        if (mode === 'background') {
          if (cmd.verb === 'wait') {
            await new Promise((r) => setTimeout(r, cmd.amount ?? 250));
            stepsExecuted.push({ stepIndex: i + 1, command: formatted, outcome: 'Aguardou' });
            continue;
          }
          if (cmd.verb === 'open' && cmd.text) {
            const msg = await this.driver.openTarget(cmd.text);
            stepsExecuted.push({ stepIndex: i + 1, command: formatted, outcome: msg });
            continue;
          }
          if (cmd.verb === 'focus' && cmd.text) {
            const title = await this.driver.focusWindow(cmd.text);
            stepsExecuted.push({
              stepIndex: i + 1,
              command: formatted,
              outcome: `Janela localizada: ${title}`
            });
            continue;
          }

          const previewPt = await this.resolvePreviewCoordinates(cmd, obs, targetWindowHint);
          this.onOverlayCue?.({
            mode: 'background',
            companionState: 'working',
            statusText: `[Background] ${formatted}`,
            x: previewPt.x,
            y: previewPt.y,
            label: `[Bg] ${previewPt.resolvedLabel}`,
            durationMs: 2000
          });
          const bgMsg = await this.driver.backgroundAct(
            targetWindowHint || obs.activeTitle,
            cmd
          );
          stepsExecuted.push({ stepIndex: i + 1, command: formatted, outcome: bgMsg });
          continue;
        }

        // Mode 3: DRIVE — real physical OS cursor & keyboard with target-window auto-refocus
        switch (cmd.verb) {
          case 'move': {
            const tx = cmd.x ?? obs.cursorX;
            const ty = cmd.y ?? obs.cursorY;
            this.onOverlayCue?.({
              mode: 'drive',
              companionState: 'working',
              statusText: `[Drive] Movendo para (${tx}, ${ty})`,
              x: tx,
              y: ty,
              label: cmd.label || 'Mover',
              durationMs: 1600
            });
            await this.driver.moveCursor(tx, ty);
            expectedCursor = { x: tx, y: ty };
            stepsExecuted.push({
              stepIndex: i + 1,
              command: formatted,
              outcome: `Cursor movido para (${tx}, ${ty})`
            });
            break;
          }
          case 'click':
          case 'double_click':
          case 'right_click': {
            const button = cmd.verb === 'right_click' ? 'right' : 'left';
            const clicks = cmd.verb === 'double_click' ? 2 : 1;
            const pos = await this.driver.mouseClick(cmd.x, cmd.y, button, clicks, cmd.label);
            this.onOverlayCue?.({
              mode: 'drive',
              companionState: 'working',
              statusText: `[Drive] Clique em ${pos.label || `(${pos.x}, ${pos.y})`}`,
              x: pos.x,
              y: pos.y,
              label: pos.label || cmd.verb,
              durationMs: 1800
            });
            expectedCursor = { x: pos.x, y: pos.y };
            stepsExecuted.push({
              stepIndex: i + 1,
              command: formatted,
              outcome: `Clique (${cmd.verb}) executado em (${pos.x}, ${pos.y})${
                pos.label ? ` — "${pos.label}"` : ''
              }`
            });
            break;
          }
          case 'drag': {
            const x1 = cmd.x ?? obs.cursorX;
            const y1 = cmd.y ?? obs.cursorY;
            const x2 = cmd.x2 ?? x1;
            const y2 = cmd.y2 ?? y1;
            this.onOverlayCue?.({
              mode: 'drive',
              companionState: 'working',
              statusText: `[Drive] Arrastando (${x1},${y1}) → (${x2},${y2})`,
              x: x1,
              y: y1,
              x2,
              y2,
              label: cmd.label || 'Arrastar',
              durationMs: 1800
            });
            await this.driver.mouseDrag(x1, y1, x2, y2);
            expectedCursor = { x: x2, y: y2 };
            stepsExecuted.push({
              stepIndex: i + 1,
              command: formatted,
              outcome: `Arrasto concluído de (${x1}, ${y1}) até (${x2}, ${y2})`
            });
            break;
          }
          case 'scroll': {
            const scPos = await this.driver.mouseScroll(cmd.direction ?? 'down', cmd.amount ?? 5);
            const sx = scPos && typeof scPos.x === 'number' ? scPos.x : obs.cursorX;
            const sy = scPos && typeof scPos.y === 'number' ? scPos.y : obs.cursorY;
            this.onOverlayCue?.({
              mode: 'drive',
              companionState: 'working',
              statusText: `[Drive] Rolando "${obs.activeTitle}" (${cmd.direction ?? 'down'})`,
              x: sx,
              y: sy,
              label: `Scroll ${cmd.direction ?? 'down'}`,
              durationMs: 1600
            });
            expectedCursor = { x: sx, y: sy };
            stepsExecuted.push({
              stepIndex: i + 1,
              command: formatted,
              outcome: `Rolagem ${cmd.direction ?? 'down'} (${cmd.amount ?? 5} passos) aplicada na janela "${obs.activeTitle}"`
            });
            break;
          }
          case 'type': {
            const tyPos = await this.driver.typeUnicodeText(cmd.text ?? '');
            const tx = tyPos && typeof tyPos.x === 'number' ? tyPos.x : obs.cursorX;
            const ty = tyPos && typeof tyPos.y === 'number' ? tyPos.y : obs.cursorY;
            this.onOverlayCue?.({
              mode: 'drive',
              companionState: 'working',
              statusText: `[Drive] Digitando em "${obs.activeTitle}"`,
              x: tx,
              y: ty,
              label: 'Digitando...',
              durationMs: 1600
            });
            const afterObs = await this.driver.observe(false, targetWindowHint);
            expectedCursor = { x: afterObs.cursorX, y: afterObs.cursorY };
            stepsExecuted.push({
              stepIndex: i + 1,
              command: formatted,
              outcome: `Texto digitado (${(cmd.text ?? '').length} caracteres) na janela "${afterObs.activeTitle}"`
            });
            break;
          }
          case 'press': {
            const pressOutcome = await this.driver.pressKeyChord(cmd.text ?? '');
            const targetPt = await this.resolvePreviewCoordinates(cmd, obs, targetWindowHint);
            this.onOverlayCue?.({
              mode: 'drive',
              companionState: 'working',
              statusText: `[Drive] Atalho ${cmd.text} em "${obs.activeTitle}"`,
              x: targetPt.x,
              y: targetPt.y,
              label: cmd.text,
              durationMs: 1500
            });
            stepsExecuted.push({
              stepIndex: i + 1,
              command: formatted,
              outcome: typeof pressOutcome === 'string' ? pressOutcome : `Atalho pressionado: ${cmd.text}`
            });
            break;
          }
          case 'focus': {
            const title = await this.driver.focusWindow(cmd.text ?? '');
            stepsExecuted.push({
              stepIndex: i + 1,
              command: formatted,
              outcome: `Janela trazida ao foco: ${title}`
            });
            break;
          }
          case 'open': {
            const msg = await this.driver.openTarget(cmd.text ?? '');
            const afterOpen = await this.driver.observe(false);
            expectedCursor = { x: afterOpen.cursorX, y: afterOpen.cursorY };
            stepsExecuted.push({
              stepIndex: i + 1,
              command: formatted,
              outcome: msg
            });
            break;
          }
          case 'wait': {
            const totalWait = cmd.amount ?? 250;
            const chunk = 60;
            for (let elapsed = 0; elapsed < totalWait; elapsed += chunk) {
              if (this.emergencyStopRequested) break;
              await new Promise((r) => setTimeout(r, Math.min(chunk, totalWait - elapsed)));
            }
            stepsExecuted.push({
              stepIndex: i + 1,
              command: formatted,
              outcome: `Aguardou ${totalWait}ms`
            });
            break;
          }
          case 'point': {
            const targetPt = await this.resolvePreviewCoordinates(cmd, obs, targetWindowHint);
            this.onOverlayCue?.({
              mode: 'guide',
              companionState: 'done',
              statusText: cmd.label || 'Ponto indicado',
              x: targetPt.x,
              y: targetPt.y,
              label: cmd.label || targetPt.resolvedLabel,
              durationMs: 4000
            });
            stepsExecuted.push({
              stepIndex: i + 1,
              command: formatted,
              outcome: `Ponto destacado na tela em (${targetPt.x}, ${targetPt.y})`
            });
            break;
          }
        }
      }

      return {
        mode,
        abortedByUser: false,
        stepsExecuted
      };
    } finally {
      if (mode === 'drive') {
        await this.driver.releaseAllModifiers();
      }
    }
  }
}
