import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { getDefaultConfig } from '../core/config';
import { HomologacaoWorkspaceGateway } from '../core/googleClients';
import { ActionJournal } from '../core/journal';
import {
  extractRoomMentionCommand,
  OfficeHubClient,
  subZoneToWireZone,
  WebSocketAdapter
} from '../core/officeHubClient';
import { OrchestratorRouter } from '../core/orchestrator';
import { PolicyKernel } from '../core/policyKernel';
import { DrivesWorker } from '../core/skills/drivesSkill';
import { FluigCrmWorker } from '../core/skills/fluigCrmSkill';
import { resolveConfiguredHeroSpec } from '../renderer/isometricOffice3d';

class FakeWebSocket implements WebSocketAdapter {
  public readyState = 0;
  public sentFrames: Record<string, unknown>[] = [];
  private listeners: Record<string, Array<(ev: Record<string, unknown>) => void>> = {
    open: [],
    message: [],
    close: [],
    error: []
  };

  constructor(public readonly url: string) {}

  send(data: string): void {
    this.sentFrames.push(JSON.parse(data) as Record<string, unknown>);
  }

  close(): void {
    this.readyState = 3;
    this.emit('close', { code: 1000 });
  }

  addEventListener(
    type: 'open' | 'message' | 'close' | 'error',
    listener: (ev: Record<string, unknown>) => void
  ): void {
    this.listeners[type].push(listener);
  }

  emit(type: 'open' | 'message' | 'close' | 'error', ev: Record<string, unknown> = {}): void {
    if (type === 'open') this.readyState = 1;
    for (const fn of this.listeners[type]) {
      fn(ev);
    }
  }
}

describe('OfficeHubClient, 8-Environment Telemetry & Account Transparency', () => {
  it('maps all 8 architectural sub-environments (including Sala Fluig & Sala Google) cleanly onto server.mjs wire zones', () => {
    expect(subZoneToWireZone('bancada')).toBe('desk');
    expect(subZoneToWireZone('fluig')).toBe('desk');
    expect(subZoneToWireZone('google')).toBe('desk');
    expect(subZoneToWireZone('noc')).toBe('desk');
    expect(subZoneToWireZone('warroom')).toBe('warroom');
    expect(subZoneToWireZone('proxmox')).toBe('rack');
    expect(subZoneToWireZone('lab')).toBe('rack');
    expect(subZoneToWireZone('lounge')).toBe('lounge');
  });

  it('authenticates via hello, syncs office:state, sends subZone telemetry, and prevents self-reply loops', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-hub-test-'));
    const journal = new ActionJournal(tmpDir);
    const cfg = getDefaultConfig();
    cfg.officeHub.wsUrl = 'ws://127.0.0.1:4800';
    cfg.officeHub.memberId = 'analista.ti';

    let activeSocket: FakeWebSocket | null = null;
    const client = new OfficeHubClient(
      () => cfg.officeHub,
      () => cfg.widget,
      () => 'test-room-token',
      () => false,
      journal,
      (url) => {
        activeSocket = new FakeWebSocket(url);
        return activeSocket;
      }
    );

    const mentionsReceived: string[] = [];
    client.setMentionHandler(async (_msg, cmd) => {
      mentionsReceived.push(cmd);
    });

    client.start();
    expect(activeSocket).not.toBeNull();
    expect(activeSocket!.url).toBe('ws://127.0.0.1:4800/');

    activeSocket!.emit('open');
    expect(activeSocket!.sentFrames[0]).toMatchObject({
      type: 'hello',
      token: 'test-room-token',
      member: {
        id: 'analista.ti',
        role: 'infra',
        zone: 'desk'
      }
    });

    activeSocket!.emit('message', {
      data: JSON.stringify({
        type: 'office:state',
        members: [
          {
            id: 'colega.ti',
            displayName: 'Colega TI',
            role: 'infra',
            mascot: { color: '#38BDF8' },
            mood: 'working',
            zone: 'rack',
            activityText: 'Atualizando servidor',
            online: true,
            lastSeen: Date.now()
          }
        ],
        messages: [
          {
            id: 'old-1',
            fromId: 'colega.ti',
            fromName: 'Colega TI',
            fromRole: 'infra',
            text: '@analista oi antigo',
            timestamp: Date.now() - 60000,
            kind: 'chat'
          }
        ]
      })
    });
    expect(mentionsReceived).toHaveLength(0);
    expect(client.getState().onlineCount).toBe(1);

    client.updatePresence({
      subZone: 'lab',
      mood: 'working',
      activityText: 'Bancada Lab: conferindo licenças'
    });
    expect(activeSocket!.sentFrames[1]).toMatchObject({
      type: 'presence:update',
      zone: 'rack',
      mood: 'working',
      activityText: 'Bancada Lab: conferindo licenças',
      mascot: { subZone: 'lab' }
    });

    activeSocket!.emit('message', {
      data: JSON.stringify({
        type: 'office:state',
        members: client.getState().members,
        messages: [
          ...client.getState().messages,
          {
            id: 'new-2',
            fromId: 'colega.ti',
            fromName: 'Colega TI',
            fromRole: 'infra',
            text: '@analista qual status?',
            timestamp: Date.now(),
            kind: 'chat'
          }
        ]
      })
    });
    expect(mentionsReceived).toEqual(['qual status?']);

    expect(
      extractRoomMentionCommand('[DiefraHero] @analista teste', 'analista.ti', 'DiefraHero')
    ).toBeNull();

    client.updateAccountTelemetry({
      fluigAuthenticated: true,
      fluigUser: 'analista.ti',
      googleAuthenticated: true,
      googleEmail: 'analista.ti@empresa.com.br',
      fluigToClassify: 2,
      fluigInAttendance: 1,
      fluigPaused: 3,
      googlePendingReplies: 4
    });
    const lastFrame = activeSocket!.sentFrames[activeSocket!.sentFrames.length - 1];
    expect(lastFrame).toMatchObject({
      type: 'presence:update',
      mascot: {
        accounts: {
          fluig: { authenticated: true, user: 'analista.ti' },
          google: { authenticated: true, email: 'analista.ti@empresa.com.br' }
        },
        crmSummary: {
          fluigToClassify: 2,
          fluigInAttendance: 1,
          fluigPaused: 3,
          googlePendingReplies: 4
        }
      }
    });

    client.dispose();
  });

  it('resolves exact configured 3D hero models, equipment, armorTint and auraColor (for both DiefraHero and AGY Dot)', () => {
    const heroSpec = resolveConfiguredHeroSpec({
      id: 'analista.ti',
      displayName: 'Analista TI',
      role: 'infra',
      zone: 'desk',
      mood: 'idle',
      activityText: 'Disponível',
      online: true,
      lastSeen: Date.now(),
      mascot: {
        agentType: 'diefra-hero-3d',
        agentName: 'Sentinela',
        heroClass: 'guardian_tech',
        weaponStyle: 'heavy',
        offhandStyle: 'none',
        showHeadgear: false,
        showCape: true,
        armorTint: '#EF4444',
        auraColor: '#F59E0B'
      }
    });
    expect(heroSpec).toEqual({
      heroClass: 'guardian_tech',
      weaponStyle: 'heavy',
      offhandStyle: 'none',
      showHeadgear: false,
      showCape: true,
      armorTint: '#EF4444',
      auraColor: '#F59E0B',
      companionName: 'Sentinela'
    });

    const peerSpec = resolveConfiguredHeroSpec({
      id: 'dot-peer01',
      displayName: 'Colega Infra',
      role: 'infra',
      zone: 'warroom',
      mood: 'working',
      activityText: 'Em projeto',
      online: true,
      lastSeen: Date.now(),
      mascot: {
        name: 'Root',
        color: '#9b51e0',
        shape: 'rpg-alchemist',
        accessory: 'none'
      }
    });
    expect(peerSpec.heroClass).toBe('mage');
    expect(peerSpec.weaponStyle).toBe('alt');
    expect(peerSpec.armorTint).toBe('#9b51e0');
    expect(peerSpec.auraColor).toBe('#9b51e0');
    expect(peerSpec.companionName).toBe('Root');
  });

  it('enforces sovereign local approval on room @mentions and blocks remote Freefall screen control', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-safety-'));
    const journal = new ActionJournal(tmpDir);
    const cfg = getDefaultConfig();
    const kernel = new PolicyKernel(journal);
    const gw = new HomologacaoWorkspaceGateway();
    kernel.registerWorker(new DrivesWorker(gw, () => cfg));
    kernel.registerWorker(new FluigCrmWorker(() => cfg));

    const router = new OrchestratorRouter(
      kernel,
      () => cfg,
      async () => null
    );

    const blockedScreen = await router.handleOfficeRoomMention(
      'Colega TI',
      'rolar para baixo',
      'analista.ti@empresa.com.br'
    );
    expect(blockedScreen.roomReply).toContain('só pode ser acionado localmente pelo operador');

    const delegated = await router.handleOfficeRoomMention(
      'Colega TI',
      'liberar drive 210217701 DE-OBRA EXEMPLO para colaborador@empresa.com.br',
      'analista.ti@empresa.com.br'
    );
    expect(delegated.localDelegatedTurn).toBeDefined();
    expect(delegated.localDelegatedTurn!.turn.actionPreviews).toHaveLength(1);
    expect(delegated.roomReply).toContain('aguardando aprovação');
  });
});
