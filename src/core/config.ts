import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  AdventureHeroConfigDto,
  AppConfigV1,
  InfraServerConfigDto,
  OfficeHubConfigDto,
  RobloxAvatarConfigDto,
  WidgetProfileDto
} from '../shared/types';

export function getDefaultAdventureHero(): AdventureHeroConfigDto {
  return {
    heroClass: 'knight',
    weaponStyle: 'signature',
    offhandStyle: 'signature',
    showHeadgear: true,
    showCape: true,
    armorTint: 'original',
    auraColor: '#38BDF8'
  };
}

export function getDefaultRobloxAvatar(): RobloxAvatarConfigDto {
  return {
    skinColor: '#F5CD30',
    shirtColor: '#0D69AC',
    shirtBadge: 'diefra',
    pantsColor: '#4B974B',
    hatStyle: 'headphones',
    hatColor: '#BAD405',
    faceStyle: 'cool',
    faceAccessory: 'none',
    backItem: 'backpack'
  };
}

export function getDefaultConfig(): AppConfigV1 {
  const defaultHost = os.hostname().toLowerCase().replace(/[^a-z0-9_-]/g, '') || 'estacao-ti';
  return {
    version: 1,
    environment: 'homologacao',
    domain: 'empresa.com.br',
    defaultOnboardingOuPath: '/Colaboradores',
    inactiveOuPath: '/Inativos',
    suspendOnOffboarding: false,
    globalGroupEmail: 'todos@empresa.com.br',
    protectedAccounts: [
      'suporte@empresa.com.br',
      'admin@empresa.com.br'
    ],
    gcp: {
      projectId: 'seu-projeto-gcp',
      location: 'southamerica-east1',
      modelId: 'gemini-2.5-flash',
      oauthClientId: ''
    },
    sheets: {
      invoicesContracts: {
        spreadsheetId: 'CONFIGURE_SPREADSHEET_ID',
        sheetName: 'Contratos_NFs',
        requiredColumns: ['Fornecedor', 'NumeroNF', 'Valor', 'Vencimento', 'CentroCusto'],
        formulaColumns: ['DiasParaVencer', 'StatusCalculado']
      },
      licenses: {
        spreadsheetId: 'CONFIGURE_SPREADSHEET_ID',
        sheetName: 'Licencas_Ativas',
        requiredColumns: ['Software', 'UsuarioEmail', 'Setor', 'DataAtribuicao', 'ChaveOuTipo'],
        formulaColumns: ['SaldoRestante']
      },
      offboardingAudit: {
        spreadsheetId: 'CONFIGURE_SPREADSHEET_ID',
        sheetName: 'Auditoria_Desligamentos',
        requiredColumns: ['DataHora', 'TraceId', 'EmailInativado', 'OuOrigem', 'OuDestino', 'Operador'],
        formulaColumns: []
      }
    },
    routineHubUrl: 'http://127.0.0.1:3847',
    infraServer: {
      enabled: false,
      baseUrl: '',
      dispatchPath: '/api/v1/agents/dispatch',
      healthPath: '/health',
      authScheme: 'Bearer',
      authHeaderName: 'Authorization',
      stationId: `ti-infra-${defaultHost}`,
      timeoutMs: 15000,
      forwardChatToServer: true
    },
    officeHub: {
      enabled: true,
      wsUrl: process.env.OFFICE_HUB_WS_URL || 'ws://127.0.0.1:4800',
      memberId: 'analista.ti',
      displayName: 'Analista TI (DiefraHero)',
      role: 'infra',
      defaultZone: 'desk',
      respondToMentions: true
    },
    widget: {
      assistantName: 'DiefraHero',
      avatarPreset: 'bot',
      accentColor: '#F59E0B',
      hotkey: 'Alt+Space',
      freefallMode: 'drive',
      voiceRepliesEnabled: false,
      robloxAvatar: getDefaultRobloxAvatar(),
      adventureHero: getDefaultAdventureHero()
    }
  };
}

export function validateConfig(cfg: AppConfigV1): void {
  if (!cfg.domain || !cfg.domain.includes('.')) {
    throw new Error('Config inválida: domain obrigatório.');
  }
  if (!cfg.inactiveOuPath.startsWith('/')) {
    throw new Error('Config inválida: inactiveOuPath deve iniciar com "/".');
  }
  if (!cfg.defaultOnboardingOuPath.startsWith('/')) {
    throw new Error('Config inválida: defaultOnboardingOuPath deve iniciar com "/".');
  }
  if (!cfg.globalGroupEmail.endsWith(`@${cfg.domain}`)) {
    throw new Error(
      `Config inválida: globalGroupEmail (${cfg.globalGroupEmail}) não pertence ao domínio ${cfg.domain}.`
    );
  }
}

export class ConfigManager {
  private readonly configPath: string;
  private current: AppConfigV1;

  constructor(baseDir?: string) {
    const appData =
      baseDir ??
      path.join(process.env.APPDATA || path.join(process.cwd(), '.appdata'), 'DiefraAssistant');
    fs.mkdirSync(appData, { recursive: true });
    this.configPath = path.join(appData, 'config.v1.json');
    this.current = this.loadOrInit();
  }

  private loadOrInit(): AppConfigV1 {
    if (!fs.existsSync(this.configPath)) {
      const initial = getDefaultConfig();
      validateConfig(initial);
      fs.writeFileSync(this.configPath, JSON.stringify(initial, null, 2), 'utf8');
      return initial;
    }
    const defaults = getDefaultConfig();
    const raw = JSON.parse(fs.readFileSync(this.configPath, 'utf8')) as Partial<AppConfigV1>;
    const merged: AppConfigV1 = {
      ...defaults,
      ...raw,
      gcp: { ...defaults.gcp, ...(raw.gcp ?? {}) },
      sheets: { ...defaults.sheets, ...(raw.sheets ?? {}) },
      infraServer: { ...defaults.infraServer, ...(raw.infraServer ?? {}) },
      officeHub: { ...defaults.officeHub, ...(raw.officeHub ?? {}) },
      widget: {
        ...defaults.widget,
        ...(raw.widget ?? {}),
        robloxAvatar: {
          ...getDefaultRobloxAvatar(),
          ...(raw.widget?.robloxAvatar ?? {})
        },
        adventureHero: {
          ...getDefaultAdventureHero(),
          ...(raw.widget?.adventureHero ?? {})
        }
      }
    };
    validateConfig(merged);
    return merged;
  }

  get(): AppConfigV1 {
    return this.current;
  }

  getPath(): string {
    return this.configPath;
  }

  updateWidgetProfile(profile: Partial<WidgetProfileDto>): WidgetProfileDto {
    this.current = {
      ...this.current,
      widget: {
        ...this.current.widget,
        ...profile,
        robloxAvatar: profile.robloxAvatar
          ? {
              ...(this.current.widget.robloxAvatar ?? getDefaultRobloxAvatar()),
              ...profile.robloxAvatar
            }
          : this.current.widget.robloxAvatar ?? getDefaultRobloxAvatar(),
        adventureHero: profile.adventureHero
          ? {
              ...(this.current.widget.adventureHero ?? getDefaultAdventureHero()),
              ...profile.adventureHero
            }
          : this.current.widget.adventureHero ?? getDefaultAdventureHero()
      }
    };
    fs.writeFileSync(this.configPath, JSON.stringify(this.current, null, 2), 'utf8');
    return this.current.widget;
  }

  updateInfraServerConfig(patch: Partial<InfraServerConfigDto>): InfraServerConfigDto {
    const next: InfraServerConfigDto = {
      ...this.current.infraServer,
      ...patch
    };
    if (next.baseUrl) {
      next.baseUrl = next.baseUrl.trim().replace(/\/+$/, '');
    }
    if (!next.dispatchPath.startsWith('/')) {
      next.dispatchPath = `/${next.dispatchPath}`;
    }
    if (!next.healthPath.startsWith('/')) {
      next.healthPath = `/${next.healthPath}`;
    }
    next.timeoutMs = Math.min(60000, Math.max(2000, Number(next.timeoutMs) || 15000));

    this.current = {
      ...this.current,
      infraServer: next
    };
    fs.writeFileSync(this.configPath, JSON.stringify(this.current, null, 2), 'utf8');
    return this.current.infraServer;
  }

  updateOfficeHubConfig(patch: Partial<OfficeHubConfigDto>): OfficeHubConfigDto {
    const next: OfficeHubConfigDto = {
      ...this.current.officeHub,
      ...patch
    };
    if (next.wsUrl) {
      next.wsUrl = next.wsUrl.trim().replace(/\/+$/, '');
    }
    next.memberId = (next.memberId || 'analista.ti').trim().slice(0, 80);
    next.displayName = (next.displayName || 'Analista TI (DiefraHero)').trim().slice(0, 40);

    this.current = {
      ...this.current,
      officeHub: next
    };
    fs.writeFileSync(this.configPath, JSON.stringify(this.current, null, 2), 'utf8');
    return this.current.officeHub;
  }
}
