import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getDefaultConfig } from '../core/config';
import { HomologacaoWorkspaceGateway } from '../core/googleClients';
import { ActionJournal } from '../core/journal';
import { OrchestratorRouter } from '../core/orchestrator';
import { PolicyKernel } from '../core/policyKernel';
import { DrivesWorker, extractDiefraObraRequests } from '../core/skills/drivesSkill';
import { FluigCrmWorker } from '../core/skills/fluigCrmSkill';

const SAMPLE_PASTED_OBRAS =
  '100 2177 210217701 DE-CONCESSIONARIA LITORAL - PESAGEM BR 101 100 2192 210219201 DS-RODOVIA SUL OPERACAO-RJ 100 2194 210219401 DE-RODOVIAS-BALANCAS-LOTE 02 100 2195 210219501 DE-RODOVIAS-BALANCAS-LOTE 06 100 2196 210219601 DE-RODOVIAS-BALANCAS-LOTE 08 100 2197 210219701 DE-RODOVIAS-BALANCAS-LOTE 01';

describe('Conversational Intelligence: Fluig -> Drives Chaining & Multi-Turn Memory', () => {
  let tmpDir: string;
  let journal: ActionJournal;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'diefra-chain-test-'));
    journal = new ActionJournal(tmpDir);
  });

  afterEach(() => {
    journal.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('1. Extracts Obra/Drive codes from single-line paste and remembers them on follow-up', async () => {
    const extracted = extractDiefraObraRequests(SAMPLE_PASTED_OBRAS);
    expect(extracted.length).toBe(6);
    expect(extracted[0].code).toBe('210217701');
    expect(extracted[5].code).toBe('210219701');

    const cfg = getDefaultConfig();
    const gw = new HomologacaoWorkspaceGateway();
    const kernel = new PolicyKernel(journal);
    kernel.registerWorker(new DrivesWorker(gw, () => cfg));

    const router = new OrchestratorRouter(kernel, () => cfg, async () => null);

    const t1 = await router.handleUserTurn(SAMPLE_PASTED_OBRAS, 'analista.ti@empresa.com.br');
    expect(t1.queryCards.length).toBe(1);
    expect(t1.queryCards[0].rows.length).toBe(6);

    const t2 = await router.handleUserTurn(
      'liberar essas obras para solicitante.obra@empresa.com.br',
      'analista.ti@empresa.com.br'
    );
    expect(t2.actionPreviews.length).toBe(1);
    expect(t2.actionPreviews[0].title).toContain('6 Drives/Obras');
  });

  it('2. Executes compound mission: reads Fluig ticket, extracts requester email + obras, and prepares batch Drive grant', async () => {
    const cfg = getDefaultConfig();
    const gw = new HomologacaoWorkspaceGateway();
    const kernel = new PolicyKernel(journal);
    kernel.registerWorker(new DrivesWorker(gw, () => cfg));

    const mockFluigFetch = (async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        ok: true,
        items: [
          {
            protocolo: '36551',
            titulo: 'Liberação de acesso as pastas da obra',
            solicitante: 'Solicitante Exemplo Engenharia',
            solicitante_email: 'solicitante.obra@empresa.com.br',
            descricao: `Bom dia estou precisando de acesso as seguintes pastas da obras: ${SAMPLE_PASTED_OBRAS}`,
            categoria: 'ACESSOS',
            subcategoria: 'LIBERACAO DRIVE COMPARTILHADO'
          }
        ]
      })
    })) as unknown as typeof fetch;

    kernel.registerWorker(new FluigCrmWorker(() => cfg, mockFluigFetch));

    const router = new OrchestratorRouter(kernel, () => cfg, async () => null);

    const res = await router.handleUserTurn(
      'sua missão será acessar o chamado de número 36551 no fluig, pegar o email do solicitante e por meio da automação de liberação de drives liberar os drives que estão sendo requisitados',
      'analista.ti@empresa.com.br'
    );

    expect(res.queryCards.length).toBe(1);
    expect(res.queryCards[0].title).toContain('#36551');
    expect(res.actionPreviews.length).toBe(1);
    expect(res.actionPreviews[0].summary).toContain('solicitante.obra@empresa.com.br');
    expect(res.actionPreviews[0].title).toContain('6 Drives/Obras');

    const receipt = await kernel.approveAndCommit(
      res.actionPreviews[0].traceId,
      res.actionPreviews[0].payloadHash,
      'analista.ti@empresa.com.br'
    );
    expect(receipt.state).toBe('COMPLETED');
    expect(receipt.completedStep).toBe(6);
  });

  it('3. Remembers pending missing-slot question when user replies with bare protocol number', async () => {
    const cfg = getDefaultConfig();
    const kernel = new PolicyKernel(journal);

    const mockFluigFetch = (async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        ok: true,
        items: [
          {
            protocolo: '36551',
            titulo: 'Liberação de acesso as pastas da obra',
            solicitante: 'Solicitante Exemplo Engenharia',
            solicitante_email: 'solicitante.obra@empresa.com.br'
          }
        ]
      })
    })) as unknown as typeof fetch;

    kernel.registerWorker(new FluigCrmWorker(() => cfg, mockFluigFetch));
    const router = new OrchestratorRouter(kernel, () => cfg, async () => null);

    const askTurn = await router.handleUserTurn(
      'assumir chamado no fluig',
      'analista.ti@empresa.com.br'
    );
    expect(askTurn.missingSlots).toContain('protocolo');

    const replyTurn = await router.handleUserTurn('36551', 'analista.ti@empresa.com.br');
    expect(replyTurn.actionPreviews.length).toBe(1);
    expect(replyTurn.actionPreviews[0].title).toContain('#36551');
  });
});
