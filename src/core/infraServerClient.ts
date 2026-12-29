import {
  InfraServerConfigDto,
  InfraServerHealthResultDto,
  QueryResultCardDto,
  SkillName
} from '../shared/types';
import { ActionJournal } from './journal';

export interface CentralDispatchRequest {
  traceId: string;
  operatorEmail: string;
  domain: string;
  prompt: string;
  history: Array<{ role: 'user' | 'model'; text: string }>;
}

export interface CentralDispatchResponse {
  assistantReply: string;
  agentName?: string;
  queryCards: QueryResultCardDto[];
  /**
   * Optional local skill or Freefall screen intents delegated back by the central IT Infra server.
   * CRITICAL INVARIANT: These NEVER execute blindly — they are routed through local PolicyKernel + SafetyGate!
   */
  delegatedLocalIntents: Array<{
    skillName: SkillName;
    params: Record<string, unknown>;
  }>;
}

function joinUrl(baseUrl: string, routePath: string): string {
  const cleanBase = baseUrl.trim().replace(/\/+$/, '');
  const cleanPath = routePath.startsWith('/') ? routePath : `/${routePath}`;
  return `${cleanBase}${cleanPath}`;
}

export function validateInfraServerUrl(rawBaseUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawBaseUrl.trim());
  } catch {
    throw new Error(
      `URL do Servidor TI Infra inválida: "${rawBaseUrl}". Exemplo: https://agentes-ti.empresa.com.br ou http://10.0.0.20:8000`
    );
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Protocolo do servidor deve ser https:// ou http:// (rede interna/VPN).');
  }
  return parsed;
}

/**
 * HTTP/REST Client for Diefra's Central IT Infrastructure Agents Server.
 * Authenticates using Bearer or API-Key decrypted in-memory from Windows DPAPI,
 * never logs raw tokens, and routes any delegated local actions back through PolicyKernel.
 */
export class InfraServerClient {
  constructor(
    private readonly getServerConfig: () => InfraServerConfigDto,
    private readonly getDecryptedToken: () => string,
    private readonly journal: ActionJournal
  ) {}

  private buildHeaders(cfg: InfraServerConfigDto, traceId?: string): Record<string, string> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-Diefra-Station-Id': cfg.stationId || 'estacao-ti',
      'X-Client-Version': 'DiefraBot/1.2'
    };
    if (traceId) {
      headers['X-Trace-Id'] = traceId;
    }

    const secretToken = this.getDecryptedToken();
    if (secretToken) {
      if (cfg.authScheme === 'Bearer') {
        const headerName = cfg.authHeaderName?.trim() || 'Authorization';
        headers[headerName] = secretToken.startsWith('Bearer ')
          ? secretToken
          : `Bearer ${secretToken}`;
      } else {
        const headerName = cfg.authHeaderName?.trim() || 'X-API-Key';
        headers[headerName] = secretToken;
      }
    }
    return headers;
  }

  async checkHealth(overrideCfg?: Partial<InfraServerConfigDto>): Promise<InfraServerHealthResultDto> {
    const cfg: InfraServerConfigDto = {
      ...this.getServerConfig(),
      ...(overrideCfg ?? {})
    };
    if (!cfg.baseUrl.trim()) {
      return {
        ok: false,
        statusCode: 0,
        latencyMs: 0,
        endpoint: '',
        message: 'Informe a URL Base do Servidor da TI Infra antes de testar.',
        detectedAgents: []
      };
    }

    validateInfraServerUrl(cfg.baseUrl);
    const endpoint = joinUrl(cfg.baseUrl, cfg.healthPath || '/health');
    const t0 = performance.now();

    try {
      const secret = this.getDecryptedToken();
      const res = await fetch(endpoint, {
        method: 'GET',
        headers: this.buildHeaders(cfg),
        signal: AbortSignal.timeout(Math.min(10000, cfg.timeoutMs || 10000))
      });
      const latencyMs = Math.round(performance.now() - t0);

      let body: Record<string, unknown> = {};
      try {
        body = (await res.json()) as Record<string, unknown>;
      } catch {
        // Plain-text OK health endpoints are also supported
      }

      const detectedAgents = Array.isArray(body.agents)
        ? body.agents.map((a) =>
            typeof a === 'string'
              ? a
              : String((a as Record<string, unknown>)?.name ?? 'agent')
          )
        : [];

      this.journal.appendLog(
        'infra_server_health',
        { endpoint, statusCode: res.status, ok: res.ok, latencyMs, detectedAgents },
        secret ? [secret] : []
      );

      if (!res.ok) {
        return {
          ok: false,
          statusCode: res.status,
          latencyMs,
          endpoint,
          message: `Servidor respondeu HTTP ${res.status} (${latencyMs}ms). Verifique rota/token.`,
          detectedAgents
        };
      }

      return {
        ok: true,
        statusCode: res.status,
        latencyMs,
        endpoint,
        message: `Conectado com sucesso em ${latencyMs}ms${
          detectedAgents.length > 0 ? ` · ${detectedAgents.length} agente(s) online` : ''
        }.`,
        detectedAgents
      };
    } catch (err) {
      const latencyMs = Math.round(performance.now() - t0);
      const msg = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        statusCode: 0,
        latencyMs,
        endpoint,
        message: `Falha ao conectar em ${endpoint}: ${msg}`,
        detectedAgents: []
      };
    }
  }

  isActiveForRouting(): boolean {
    const cfg = this.getServerConfig();
    return Boolean(cfg.enabled && cfg.forwardChatToServer && cfg.baseUrl.trim());
  }

  async dispatchTurn(req: CentralDispatchRequest): Promise<CentralDispatchResponse> {
    const cfg = this.getServerConfig();
    validateInfraServerUrl(cfg.baseUrl);
    const endpoint = joinUrl(cfg.baseUrl, cfg.dispatchPath || '/api/v1/agents/dispatch');
    const secret = this.getDecryptedToken();

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: this.buildHeaders(cfg, req.traceId),
      body: JSON.stringify({
        traceId: req.traceId,
        stationId: cfg.stationId,
        operatorEmail: req.operatorEmail,
        domain: req.domain,
        prompt: req.prompt,
        history: req.history
      }),
      signal: AbortSignal.timeout(cfg.timeoutMs || 15000)
    });

    if (!res.ok) {
      throw new Error(`Servidor Central TI Infra retornou HTTP ${res.status} em ${cfg.dispatchPath}.`);
    }

    const raw = (await res.json()) as Record<string, unknown>;
    const agentName = typeof raw.agentName === 'string' ? raw.agentName : typeof raw.agent === 'string' ? raw.agent : undefined;
    const replyText = String(
      raw.assistantReply ?? raw.reply ?? raw.output ?? raw.message ?? ''
    ).trim();

    const queryCards: QueryResultCardDto[] = Array.isArray(raw.queryCards)
      ? (raw.queryCards as QueryResultCardDto[])
      : [];

    const delegatedLocalIntents: CentralDispatchResponse['delegatedLocalIntents'] = [];
    if (Array.isArray(raw.intents)) {
      for (const item of raw.intents as Array<Record<string, unknown>>) {
        if (typeof item?.skillName === 'string') {
          delegatedLocalIntents.push({
            skillName: item.skillName as SkillName,
            params: (item.params as Record<string, unknown>) ?? {}
          });
        }
      }
    }
    if (Array.isArray(raw.freefallCommands) && raw.freefallCommands.length > 0) {
      delegatedLocalIntents.push({
        skillName: 'screen_freefall',
        params: {
          utterance: (raw.freefallCommands as string[]).join('\n')
        }
      });
    }

    this.journal.appendLog(
      'infra_server_dispatch',
      {
        traceId: req.traceId,
        endpoint,
        agentName: agentName ?? 'orchestrator',
        delegatedCount: delegatedLocalIntents.length
      },
      secret ? [secret] : []
    );

    return {
      assistantReply: agentName ? `[${agentName}] ${replyText}` : replyText,
      agentName,
      queryCards,
      delegatedLocalIntents
    };
  }
}
