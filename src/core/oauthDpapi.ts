import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

export interface DpapiAdapter {
  isEncryptionAvailable(): boolean;
  encryptString(plainText: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

interface StoredVaultShape {
  refreshTokenEncryptedBase64?: string;
  clientSecretEncryptedBase64?: string;
  infraServerTokenEncryptedBase64?: string;
  officeHubTokenEncryptedBase64?: string;
  geminiApiKeyEncryptedBase64?: string;
  accountEmail?: string;
}

const OAUTH_SCOPES = [
  'https://www.googleapis.com/auth/admin.directory.user',
  'https://www.googleapis.com/auth/admin.directory.group.readonly',
  'https://www.googleapis.com/auth/admin.directory.group.member',
  'https://www.googleapis.com/auth/drive',
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/cloud-platform',
  'https://www.googleapis.com/auth/userinfo.email'
];

export class OAuthDpapiVault {
  private readonly vaultPath: string;
  private cachedAccessToken: { token: string; expiresAtMs: number } | null = null;

  constructor(
    private readonly dpapi: DpapiAdapter,
    localDataDir?: string
  ) {
    const dir =
      localDataDir ??
      path.join(
        process.env.LOCALAPPDATA || path.join(process.cwd(), '.localappdata'),
        'DiefraAssistant'
      );
    fs.mkdirSync(dir, { recursive: true });
    this.vaultPath = path.join(dir, 'credentials.dpapi.json');
  }

  private readVault(): StoredVaultShape {
    if (!fs.existsSync(this.vaultPath)) {
      return {};
    }
    try {
      return JSON.parse(fs.readFileSync(this.vaultPath, 'utf8')) as StoredVaultShape;
    } catch {
      return {};
    }
  }

  private writeVault(data: StoredVaultShape): void {
    fs.writeFileSync(this.vaultPath, JSON.stringify(data, null, 2), 'utf8');
  }

  isDpapiAvailable(): boolean {
    return this.dpapi.isEncryptionAvailable();
  }

  getAccountEmail(): string | null {
    return this.readVault().accountEmail ?? null;
  }

  hasRefreshToken(): boolean {
    return Boolean(this.readVault().refreshTokenEncryptedBase64);
  }

  saveRefreshToken(refreshToken: string, accountEmail: string): void {
    if (!this.dpapi.isEncryptionAvailable()) {
      throw new Error('Windows DPAPI (safeStorage) indisponível nesta sessão.');
    }
    const vault = this.readVault();
    vault.refreshTokenEncryptedBase64 = this.dpapi.encryptString(refreshToken).toString('base64');
    vault.accountEmail = accountEmail;
    this.writeVault(vault);
  }

  loadRefreshToken(): string | null {
    const vault = this.readVault();
    if (!vault.refreshTokenEncryptedBase64 || !this.dpapi.isEncryptionAvailable()) {
      return null;
    }
    const buf = Buffer.from(vault.refreshTokenEncryptedBase64, 'base64');
    return this.dpapi.decryptString(buf);
  }

  loadClientSecret(): string {
    const vault = this.readVault();
    if (!vault.clientSecretEncryptedBase64 || !this.dpapi.isEncryptionAvailable()) {
      return '';
    }
    const buf = Buffer.from(vault.clientSecretEncryptedBase64, 'base64');
    return this.dpapi.decryptString(buf);
  }

  hasInfraServerToken(): boolean {
    return Boolean(this.readVault().infraServerTokenEncryptedBase64);
  }

  saveInfraServerToken(tokenPlainText: string): void {
    const trimmed = tokenPlainText.trim();
    const vault = this.readVault();
    if (!trimmed) {
      delete vault.infraServerTokenEncryptedBase64;
      this.writeVault(vault);
      return;
    }
    if (!this.dpapi.isEncryptionAvailable()) {
      throw new Error('Windows DPAPI (safeStorage) indisponível para proteger o token do servidor.');
    }
    vault.infraServerTokenEncryptedBase64 = this.dpapi.encryptString(trimmed).toString('base64');
    this.writeVault(vault);
  }

  loadInfraServerToken(): string {
    const vault = this.readVault();
    if (!vault.infraServerTokenEncryptedBase64 || !this.dpapi.isEncryptionAvailable()) {
      return '';
    }
    const buf = Buffer.from(vault.infraServerTokenEncryptedBase64, 'base64');
    return this.dpapi.decryptString(buf);
  }

  hasOfficeHubToken(): boolean {
    return Boolean(this.readVault().officeHubTokenEncryptedBase64);
  }

  saveOfficeHubToken(tokenPlainText: string): void {
    const trimmed = tokenPlainText.trim();
    const vault = this.readVault();
    if (!trimmed) {
      delete vault.officeHubTokenEncryptedBase64;
      this.writeVault(vault);
      return;
    }
    if (!this.dpapi.isEncryptionAvailable()) {
      throw new Error('Windows DPAPI indisponível para criptografar o token do Escritório TI.');
    }
    vault.officeHubTokenEncryptedBase64 = this.dpapi.encryptString(trimmed).toString('base64');
    this.writeVault(vault);
  }

  loadOfficeHubToken(): string {
    const vault = this.readVault();
    if (vault.officeHubTokenEncryptedBase64 && this.dpapi.isEncryptionAvailable()) {
      const buf = Buffer.from(vault.officeHubTokenEncryptedBase64, 'base64');
      return this.dpapi.decryptString(buf);
    }
    return (process.env.OFFICE_HUB_TOKEN ?? '').trim();
  }

  hasGeminiApiKey(): boolean {
    return Boolean(
      this.readVault().geminiApiKeyEncryptedBase64 || (process.env.GEMINI_API_KEY ?? '').trim()
    );
  }

  saveGeminiApiKey(apiKeyPlainText: string): void {
    const trimmed = apiKeyPlainText.trim();
    const vault = this.readVault();
    if (!trimmed) {
      delete vault.geminiApiKeyEncryptedBase64;
      this.writeVault(vault);
      return;
    }
    if (!this.dpapi.isEncryptionAvailable()) {
      throw new Error('Windows DPAPI indisponível para criptografar a chave Gemini.');
    }
    vault.geminiApiKeyEncryptedBase64 = this.dpapi.encryptString(trimmed).toString('base64');
    this.writeVault(vault);
  }

  loadGeminiApiKey(): string {
    const vault = this.readVault();
    if (vault.geminiApiKeyEncryptedBase64 && this.dpapi.isEncryptionAvailable()) {
      const buf = Buffer.from(vault.geminiApiKeyEncryptedBase64, 'base64');
      return this.dpapi.decryptString(buf);
    }
    return (process.env.GEMINI_API_KEY ?? '').trim();
  }

  async getAccessToken(oauthClientId: string): Promise<string> {
    if (this.cachedAccessToken && Date.now() < this.cachedAccessToken.expiresAtMs - 30_000) {
      return this.cachedAccessToken.token;
    }
    const refreshToken = this.loadRefreshToken();
    if (!refreshToken) {
      throw new Error('Conta OAuth @empresa.com.br ainda não conectada no cofre DPAPI.');
    }
    const body = new URLSearchParams({
      client_id: oauthClientId,
      client_secret: this.loadClientSecret(),
      refresh_token: refreshToken,
      grant_type: 'refresh_token'
    });
    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString()
    });
    if (!res.ok) {
      throw new Error(`Falha ao renovar token OAuth (${res.status}). Reautentique sua conta.`);
    }
    const data = (await res.json()) as { access_token: string; expires_in: number };
    this.cachedAccessToken = {
      token: data.access_token,
      expiresAtMs: Date.now() + data.expires_in * 1000
    };
    return data.access_token;
  }

  /**
   * Starts Desktop Installed App OAuth 2.0 + PKCE flow on 127.0.0.1 loopback.
   */
  async startPkceInteractiveLogin(
    oauthClientId: string,
    openExternalUrl: (url: string) => Promise<void>
  ): Promise<string> {
    if (!oauthClientId) {
      throw new Error(
        'Defina gcp.oauthClientId em %APPDATA%\\DiefraAssistant\\config.v1.json para login OAuth de produção (no modo homologacao o simulador local já está ativo).'
      );
    }

    const codeVerifier = crypto.randomBytes(32).toString('base64url');
    const codeChallenge = crypto
      .createHash('sha256')
      .update(codeVerifier)
      .digest('base64url');
    const state = crypto.randomBytes(16).toString('hex');

    return new Promise<string>((resolve, reject) => {
      const server = http.createServer(async (req, res) => {
        try {
          const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
          const returnedState = reqUrl.searchParams.get('state');
          const code = reqUrl.searchParams.get('code');
          if (returnedState !== state || !code) {
            res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('Falha de validação OAuth state/code.');
            server.close();
            reject(new Error('OAuth callback inválido.'));
            return;
          }

          const addr = server.address();
          const port = typeof addr === 'object' && addr ? addr.port : 0;
          const redirectUri = `http://127.0.0.1:${port}/callback`;

          const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
              code,
              client_id: oauthClientId,
              client_secret: this.loadClientSecret(),
              redirect_uri: redirectUri,
              grant_type: 'authorization_code',
              code_verifier: codeVerifier
            }).toString()
          });
          if (!tokenRes.ok) {
            throw new Error(`Troca de código OAuth falhou (${tokenRes.status}).`);
          }
          const tokenJson = (await tokenRes.json()) as {
            access_token: string;
            refresh_token?: string;
            expires_in: number;
          };
          const userRes = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
            headers: { Authorization: `Bearer ${tokenJson.access_token}` }
          });
          const userInfo = (await userRes.json()) as { email?: string };
          const email = userInfo.email ?? 'admin@empresa.com.br';

          if (tokenJson.refresh_token) {
            this.saveRefreshToken(tokenJson.refresh_token, email);
          }
          this.cachedAccessToken = {
            token: tokenJson.access_token,
            expiresAtMs: Date.now() + tokenJson.expires_in * 1000
          };

          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end('<h3>Autenticação Diefra concluída. Você já pode voltar ao assistente.</h3>');
          server.close();
          resolve(email);
        } catch (e) {
          res.writeHead(500);
          res.end('Erro durante autenticação.');
          server.close();
          reject(e);
        }
      });

      server.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        const port = typeof addr === 'object' && addr ? addr.port : 0;
        const redirectUri = `http://127.0.0.1:${port}/callback`;
        const authUrl =
          `https://accounts.google.com/o/oauth2/v2/auth?` +
          new URLSearchParams({
            client_id: oauthClientId,
            redirect_uri: redirectUri,
            response_type: 'code',
            scope: OAUTH_SCOPES.join(' '),
            access_type: 'offline',
            prompt: 'consent',
            code_challenge: codeChallenge,
            code_challenge_method: 'S256',
            state
          }).toString();

        openExternalUrl(authUrl).catch((err) => {
          server.close();
          reject(err);
        });
      });
    });
  }
}
