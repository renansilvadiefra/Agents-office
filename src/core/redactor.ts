const SECRET_PATTERNS: RegExp[] = [
  /Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi,
  /\bya29\.[A-Za-z0-9\-._~+/]+/g,
  /\bAIza[0-9A-Za-z\-_]{20,}/g,
  /\b1\/\/[0-9A-Za-z\-_]{20,}/g,
  /\bGOCSPX-[0-9A-Za-z\-_]{15,}/g
];

const SENSITIVE_KEYS = new Set([
  'password',
  'ephemeralpassword',
  'temporarypassword',
  'authorization',
  'accesstoken',
  'access_token',
  'refreshtoken',
  'refresh_token',
  'idtoken',
  'id_token',
  'clientsecret',
  'client_secret',
  'codeverifier',
  'code_verifier',
  'apikey',
  'api_key'
]);

export function redactString(input: string, dynamicSecrets: string[] = []): string {
  let out = input;
  for (const secret of dynamicSecrets) {
    if (secret && secret.length >= 6) {
      out = out.split(secret).join('[REDACTED]');
    }
  }
  for (const pattern of SECRET_PATTERNS) {
    out = out.replace(pattern, '[REDACTED]');
  }
  return out;
}

export function redactObject<T>(value: T, dynamicSecrets: string[] = []): T {
  if (value === null || value === undefined) {
    return value;
  }
  if (typeof value === 'string') {
    return redactString(value, dynamicSecrets) as unknown as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactObject(item, dynamicSecrets)) as unknown as T;
  }
  if (typeof value === 'object') {
    const result: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEYS.has(key.toLowerCase())) {
        result[key] = '[REDACTED]';
      } else {
        result[key] = redactObject(val, dynamicSecrets);
      }
    }
    return result as T;
  }
  return value;
}
