import { AppConfigV1, AuditReceiptDto } from '../../shared/types';
import { GoogleWorkspaceGateway } from '../googleClients';
import { PlanOutcome, SkillWorker } from '../policyKernel';

export interface ObraDriveRequestItem {
  code: string;
  label: string;
}

/**
 * Extracts 9-digit Obra / Shared Drive codes (e.g. "100 2177 210217701 DE-OBRA...")
 * from either multi-line tab-delimited Fluig ticket descriptions OR single-line pasted tables!
 */
export function extractDiefraObraRequests(rawText: string): ObraDriveRequestItem[] {
  if (!rawText) return [];
  const normalized = rawText.replace(/\t+/g, ' ').replace(/\r/g, '\n');
  const seen = new Set<string>();
  const out: ObraDriveRequestItem[] = [];

  const rx =
    /(?:(?:100|200|300|400|500|600|700|800|900)\s+\d{3,5}\s+)?\b(2\d{8})\b(?:\s+([^\n]*?))?(?=(?:\s+(?:100|200|300|400|500|600|700|800|900)\s+\d{3,5}\s+2\d{8}\b)|\s+\b2\d{8}\b|\n|$)/g;

  let m: RegExpExecArray | null;
  while ((m = rx.exec(normalized)) !== null) {
    const code = m[1].trim();
    const label = (m[2] ?? '').replace(/\s+/g, ' ').trim();
    if (!seen.has(code)) {
      seen.add(code);
      out.push({ code, label: label || `Obra ${code}` });
    }
  }
  return out;
}

export class DrivesWorker implements SkillWorker {
  readonly name = 'drives' as const;

  constructor(
    private readonly gateway: GoogleWorkspaceGateway,
    private readonly getConfig: () => AppConfigV1
  ) {}

  async plan(params: Record<string, unknown>): Promise<PlanOutcome> {
    const action = String(params.action ?? 'list').toLowerCase();

    if (action === 'parse_obras') {
      const items = Array.isArray(params.obraItems)
        ? (params.obraItems as ObraDriveRequestItem[])
        : extractDiefraObraRequests(String(params.rawText ?? ''));

      return {
        kind: 'query',
        reply:
          `Identifiquei ${items.length} código(s) de pastas/obras Diefra na lista enviada e já guardei na memória da conversa.\n` +
          `Para liberar todas de uma vez, diga apenas o e-mail do solicitante (ex.: "liberar para solicitante@empresa.com.br") ou informe um número de chamado do Fluig.`,
        card: {
          skillName: 'drives',
          title: `Obras / Drives Identificados na Mensagem (${items.length})`,
          summaryMetrics: [
            { label: 'Total de Obras', value: String(items.length) },
            { label: 'Primeira Obra', value: items[0]?.code ?? '-' }
          ],
          columns: ['#', 'Código Drive/Obra', 'Descrição da Obra'],
          rows: items.slice(0, 35).map((it, idx) => [
            String(idx + 1),
            it.code,
            it.label || '-'
          ])
        }
      };
    }

    if (action === 'list' || action === 'query') {
      const folderQuery = String(params.folderName ?? '').trim();
      const drives = await this.gateway.listSharedDrives();
      const folders = await this.gateway.searchFoldersByName(folderQuery);

      return {
        kind: 'query',
        reply: folderQuery
          ? `Encontradas ${folders.length} pasta(s)/drive(s) para "${folderQuery}".`
          : `Listados ${drives.length} Drives Compartilhados e ${folders.length} pastas mapeadas.`,
        card: {
          skillName: 'drives',
          title: folderQuery
            ? `Drives & Pastas Encontrados ("${folderQuery}")`
            : 'Drives Compartilhados & Pastas Principais',
          summaryMetrics: [
            { label: 'Drives Compartilhados', value: String(drives.length) },
            { label: 'Pastas Encontradas', value: String(folders.length) }
          ],
          columns: ['Caminho Completo', 'Drive', 'ID'],
          rows: folders.slice(0, 30).map((f) => [f.fullPath, f.driveName, f.id])
        }
      };
    }

    // Batch Grant Access Flow (e.g., 26 Obra Shared Drives from Fluig Ticket #36551!)
    if (action === 'batch_grant') {
      const cfg = this.getConfig();
      const userEmail = String(params.userEmail ?? '').trim().toLowerCase();
      const rawRole = String(params.role ?? 'reader').toLowerCase();
      const role: 'reader' | 'commenter' | 'writer' =
        rawRole === 'writer' || rawRole === 'editor'
          ? 'writer'
          : rawRole === 'commenter'
            ? 'commenter'
            : 'reader';
      const sourceTicket = String(params.sourceTicket ?? '').trim();

      const obraItems: ObraDriveRequestItem[] = Array.isArray(params.obraItems)
        ? (params.obraItems as ObraDriveRequestItem[])
        : [];

      if (!userEmail) {
        return {
          kind: 'missing_slots',
          prompt: `Encontrei ${obraItems.length} pasta(s)/obra(s) para liberação. Qual é o e-mail @${cfg.domain} do colaborador que deve receber o acesso?`,
          missingSlots: ['userEmail']
        };
      }

      if (!userEmail.endsWith(`@${cfg.domain}`)) {
        throw new Error(
          `Concessão externa bloqueada: "${userEmail}" não pertence ao domínio corporativo @${cfg.domain}.`
        );
      }

      if (obraItems.length === 0) {
        return {
          kind: 'missing_slots',
          prompt: `Quais códigos de obra ou nomes de pastas deseja liberar para ${userEmail}?`,
          missingSlots: ['obraItems']
        };
      }

      const resolvedTargets: Array<{
        code: string;
        label: string;
        folderId: string;
        fullPath: string;
      }> = [];
      const notFoundCodes: string[] = [];

      for (const item of obraItems) {
        const hits = await this.gateway.searchFoldersByName(item.code);
        if (hits.length > 0) {
          resolvedTargets.push({
            code: item.code,
            label: item.label,
            folderId: hits[0].id,
            fullPath: hits[0].fullPath
          });
        } else {
          notFoundCodes.push(`${item.code} (${item.label})`);
        }
      }

      if (resolvedTargets.length === 0) {
        throw new Error(
          `Nenhum dos ${obraItems.length} códigos de obra informados foi localizado nos Drives Compartilhados acessíveis.`
        );
      }

      const samplePreview = resolvedTargets
        .slice(0, 5)
        .map((t) => `${t.code} (${t.label.slice(0, 28)})`)
        .join(' · ');
      const extraCount = resolvedTargets.length - 5;

      const warnings: string[] = [
        'Nenhuma permissão existente será removida (concessão estritamente aditiva).'
      ];
      if (cfg.environment === 'homologacao') {
        warnings.push(
          'Ambiente atual: HOMOLOGAÇÃO (simulação segura). Para aplicar no Google Drive real, conecte o OAuth GCP e altere environment para "producao".'
        );
      }
      if (notFoundCodes.length > 0) {
        warnings.push(
          `${notFoundCodes.length} código(s) não encontrado(s) no Drive: ${notFoundCodes.slice(0, 4).join(', ')}${
            notFoundCodes.length > 4 ? '...' : ''
          }`
        );
      }

      const diffs = [
        ...(sourceTicket ? [{ label: 'Origem Fluig', after: `Chamado #${sourceTicket}` }] : []),
        { label: 'Solicitante Destino', after: userEmail },
        { label: 'Nível de Acesso', after: role === 'writer' ? 'Editor (writer)' : 'Leitor (reader)' },
        {
          label: 'Total de Drives/Pastas',
          after: `${resolvedTargets.length} de ${obraItems.length} localizado(s)`
        },
        {
          label: 'Amostra das Obras',
          after: extraCount > 0 ? `${samplePreview} (+${extraCount} obras)` : samplePreview
        }
      ];

      return {
        kind: 'mutation_preview',
        title: `Liberação em Lote de ${resolvedTargets.length} Drives/Obras${
          sourceTicket ? ` (Fluig #${sourceTicket})` : ''
        }`,
        summary: `Conceder acesso "${role}" para ${userEmail} em ${resolvedTargets.length} pasta(s)/drive(s) de obra.`,
        diffs,
        warnings,
        commitPayload: {
          isBatch: true,
          sourceTicket,
          userEmail,
          role,
          targets: resolvedTargets
        },
        preMutationSnapshot: {
          userEmail,
          targetCount: resolvedTargets.length
        }
      };
    }

    // Single Folder Grant Access Flow
    const userEmail = String(params.userEmail ?? '').trim().toLowerCase();
    const folderName = String(params.folderName ?? '').trim();
    const selectedFolderId = String(params.folderId ?? '').trim();
    const rawRole = String(params.role ?? 'reader').toLowerCase();
    const role: 'reader' | 'commenter' | 'writer' =
      rawRole === 'writer' || rawRole === 'editor'
        ? 'writer'
        : rawRole === 'commenter'
          ? 'commenter'
          : 'reader';

    const missing: string[] = [];
    if (!userEmail) missing.push('userEmail');
    if (!folderName && !selectedFolderId) missing.push('folderName');
    if (missing.length > 0) {
      const humanLabels = missing.map((m) =>
        m === 'userEmail' ? 'e-mail do colaborador' : 'nome ou código da pasta no Drive'
      );
      return {
        kind: 'missing_slots',
        prompt: `Para preparar a liberação de pasta, informe: ${humanLabels.join(' e ')}.`,
        missingSlots: missing
      };
    }

    const cfg = this.getConfig();
    if (!userEmail.endsWith(`@${cfg.domain}`)) {
      throw new Error(
        `Concessão externa bloqueada: "${userEmail}" não pertence ao domínio corporativo @${cfg.domain}.`
      );
    }

    const candidates = await this.gateway.searchFoldersByName(folderName);
    const resolved = selectedFolderId
      ? candidates.find((c) => c.id === selectedFolderId) ??
        (await this.gateway.searchFoldersByName('')).find((c) => c.id === selectedFolderId)
      : candidates.length === 1
        ? candidates[0]
        : undefined;

    if (!resolved) {
      if (candidates.length === 0) {
        throw new Error(
          `Nenhuma pasta ou Drive Compartilhado encontrado com "${folderName}".`
        );
      }
      return {
        kind: 'disambiguation',
        prompt: `Foram encontradas ${candidates.length} pastas com "${folderName}". Selecione o caminho exato:`,
        options: candidates.map((c) => ({
          id: c.id,
          label: c.fullPath,
          description: `ID: ${c.id}`
        })),
        pendingParams: { action: 'grant', userEmail, folderName, role }
      };
    }

    return {
      kind: 'mutation_preview',
      title: 'Concessão de Acesso em Drive Compartilhado',
      summary: `Conceder permissão "${role}" para ${userEmail} em ${resolved.fullPath}`,
      diffs: [
        { label: 'Caminho Completo', after: resolved.fullPath },
        { label: 'ID da Pasta', after: resolved.id },
        { label: 'Usuário Destino', after: userEmail },
        { label: 'Nível de Acesso', after: role }
      ],
      warnings: ['Nenhuma permissão existente será removida (operação estritamente aditiva).'],
      commitPayload: {
        isBatch: false,
        folderId: resolved.id,
        fullPath: resolved.fullPath,
        userEmail,
        role
      },
      preMutationSnapshot: {
        folderId: resolved.id,
        fullPath: resolved.fullPath
      }
    };
  }

  async commit(
    traceId: string,
    commitPayload: Record<string, unknown>,
    startStep: number,
    _operatorEmail: string,
    onStepProgress: (step: number, partialReceipt?: unknown) => void
  ): Promise<AuditReceiptDto> {
    const userEmail = String(commitPayload.userEmail);
    const role = commitPayload.role as 'reader' | 'commenter' | 'writer';

    if (commitPayload.isBatch && Array.isArray(commitPayload.targets)) {
      const targets = commitPayload.targets as Array<{
        code: string;
        label: string;
        folderId: string;
        fullPath: string;
      }>;

      for (let i = startStep; i < targets.length; i++) {
        const tgt = targets[i];
        const res = await this.gateway.grantFolderPermission({
          folderId: tgt.folderId,
          userEmail,
          role
        });
        onStepProgress(i + 1, {
          code: tgt.code,
          folderId: tgt.folderId,
          permissionId: res.permissionId
        });
      }

      return {
        traceId,
        skillName: 'drives',
        state: 'COMPLETED',
        message: `Acesso "${role}" concedido para ${userEmail} em todas as ${targets.length} pasta(s)/drive(s) solicitadas!`,
        completedStep: targets.length,
        totalSteps: targets.length
      };
    }

    const folderId = String(commitPayload.folderId);
    const fullPath = String(commitPayload.fullPath);

    const res = await this.gateway.grantFolderPermission({ folderId, userEmail, role });
    onStepProgress(1, { permissionId: res.permissionId });

    return {
      traceId,
      skillName: 'drives',
      state: 'COMPLETED',
      message: `Acesso "${role}" concedido para ${userEmail} em ${fullPath} (Permission ID: ${res.permissionId}).`,
      completedStep: 1,
      totalSteps: 1
    };
  }
}
