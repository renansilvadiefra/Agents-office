export interface SharedDriveFolderHit {
  id: string;
  name: string;
  driveId: string;
  driveName: string;
  fullPath: string;
}

export interface SheetTableSnapshot {
  headers: string[];
  /** Unformatted values rows (excluding header row) */
  rows: (string | number | boolean | null)[][];
  /** Dynamically detected 0-based column indices containing formulas (starting with '=') */
  detectedFormulaColumnIndices: number[];
}

export interface DirectoryUserRecord {
  primaryEmail: string;
  fullName: string;
  orgUnitPath: string;
  isAdmin: boolean;
  isDelegatedAdmin: boolean;
  suspended: boolean;
}

export interface DirectoryGroupRecord {
  email: string;
  name: string;
}

/**
 * Strictly additive / read-only Google Workspace gateway.
 * Notice the physical absence of any delete/trash/clear/deleteDimension methods.
 */
export interface GoogleWorkspaceGateway {
  // Drive v3 (on-demand search + additive permission grant)
  listSharedDrives(): Promise<{ id: string; name: string }[]>;
  searchFoldersByName(folderNameQuery: string): Promise<SharedDriveFolderHit[]>;
  grantFolderPermission(params: {
    folderId: string;
    userEmail: string;
    role: 'reader' | 'commenter' | 'writer';
  }): Promise<{ permissionId: string }>;

  // Sheets v4 (read + append-only)
  readSheetTable(spreadsheetId: string, sheetName: string): Promise<SheetTableSnapshot>;
  appendSheetRow(
    spreadsheetId: string,
    sheetName: string,
    rowValues: (string | number | null)[]
  ): Promise<{ updatedRange: string }>;

  // Admin Directory v1
  getUser(email: string): Promise<DirectoryUserRecord | null>;
  insertUser(params: {
    primaryEmail: string;
    givenName: string;
    familyName: string;
    orgUnitPath: string;
    password: string;
    changePasswordAtNextLogin: boolean;
  }): Promise<DirectoryUserRecord>;
  updateUserOffboarding(params: {
    primaryEmail: string;
    orgUnitPath: string;
    password: string;
    suspended: boolean;
  }): Promise<void>;
  signOutUser(primaryEmail: string): Promise<void>;
  getGroup(groupEmail: string): Promise<DirectoryGroupRecord | null>;
  insertGroupMember(groupEmail: string, memberEmail: string): Promise<void>;
}

/**
 * Production REST v3/v4/v1 client using nominal OAuth 2.0 Bearer access token.
 */
export class RestGoogleWorkspaceGateway implements GoogleWorkspaceGateway {
  constructor(private readonly getAccessToken: () => Promise<string>) {}

  private async requestJson<T>(url: string, init?: RequestInit): Promise<T> {
    const token = await this.getAccessToken();
    const res = await fetch(url, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        ...(init?.headers ?? {})
      }
    });
    if (!res.ok) {
      const body = await res.text();
      const err = new Error(`Google API HTTP ${res.status}: ${body}`);
      (err as Error & { status?: number }).status = res.status;
      throw err;
    }
    if (res.status === 204) {
      return undefined as unknown as T;
    }
    const text = await res.text();
    return (text ? JSON.parse(text) : undefined) as T;
  }

  async listSharedDrives(): Promise<{ id: string; name: string }[]> {
    try {
      const adminData = await this.requestJson<{ drives?: { id: string; name: string }[] }>(
        'https://www.googleapis.com/drive/v3/drives?useDomainAdminAccess=true&pageSize=100&fields=drives(id,name)'
      );
      if (adminData.drives && adminData.drives.length > 0) {
        return adminData.drives;
      }
    } catch {
      // Fallback if caller lacks domain-wide Shared Drive admin privilege
    }
    const data = await this.requestJson<{ drives?: { id: string; name: string }[] }>(
      'https://www.googleapis.com/drive/v3/drives?pageSize=100&fields=drives(id,name)'
    );
    return data.drives ?? [];
  }

  async searchFoldersByName(folderNameQuery: string): Promise<SharedDriveFolderHit[]> {
    const drives = await this.listSharedDrives();
    const driveMap = new Map(drives.map((d) => [d.id, d.name]));
    const trimmedQ = folderNameQuery.trim();
    const results: SharedDriveFolderHit[] = [];

    // 1. Match Shared Drive roots directly by Obra code or name (e.g. "210217701_DIEFRA...")!
    if (trimmedQ) {
      const lowQ = trimmedQ.toLowerCase();
      for (const drv of drives) {
        if (drv.name.toLowerCase().includes(lowQ)) {
          results.push({
            id: drv.id,
            name: drv.name,
            driveId: drv.id,
            driveName: drv.name,
            fullPath: `[Drive Compartilhado] ${drv.name}`
          });
        }
      }
    }

    const escaped = trimmedQ.replace(/'/g, "\\'");
    const q = encodeURIComponent(
      `mimeType = 'application/vnd.google-apps.folder' and trashed = false and name contains '${escaped}'`
    );
    const url =
      `https://www.googleapis.com/drive/v3/files?corpora=allDrives` +
      `&includeItemsFromAllDrives=true&supportsAllDrives=true` +
      `&q=${q}&pageSize=30&fields=files(id,name,parents,driveId)`;

    const data = await this.requestJson<{
      files?: { id: string; name: string; parents?: string[]; driveId?: string }[];
    }>(url);

    for (const f of data.files ?? []) {
      const driveId = f.driveId ?? 'mydrive';
      const driveName = driveMap.get(driveId) ?? 'Meu Drive';
      const segments: string[] = [f.name];
      let currentParent = f.parents?.[0];
      let guard = 0;
      while (currentParent && currentParent !== driveId && guard < 5) {
        guard++;
        try {
          const parentMeta = await this.requestJson<{
            id: string;
            name: string;
            parents?: string[];
          }>(
            `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
              currentParent
            )}?supportsAllDrives=true&fields=id,name,parents`
          );
          segments.unshift(parentMeta.name);
          currentParent = parentMeta.parents?.[0];
        } catch {
          segments.unshift('...');
          break;
        }
      }
      results.push({
        id: f.id,
        name: f.name,
        driveId,
        driveName,
        fullPath: `[${driveName}] / ${segments.join(' / ')}`
      });
    }
    return results;
  }

  async grantFolderPermission(params: {
    folderId: string;
    userEmail: string;
    role: 'reader' | 'commenter' | 'writer';
  }): Promise<{ permissionId: string }> {
    const baseBody = JSON.stringify({
      type: 'user',
      role: params.role,
      emailAddress: params.userEmail
    });
    try {
      const adminUrl =
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(params.folderId)}` +
        `/permissions?supportsAllDrives=true&useDomainAdminAccess=true&sendNotificationEmail=true&fields=id`;
      const adminRes = await this.requestJson<{ id: string }>(adminUrl, {
        method: 'POST',
        body: baseBody
      });
      return { permissionId: adminRes.id };
    } catch {
      const url =
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(params.folderId)}` +
        `/permissions?supportsAllDrives=true&sendNotificationEmail=true&fields=id`;
      const res = await this.requestJson<{ id: string }>(url, {
        method: 'POST',
        body: baseBody
      });
      return { permissionId: res.id };
    }
  }

  async readSheetTable(spreadsheetId: string, sheetName: string): Promise<SheetTableSnapshot> {
    const range = encodeURIComponent(`${sheetName}!A1:Z20000`);
    const unformattedUrl =
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}` +
      `/values/${range}?valueRenderOption=UNFORMATTED_VALUE`;
    const data = await this.requestJson<{ values?: (string | number | boolean | null)[][] }>(
      unformattedUrl
    );
    const allRows = data.values ?? [];
    if (allRows.length === 0) {
      return { headers: [], rows: [], detectedFormulaColumnIndices: [] };
    }
    const headers = allRows[0].map((h) => String(h ?? '').trim());
    const rows = allRows.slice(1);

    const detectedFormulaColumnIndices: number[] = [];
    if (allRows.length >= 2) {
      const sampleRowIndex = allRows.length; // 1-based last row
      const formulaRange = encodeURIComponent(`${sheetName}!A${sampleRowIndex}:Z${sampleRowIndex}`);
      const formulaUrl =
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}` +
        `/values/${formulaRange}?valueRenderOption=FORMULA`;
      const formulaData = await this.requestJson<{ values?: unknown[][] }>(formulaUrl);
      const formulaRow = formulaData.values?.[0] ?? [];
      formulaRow.forEach((cell, idx) => {
        if (typeof cell === 'string' && cell.trim().startsWith('=')) {
          detectedFormulaColumnIndices.push(idx);
        }
      });
    }

    return { headers, rows, detectedFormulaColumnIndices };
  }

  async appendSheetRow(
    spreadsheetId: string,
    sheetName: string,
    rowValues: (string | number | null)[]
  ): Promise<{ updatedRange: string }> {
    const range = encodeURIComponent(`${sheetName}!A1`);
    const url =
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}` +
      `/values/${range}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`;
    const res = await this.requestJson<{ updates?: { updatedRange?: string } }>(url, {
      method: 'POST',
      body: JSON.stringify({ values: [rowValues] })
    });
    return { updatedRange: res.updates?.updatedRange ?? `${sheetName}!append` };
  }

  async getUser(email: string): Promise<DirectoryUserRecord | null> {
    try {
      const res = await this.requestJson<{
        primaryEmail: string;
        name?: { fullName?: string };
        orgUnitPath?: string;
        isAdmin?: boolean;
        isDelegatedAdmin?: boolean;
        suspended?: boolean;
      }>(
        `https://admin.googleapis.com/admin/directory/v1/users/${encodeURIComponent(email)}`
      );
      return {
        primaryEmail: res.primaryEmail,
        fullName: res.name?.fullName ?? res.primaryEmail,
        orgUnitPath: res.orgUnitPath ?? '/',
        isAdmin: Boolean(res.isAdmin),
        isDelegatedAdmin: Boolean(res.isDelegatedAdmin),
        suspended: Boolean(res.suspended)
      };
    } catch (err) {
      if ((err as { status?: number }).status === 404) {
        return null;
      }
      throw err;
    }
  }

  async insertUser(params: {
    primaryEmail: string;
    givenName: string;
    familyName: string;
    orgUnitPath: string;
    password: string;
    changePasswordAtNextLogin: boolean;
  }): Promise<DirectoryUserRecord> {
    const res = await this.requestJson<{
      primaryEmail: string;
      name?: { fullName?: string };
      orgUnitPath?: string;
    }>('https://admin.googleapis.com/admin/directory/v1/users', {
      method: 'POST',
      body: JSON.stringify({
        primaryEmail: params.primaryEmail,
        name: { givenName: params.givenName, familyName: params.familyName },
        orgUnitPath: params.orgUnitPath,
        password: params.password,
        changePasswordAtNextLogin: params.changePasswordAtNextLogin
      })
    });
    return {
      primaryEmail: res.primaryEmail,
      fullName: res.name?.fullName ?? `${params.givenName} ${params.familyName}`,
      orgUnitPath: res.orgUnitPath ?? params.orgUnitPath,
      isAdmin: false,
      isDelegatedAdmin: false,
      suspended: false
    };
  }

  async updateUserOffboarding(params: {
    primaryEmail: string;
    orgUnitPath: string;
    password: string;
    suspended: boolean;
  }): Promise<void> {
    await this.requestJson(
      `https://admin.googleapis.com/admin/directory/v1/users/${encodeURIComponent(
        params.primaryEmail
      )}`,
      {
        method: 'PUT',
        body: JSON.stringify({
          orgUnitPath: params.orgUnitPath,
          password: params.password,
          suspended: params.suspended
        })
      }
    );
  }

  async signOutUser(primaryEmail: string): Promise<void> {
    await this.requestJson(
      `https://admin.googleapis.com/admin/directory/v1/users/${encodeURIComponent(
        primaryEmail
      )}/signOut`,
      { method: 'POST' }
    );
  }

  async getGroup(groupEmail: string): Promise<DirectoryGroupRecord | null> {
    try {
      const res = await this.requestJson<{ email: string; name: string }>(
        `https://admin.googleapis.com/admin/directory/v1/groups/${encodeURIComponent(groupEmail)}`
      );
      return { email: res.email, name: res.name };
    } catch (err) {
      if ((err as { status?: number }).status === 404) {
        return null;
      }
      throw err;
    }
  }

  async insertGroupMember(groupEmail: string, memberEmail: string): Promise<void> {
    await this.requestJson(
      `https://admin.googleapis.com/admin/directory/v1/groups/${encodeURIComponent(
        groupEmail
      )}/members`,
      {
        method: 'POST',
        body: JSON.stringify({ email: memberEmail, role: 'MEMBER' })
      }
    );
  }
}

/**
 * Built-in Homologacao sandbox gateway mirroring Diefra's PAINEL TI INFRA data structures
 * so every routine can be safely exercised and validated locally before switching to production.
 */
export class HomologacaoWorkspaceGateway implements GoogleWorkspaceGateway {
  private readonly sharedDrives = [
    { id: 'drv-ti-infra', name: 'Drive TI Infra' },
    { id: 'drv-engenharia', name: 'Drive Engenharia' },
    { id: 'drv-corporativo', name: 'Drive Corporativo Diefra' }
  ];

  private readonly folders: SharedDriveFolderHit[] = [
    {
      id: 'fld-contratos-eng',
      name: 'Contratos',
      driveId: 'drv-engenharia',
      driveName: 'Drive Engenharia',
      fullPath: '[Drive Engenharia] / Obras Ativas / Contratos'
    },
    {
      id: 'fld-contratos-ti',
      name: 'Contratos',
      driveId: 'drv-ti-infra',
      driveName: 'Drive TI Infra',
      fullPath: '[Drive TI Infra] / Gestão Administrativa / Contratos'
    },
    {
      id: 'fld-plano-trabalho',
      name: 'Plano de Trabalho_PT',
      driveId: 'drv-engenharia',
      driveName: 'Drive Engenharia',
      fullPath: '[Drive Engenharia] / Projetos / Plano de Trabalho_PT'
    },
    {
      id: 'fld-inventario-ti',
      name: 'INVENTARIO_TI',
      driveId: 'drv-ti-infra',
      driveName: 'Drive TI Infra',
      fullPath: '[Drive TI Infra] / Operações / INVENTARIO_TI'
    }
  ];

  private readonly permissionsGranted: Array<{
    folderId: string;
    userEmail: string;
    role: string;
    permissionId: string;
  }> = [];

  private readonly sheetsData = new Map<string, SheetTableSnapshot>([
    [
      'Contratos_NFs',
      {
        headers: [
          'Fornecedor',
          'NumeroNF',
          'Valor',
          'Vencimento',
          'CentroCusto',
          'DiasParaVencer',
          'StatusCalculado'
        ],
        rows: [
          ['Embratel / Claro Empresas', 'NF-88412', 4850.0, '25/12/2026', 'TI-INFRA', 4, 'A Vencer'],
          ['Selbetti Tecnologia', 'NF-30911', 3120.5, '28/12/2026', 'TI-IMPRESSAO', 7, 'A Vencer'],
          ['Keepit Cloud Backup', 'NF-10442', 6900.0, '10/01/2027', 'TI-SEGURANCA', 20, 'Em Dia'],
          ['Autodesk Brasil', 'NF-77201', 12400.0, '22/12/2026', 'ENG-CAD', 1, 'Crítico']
        ],
        detectedFormulaColumnIndices: [5, 6]
      }
    ],
    [
      'Licencas_Ativas',
      {
        headers: [
          'Software',
          'UsuarioEmail',
          'Setor',
          'DataAtribuicao',
          'ChaveOuTipo',
          'SaldoRestante'
        ],
        rows: [
          ['AutoCAD AEC Collection', 'caio.mendes@empresa.com.br', 'Engenharia', '10/03/2026', 'Named-User', 3],
          ['Google Workspace Enterprise', 'mariana.costa@empresa.com.br', ' Suprimentos', '14/05/2026', 'Assinatura', 12],
          ['Microsoft Project Plan 3', 'lucas.rocha@empresa.com.br', 'Planejamento', '02/08/2026', 'Assinatura', 5]
        ],
        detectedFormulaColumnIndices: [5]
      }
    ],
    [
      'Auditoria_Desligamentos',
      {
        headers: [
          'DataHora',
          'TraceId',
          'EmailInativado',
          'OuOrigem',
          'OuDestino',
          'Operador'
        ],
        rows: [
          [
            '2026-12-01T14:20:00Z',
            'TRC-HIST-0001',
            'ex.colaborador@empresa.com.br',
            '/Colaboradores',
            '/Inativos',
            'analista.ti@empresa.com.br'
          ]
        ],
        detectedFormulaColumnIndices: []
      }
    ]
  ]);

  private readonly users = new Map<string, DirectoryUserRecord>([
    [
      'analista.ti@empresa.com.br',
      {
        primaryEmail: 'analista.ti@empresa.com.br',
        fullName: 'Analista TI Infra',
        orgUnitPath: '/TI-Admins',
        isAdmin: true,
        isDelegatedAdmin: false,
        suspended: false
      }
    ],
    [
      'suporte@empresa.com.br',
      {
        primaryEmail: 'suporte@empresa.com.br',
        fullName: 'Suporte TI Tecnologia',
        orgUnitPath: '/TI-Admins',
        isAdmin: true,
        isDelegatedAdmin: false,
        suspended: false
      }
    ],
    [
      'joao.exemplo@empresa.com.br',
      {
        primaryEmail: 'joao.exemplo@empresa.com.br',
        fullName: 'João Exemplo Almeida',
        orgUnitPath: '/Colaboradores/Engenharia',
        isAdmin: false,
        isDelegatedAdmin: false,
        suspended: false
      }
    ],
    [
      'maria.exemplo@empresa.com.br',
      {
        primaryEmail: 'maria.exemplo@empresa.com.br',
        fullName: 'Maria Exemplo Ferreira',
        orgUnitPath: '/Colaboradores/Contratos',
        isAdmin: false,
        isDelegatedAdmin: false,
        suspended: false
      }
    ]
  ]);

  private readonly groups = new Map<string, Set<string>>([
    ['todos@empresa.com.br', new Set(['analista.ti@empresa.com.br', 'joao.exemplo@empresa.com.br', 'maria.exemplo@empresa.com.br'])]
  ]);

  /** Test hook to simulate transient 404 eventual-consistency delays on Directory members.insert */
  public simulatedPropagation404Remaining = 0;

  async listSharedDrives(): Promise<{ id: string; name: string }[]> {
    return [...this.sharedDrives];
  }

  async searchFoldersByName(folderNameQuery: string): Promise<SharedDriveFolderHit[]> {
    const q = folderNameQuery.trim().toLowerCase();
    if (!q) {
      return [...this.folders];
    }
    const matched = this.folders.filter(
      (f) => f.name.toLowerCase().includes(q) || f.fullPath.toLowerCase().includes(q)
    );
    if (matched.length > 0) {
      return matched;
    }
    // Synthesize homologation preview entry for Diefra 9-digit Obra Shared Drive codes (e.g. 210217701)
    if (/^\d{8,10}$/.test(folderNameQuery.trim())) {
      const code = folderNameQuery.trim();
      return [
        {
          id: `homolog-drv-${code}`,
          name: `${code}_OBRA_DIEFRA`,
          driveId: `homolog-drv-${code}`,
          driveName: `${code}_OBRA_DIEFRA`,
          fullPath: `[Homologação · Drive Obra] ${code}`
        }
      ];
    }
    return [];
  }

  async grantFolderPermission(params: {
    folderId: string;
    userEmail: string;
    role: 'reader' | 'commenter' | 'writer';
  }): Promise<{ permissionId: string }> {
    const permissionId = `perm_${Date.now()}_${this.permissionsGranted.length + 1}`;
    this.permissionsGranted.push({ ...params, permissionId });
    return { permissionId };
  }

  async readSheetTable(_spreadsheetId: string, sheetName: string): Promise<SheetTableSnapshot> {
    const table = this.sheetsData.get(sheetName);
    if (!table) {
      throw new Error(`Aba "${sheetName}" não encontrada na planilha de homologação.`);
    }
    return {
      headers: [...table.headers],
      rows: table.rows.map((r) => [...r]),
      detectedFormulaColumnIndices: [...table.detectedFormulaColumnIndices]
    };
  }

  async appendSheetRow(
    _spreadsheetId: string,
    sheetName: string,
    rowValues: (string | number | null)[]
  ): Promise<{ updatedRange: string }> {
    const table = this.sheetsData.get(sheetName);
    if (!table) {
      throw new Error(`Aba "${sheetName}" não encontrada na planilha de homologação.`);
    }
    table.rows.push([...rowValues]);
    const rowNum = table.rows.length + 1;
    return { updatedRange: `${sheetName}!A${rowNum}:G${rowNum}` };
  }

  async getUser(email: string): Promise<DirectoryUserRecord | null> {
    const u = this.users.get(email.trim().toLowerCase());
    return u ? { ...u } : null;
  }

  async insertUser(params: {
    primaryEmail: string;
    givenName: string;
    familyName: string;
    orgUnitPath: string;
    password: string;
    changePasswordAtNextLogin: boolean;
  }): Promise<DirectoryUserRecord> {
    const key = params.primaryEmail.trim().toLowerCase();
    if (this.users.has(key)) {
      throw new Error(`Conta ${key} já existe no diretório.`);
    }
    const created: DirectoryUserRecord = {
      primaryEmail: key,
      fullName: `${params.givenName} ${params.familyName}`.trim(),
      orgUnitPath: params.orgUnitPath,
      isAdmin: false,
      isDelegatedAdmin: false,
      suspended: false
    };
    this.users.set(key, created);
    return { ...created };
  }

  async updateUserOffboarding(params: {
    primaryEmail: string;
    orgUnitPath: string;
    password: string;
    suspended: boolean;
  }): Promise<void> {
    const key = params.primaryEmail.trim().toLowerCase();
    const existing = this.users.get(key);
    if (!existing) {
      throw new Error(`Conta ${key} não encontrada.`);
    }
    existing.orgUnitPath = params.orgUnitPath;
    existing.suspended = params.suspended;
  }

  async signOutUser(primaryEmail: string): Promise<void> {
    const key = primaryEmail.trim().toLowerCase();
    if (!this.users.has(key)) {
      throw new Error(`Conta ${key} não encontrada para signOut.`);
    }
  }

  async getGroup(groupEmail: string): Promise<DirectoryGroupRecord | null> {
    const key = groupEmail.trim().toLowerCase();
    if (!this.groups.has(key)) {
      return null;
    }
    return { email: key, name: 'Grupo Global Todos Diefra' };
  }

  async insertGroupMember(groupEmail: string, memberEmail: string): Promise<void> {
    if (this.simulatedPropagation404Remaining > 0) {
      this.simulatedPropagation404Remaining--;
      const err = new Error('Resource Not Found: member propagation pending');
      (err as Error & { status?: number }).status = 404;
      throw err;
    }
    const gKey = groupEmail.trim().toLowerCase();
    const members = this.groups.get(gKey);
    if (!members) {
      const err = new Error(`Group not found: ${gKey}`);
      (err as Error & { status?: number }).status = 404;
      throw err;
    }
    members.add(memberEmail.trim().toLowerCase());
  }
}
