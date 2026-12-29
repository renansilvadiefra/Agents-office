import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ConfigManager } from '../core/config';
import { AppNotesManager } from '../core/freefall/appNotes';
import {
  DesktopObservation,
  FreefallWindowsExecutor,
  OsAutomationDriver
} from '../core/freefall/windowsExecutor';
import { InfraServerClient } from '../core/infraServerClient';
import { ActionJournal } from '../core/journal';
import { OAuthDpapiVault } from '../core/oauthDpapi';
import { OrchestratorRouter } from '../core/orchestrator';
import { PolicyKernel } from '../core/policyKernel';
import { ScreenFreefallWorker } from '../core/skills/screenFreefallSkill';
import { getReactiveMascotSvg, MascotReactionState } from '../renderer/mascotSvg';
import { AvatarPreset } from '../shared/types';

function createStubDriver(): OsAutomationDriver {
  return {
    async observe(): Promise<DesktopObservation> {
      return {
        cursorX: 300,
        cursorY: 300,
        screenWidth: 1920,
        screenHeight: 1080,
        activeHwnd: 1,
        activeTitle: 'Explorador de Arquivos',
        escapePressed: false,
        windows: []
      };
    },
    async moveCursor() {},
    async mouseClick(x = 300, y = 300) {
      return { x, y };
    },
    async mouseDrag() {},
    async mouseScroll() {},
    async typeUnicodeText() {},
    async pressKeyChord() {},
    async focusWindow(q) {
      return q;
    },
    async openTarget(t) {
      return t;
    },
    async backgroundAct(_t, c) {
      return c.verb;
    },
    async releaseAllModifiers() {},
    dispose() {}
  };
}

describe('Diefra Tech Reactive 2D Mascot & Central IT Infra Server Integration', () => {
  let tmpDir: string;
  let journal: ActionJournal;
  let mockServer: http.Server | null = null;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'diefra-srv-test-'));
    journal = new ActionJournal(tmpDir);
  });

  afterEach(async () => {
    if (mockServer) {
      await new Promise<void>((r) => mockServer!.close(() => r()));
      mockServer = null;
    }
    journal.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('1. Renders reactive 2D SVG mascots across all 4 presets and all 5 operational states', () => {
    const presets: AvatarPreset[] = ['bot', 'cat', 'owl', 'orb'];
    const states: MascotReactionState[] = ['idle', 'listening', 'thinking', 'working', 'alert'];

    for (const preset of presets) {
      for (const state of states) {
        const svg = getReactiveMascotSvg(preset, '#BAD405', state, 42);
        expect(svg).toContain('<svg');
        expect(svg).toContain(`state-${state}`);
      }
    }
  });

  it('2. Stores Central IT Infra Server token encrypted in DPAPI (never in config.v1.json) and routes safely with local Safety Gate enforced', async () => {
    const cfgMgr = new ConfigManager(tmpDir);
    const vault = new OAuthDpapiVault(
      {
        isEncryptionAvailable: () => true,
        encryptString: (plain) => Buffer.from(`ENC:${plain}`, 'utf8'),
        decryptString: (buf) => buf.toString('utf8').replace(/^ENC:/, '')
      },
      tmpDir
    );

    const secretToken = 'diefra-secret-bearer-998877';
    vault.saveInfraServerToken(secretToken);
    expect(vault.hasInfraServerToken()).toBe(true);
    expect(vault.loadInfraServerToken()).toBe(secretToken);

    // Spin up a mock Central IT Infra Agents Server
    let receivedAuthHeader = '';
    let receivedStationHeader = '';

    mockServer = http.createServer((req, res) => {
      receivedAuthHeader = String(req.headers.authorization ?? '');
      receivedStationHeader = String(req.headers['x-diefra-station-id'] ?? '');

      if (req.url === '/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'ok', agents: ['noc-router', 'ad-sync', 'fluig-bot'] }));
        return;
      }

      if (req.url === '/api/v1/agents/dispatch' && req.method === 'POST') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        // Simulate remote agent trying to delegate a destructive local file deletion command!
        res.end(
          JSON.stringify({
            agentName: 'agente-central-ti',
            assistantReply: 'Plano recebido do servidor central.',
            freefallCommands: ['click 420 260 "Excluir arquivo antigo.xlsx"']
          })
        );
        return;
      }

      res.writeHead(404);
      res.end();
    });

    const port = await new Promise<number>((resolve) => {
      mockServer!.listen(0, '127.0.0.1', () => {
        const addr = mockServer!.address();
        resolve(typeof addr === 'object' && addr ? addr.port : 0);
      });
    });

    cfgMgr.updateInfraServerConfig({
      enabled: true,
      baseUrl: `http://127.0.0.1:${port}`,
      stationId: 'ti-infra-estacao-pc'
    });

    // Ensure raw token is NOT in config.v1.json!
    const rawConfigDisk = fs.readFileSync(cfgMgr.getPath(), 'utf8');
    expect(rawConfigDisk).not.toContain(secretToken);

    const infraClient = new InfraServerClient(
      () => cfgMgr.get().infraServer,
      () => vault.loadInfraServerToken(),
      journal
    );

    const health = await infraClient.checkHealth();
    expect(health.ok).toBe(true);
    expect(health.detectedAgents).toEqual(['noc-router', 'ad-sync', 'fluig-bot']);
    expect(receivedAuthHeader).toBe(`Bearer ${secretToken}`);
    expect(receivedStationHeader).toBe('ti-infra-estacao-pc');

    // Verify full Orchestrator turn: remote server delegates a file deletion command -> LOCAL SafetyGate MUST block and require approval!
    const kernel = new PolicyKernel(journal);
    kernel.registerWorker(
      new ScreenFreefallWorker(
        new FreefallWindowsExecutor(createStubDriver()),
        new AppNotesManager(tmpDir),
        journal,
        () => cfgMgr.get(),
        async () => null,
        async () => null
      )
    );

    const router = new OrchestratorRouter(
      kernel,
      () => cfgMgr.get(),
      async () => null,
      infraClient
    );

    const turn = await router.handleUserTurn(
      'pedir ao agente central para limpar a pasta temporária',
      'analista.ti@empresa.com.br'
    );
    expect(turn.routedViaInfraServer).toBe(true);
    expect(turn.assistantReply).toContain('[agente-central-ti]');
    expect(turn.actionPreviews.length).toBe(1); // Halted at local Safety Gate!
    expect(turn.actionPreviews[0].warnings.join(' ')).toContain('exclusão/remoção');

    // Audit log must redact the secret token
    const rawAuditLog = fs.readFileSync(journal.getLogFilePath(), 'utf8');
    expect(rawAuditLog).not.toContain(secretToken);
  });

  it('3. Persists and reloads full 3D Roblox Avatar Wardrobe customization in config.v1.json', () => {
    const cfgMgr = new ConfigManager(tmpDir);
    const updated = cfgMgr.updateWidgetProfile({
      assistantName: 'HeroiBlox',
      robloxAvatar: {
        skinColor: '#F5CD30',
        shirtColor: '#0D69AC',
        shirtBadge: 'roblox_r',
        pantsColor: '#4B974B',
        hatStyle: 'crown',
        hatColor: '#FACC15',
        faceStyle: 'happy',
        faceAccessory: 'shades',
        backItem: 'jetpack'
      }
    });

    expect(updated.assistantName).toBe('HeroiBlox');
    expect(updated.robloxAvatar?.hatStyle).toBe('crown');
    expect(updated.robloxAvatar?.backItem).toBe('jetpack');

    const reloaded = new ConfigManager(tmpDir).get();
    expect(reloaded.widget.robloxAvatar?.faceAccessory).toBe('shades');
    expect(reloaded.widget.robloxAvatar?.shirtBadge).toBe('roblox_r');
  });

  it('4. Bundles all 5 real rigged 3D Adventure RPG GLB models locally and persists AdventureHeroConfigDto', () => {
    const modelsDir = path.join(process.cwd(), 'src', 'renderer', 'assets', 'models');
    for (const file of [
      'Knight.glb',
      'Mage.glb',
      'Rogue_Hooded.glb',
      'Barbarian.glb',
      'RobotExpressive.glb'
    ]) {
      const full = path.join(modelsDir, file);
      expect(fs.existsSync(full)).toBe(true);
      const fd = fs.openSync(full, 'r');
      const header = Buffer.alloc(4);
      fs.readSync(fd, header, 0, 4, 0);
      fs.closeSync(fd);
      expect(header.toString('ascii')).toBe('glTF');
    }

    const cfgMgr = new ConfigManager(tmpDir);
    cfgMgr.updateWidgetProfile({
      assistantName: 'ArcanistaTech',
      adventureHero: {
        heroClass: 'mage',
        weaponStyle: 'signature',
        offhandStyle: 'signature',
        showHeadgear: true,
        showCape: true,
        armorTint: '#38BDF8',
        auraColor: '#A855F7'
      }
    });

    const reloaded = new ConfigManager(tmpDir).get();
    expect(reloaded.widget.adventureHero?.heroClass).toBe('mage');
    expect(reloaded.widget.adventureHero?.auraColor).toBe('#A855F7');
  });
});
