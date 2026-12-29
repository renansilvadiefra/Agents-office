import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getDefaultConfig } from '../core/config';
import { HomologacaoWorkspaceGateway } from '../core/googleClients';
import { ActionJournal } from '../core/journal';
import { OrchestratorRouter } from '../core/orchestrator';
import { PolicyKernel } from '../core/policyKernel';
import { redactObject, redactString } from '../core/redactor';
import { DrivesWorker } from '../core/skills/drivesSkill';
import { EmailRoutineWorker } from '../core/skills/emailRoutineSkill';
import { FluigCrmWorker } from '../core/skills/fluigCrmSkill';
import { InvoicesContractsWorker } from '../core/skills/invoicesContractsSkill';
import { LicensesWorker } from '../core/skills/licensesSkill';
import { OffboardingWorker } from '../core/skills/offboardingSkill';
import { OnboardingWorker } from '../core/skills/onboardingSkill';

describe('Validação Ponta-a-Ponta das 5 Rotinas PAINEL TI INFRA & Travas de Segurança', () => {
  let tmpDir: string;
  let journal: ActionJournal;
  let gateway: HomologacaoWorkspaceGateway;
  let kernel: PolicyKernel;
  let orchestrator: OrchestratorRouter;
  const cfg = getDefaultConfig();
  const operator = 'analista.ti@empresa.com.br';

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'diefra-test-'));
    journal = new ActionJournal(tmpDir);
    gateway = new HomologacaoWorkspaceGateway();
    kernel = new PolicyKernel(journal);

    kernel.registerWorker(new DrivesWorker(gateway, () => cfg));
    kernel.registerWorker(new InvoicesContractsWorker(gateway, () => cfg));
    kernel.registerWorker(new LicensesWorker(gateway, () => cfg));
    kernel.registerWorker(new OffboardingWorker(gateway, () => cfg));
    // Fast 5ms base backoff in tests
    kernel.registerWorker(new OnboardingWorker(gateway, () => cfg, 5));

    const mockCrmFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/fluig/tickets')) {
        return new Response(
          JSON.stringify({
            ok: true,
            counts: { total: 2, unassigned: 1, in_attendance: 1 },
            items: [
              {
                protocolo: '88421',
                titulo: 'Liberação de acesso pasta Engenharia',
                solicitante: 'Edilson Araújo',
                stage: 'unassigned',
                responsavel: ''
              },
              {
                protocolo: '88410',
                titulo: 'Reset de senha e-mail corporativo',
                solicitante: 'Samara Rose',
                stage: 'in_attendance',
                responsavel: 'Analista TI'
              }
            ]
          }),
          { status: 200 }
        );
      }
      if (url.endsWith('/api/fluig/tickets/88421/claim') && init?.method === 'POST') {
        return new Response(JSON.stringify({ ok: true, mode: 'live_claimed' }), { status: 200 });
      }
      if (url.includes('/api/topics?')) {
        return new Response(
          JSON.stringify({
            pendingRepliesCount: 1,
            items: [
              {
                id: 42,
                title: 'Alinhamento contrato link dedicado',
                person_name: 'Juliana Pereira',
                reply_to_email: 'juliana.pereira@empresa.com.br',
                source_channel: 'Gmail',
                needs_reply: 1,
                reply_draft: 'Olá Juliana, validamos os parâmetros técnicos.'
              }
            ]
          }),
          { status: 200 }
        );
      }
      if (url.endsWith('/api/topics/42/draft-reply') && init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            ok: true,
            item: {
              id: 42,
              title: 'Alinhamento contrato link dedicado',
              person_name: 'Juliana Pereira',
              reply_to_email: 'juliana.pereira@empresa.com.br',
              reply_draft: 'Olá Juliana, validamos os parâmetros técnicos e seguimos com o aceite.'
            }
          }),
          { status: 200 }
        );
      }
      if (url.endsWith('/api/topics/42/approve-reply') && init?.method === 'POST') {
        return new Response(JSON.stringify({ ok: true, action: 'draft_saved' }), { status: 200 });
      }
      return new Response('Not Found', { status: 404 });
    }) as typeof fetch;

    kernel.registerWorker(new FluigCrmWorker(() => cfg, mockCrmFetch));
    kernel.registerWorker(new EmailRoutineWorker(() => cfg, mockCrmFetch));

    orchestrator = new OrchestratorRouter(kernel, () => cfg, async () => null);
  });

  afterEach(() => {
    journal.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('1. Bloqueia commit sem aprovação ou com payloadHash adulterado', async () => {
    const turn = await orchestrator.handleUserTurn(
      'Inativar a conta de joao.exemplo@empresa.com.br',
      operator
    );
    expect(turn.actionPreviews).toHaveLength(1);
    const preview = turn.actionPreviews[0];

    await expect(
      kernel.approveAndCommit(preview.traceId, 'hash_adulterado_123', operator)
    ).rejects.toThrow(/payloadHash divergente/);

    // Verify user was NOT moved
    const joao = await gateway.getUser('joao.exemplo@empresa.com.br');
    expect(joao?.orgUnitPath).toBe('/Colaboradores/Engenharia');
  });

  it('2. Protege contas Admin/Operador contra inativação e preserva linhas históricas no Offboarding', async () => {
    await expect(
      orchestrator.handleUserTurn('Inativar suporte@empresa.com.br', operator)
    ).rejects.toThrow(/protegidas|Administrador/);

    // Valid offboarding of non-admin user
    const beforeAudit = await gateway.readSheetTable(
      cfg.sheets.offboardingAudit.spreadsheetId,
      cfg.sheets.offboardingAudit.sheetName
    );
    expect(beforeAudit.rows).toHaveLength(1);

    const turn = await orchestrator.handleUserTurn(
      'Inativar a conta de joao.exemplo@empresa.com.br',
      operator
    );
    const preview = turn.actionPreviews[0];
    const receipt = await kernel.approveAndCommit(
      preview.traceId,
      preview.payloadHash,
      operator
    );

    expect(receipt.state).toBe('COMPLETED');
    const joaoAfter = await gateway.getUser('joao.exemplo@empresa.com.br');
    expect(joaoAfter?.orgUnitPath).toBe('/Inativos');

    // Audit row was appended WITHOUT deleting prior rows!
    const afterAudit = await gateway.readSheetTable(
      cfg.sheets.offboardingAudit.spreadsheetId,
      cfg.sheets.offboardingAudit.sheetName
    );
    expect(afterAudit.rows).toHaveLength(2);
    expect(afterAudit.rows[1]).toContain('joao.exemplo@empresa.com.br');
  });

  it('3. Exige desambiguação explícita quando há pastas homônimas ("Contratos") em Drives distintos', async () => {
    const turn1 = await orchestrator.handleUserTurn(
      'Libera leitura na pasta Contratos para maria.exemplo@empresa.com.br',
      operator
    );
    expect(turn1.actionPreviews).toHaveLength(0);
    expect(turn1.disambiguation).toBeDefined();
    expect(turn1.disambiguation?.options).toHaveLength(2);

    const chosenFolder = turn1.disambiguation!.options[1]; // [Drive TI Infra] / Gestão Administrativa / Contratos
    const turn2 = await orchestrator.resolveDisambiguation(
      'drives',
      chosenFolder.id,
      turn1.disambiguation!.pendingParams,
      operator
    );
    expect(turn2.actionPreviews).toHaveLength(1);

    const receipt = await kernel.approveAndCommit(
      turn2.actionPreviews[0].traceId,
      turn2.actionPreviews[0].payloadHash,
      operator
    );
    expect(receipt.state).toBe('COMPLETED');
    expect(receipt.message).toContain('maria.exemplo@empresa.com.br');
  });

  it('4. Calcula soma determinística de NFs, protege colunas de fórmula com null e registra Licenças', async () => {
    const qTurn = await orchestrator.handleUserTurn('Quais NFs vencem este mês?', operator);
    expect(qTurn.queryCards).toHaveLength(1);
    expect(qTurn.queryCards[0].summaryMetrics[1].value).toBe('R$ 27.270,50');

    // Append new NF
    const planRes = await kernel.planSkill(
      'TRC-NF-TEST',
      'invoices_contracts',
      {
        action: 'append',
        supplier: 'Vivo Empresas',
        invoiceNumber: 'NF-9901',
        amount: 'R$ 1.500,25',
        dueDate: '29/12/2026',
        costCenter: 'TI-TELECOM'
      },
      operator
    );
    expect(planRes.kind).toBe('preview');
    if (planRes.kind === 'preview') {
      await kernel.approveAndCommit(
        planRes.preview.traceId,
        planRes.preview.payloadHash,
        operator
      );
    }

    const tableAfter = await gateway.readSheetTable(
      cfg.sheets.invoicesContracts.spreadsheetId,
      cfg.sheets.invoicesContracts.sheetName
    );
    const inserted = tableAfter.rows[tableAfter.rows.length - 1];
    expect(inserted[0]).toBe('Vivo Empresas');
    expect(inserted[2]).toBe(1500.25);
    // Formula columns 5 & 6 MUST be null so ARRAYFORMULA expands!
    expect(inserted[5]).toBeNull();
    expect(inserted[6]).toBeNull();

    // License assignment
    const licPlan = await kernel.planSkill(
      'TRC-LIC-TEST',
      'licenses',
      {
        action: 'assign',
        software: 'AutoCAD AEC Collection',
        userEmail: 'maria.exemplo@empresa.com.br',
        department: 'Engenharia'
      },
      operator
    );
    expect(licPlan.kind).toBe('preview');
    if (licPlan.kind === 'preview') {
      const licRec = await kernel.approveAndCommit(
        licPlan.preview.traceId,
        licPlan.preview.payloadHash,
        operator
      );
      expect(licRec.state).toBe('COMPLETED');
    }
  });

  it('5. Onboarding absorve 2 falhas 404 transitórias na propagação de todos@empresa.com.br e mascara senha no SQLite', async () => {
    gateway.simulatedPropagation404Remaining = 2;

    const turn = await orchestrator.handleUserTurn(
      'Criar usuário Carlos Mendes carlos.mendes@empresa.com.br',
      operator
    );
    expect(turn.actionPreviews).toHaveLength(1);
    const prev = turn.actionPreviews[0];

    const receipt = await kernel.approveAndCommit(prev.traceId, prev.payloadHash, operator);
    expect(receipt.state).toBe('COMPLETED');
    expect(receipt.ephemeralPassword).toMatch(/^Df-/);
    expect(gateway.simulatedPropagation404Remaining).toBe(0);

    // Ephemeral password MUST NOT exist anywhere in SQLite or JSONL logs!
    const stored = journal.get(prev.traceId);
    expect(stored?.sanitizedApiReceiptJson).not.toContain(receipt.ephemeralPassword!);
    expect(stored?.sanitizedApiReceiptJson).toContain('[REDACTED]');

    const logContent = fs.readFileSync(journal.getLogFilePath(), 'utf8');
    expect(logContent).not.toContain(receipt.ephemeralPassword!);
  });

  it('6. Mascaramento de credenciais filtra tokens OAuth, chaves AIza e client_secret', () => {
    const fakeBearer = ['ya29', 'a0AfH6SMB_unit_test_fixture'].join('.');
    const fakeGemini = ['AIza', 'SyUnitTestFixture000000000000'].join('');
    const raw = `Header Authorization: Bearer ${fakeBearer} key=${fakeGemini}`;
    const clean = redactString(raw);
    expect(clean).not.toContain('ya29.');
    expect(clean).not.toContain('AIzaSy');

    const obj = redactObject({
      user: 'analista.ti@empresa.com.br',
      refresh_token: ['1//0g', 'UnitTestFixtureRefreshToken000'].join(''),
      clientSecret: ['GOCSPX', 'UnitTestFixtureSecret000'].join('-')
    });
    expect(obj.refresh_token).toBe('[REDACTED]');
    expect(obj.clientSecret).toBe('[REDACTED]');
  });

  it('7. Opera Chamados TOTVS Fluig e CRM de E-mails/Rotina com Plan / Commit', async () => {
    const fluigQuery = await orchestrator.handleUserTurn('Listar chamados do Fluig', operator);
    expect(fluigQuery.queryCards).toHaveLength(1);
    expect(fluigQuery.queryCards[0].rows[0][0]).toBe('#88421');

    const fluigClaimPlan = await orchestrator.handleUserTurn(
      'Assumir chamado #88421 no Fluig',
      operator
    );
    expect(fluigClaimPlan.actionPreviews).toHaveLength(1);
    const claimRec = await kernel.approveAndCommit(
      fluigClaimPlan.actionPreviews[0].traceId,
      fluigClaimPlan.actionPreviews[0].payloadHash,
      operator
    );
    expect(claimRec.state).toBe('COMPLETED');

    const emailQuery = await orchestrator.handleUserTurn(
      'Ver e-mails pendentes do CRM',
      operator
    );
    expect(emailQuery.queryCards).toHaveLength(1);
    expect(emailQuery.queryCards[0].rows[0][3]).toContain('Alinhamento contrato');

    const draftPlan = await orchestrator.handleUserTurn(
      'Elaborar rascunho para o item 42 do CRM',
      operator
    );
    expect(draftPlan.actionPreviews).toHaveLength(1);
    const draftRec = await kernel.approveAndCommit(
      draftPlan.actionPreviews[0].traceId,
      draftPlan.actionPreviews[0].payloadHash,
      operator
    );
    expect(draftRec.state).toBe('COMPLETED');
  });
});
