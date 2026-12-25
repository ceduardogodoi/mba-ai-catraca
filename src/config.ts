import { DEFAULT_PARTNER_API_KEY } from "./features/parceiros/auth.js";

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Variável de ambiente obrigatória ausente: ${name}`);
  }
  return value;
}

function integer(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") {
    return fallback;
  }
  const value = Number(raw);
  if (!Number.isInteger(value)) {
    throw new Error(`Variável de ambiente ${name} precisa ser um inteiro`);
  }
  return value;
}

function nonNegative(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") {
    return fallback;
  }
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(
      `Variável de ambiente ${name} precisa ser um número maior ou igual a zero`,
    );
  }
  return value;
}

export type Config = {
  databaseUrl: string;
  port: number;
  dbPoolMax: number;
  /** Multiplica o atraso do gateway simulado; `1` segue a tabela do brief. */
  gatewayDelayScale: number;
  /** Intervalo do worker do gateway, em milissegundos. */
  gatewayPollMs: number;
  /** Chave da API de parceiros; o padrão é a documentada no README. */
  partnerApiKey: string;
};

export function loadConfig(): Config {
  const gatewayPollMs = integer("GATEWAY_POLL_MS", 250);
  if (gatewayPollMs < 1) {
    throw new Error(
      "Variável de ambiente GATEWAY_POLL_MS precisa ser maior ou igual a 1",
    );
  }
  return {
    databaseUrl: required("DATABASE_URL"),
    port: integer("PORT", 3000),
    dbPoolMax: integer("DB_POOL_MAX", 20),
    // Sem as variáveis, o gateway segue a tabela do brief. Só os testes
    // encurtam o atraso.
    gatewayDelayScale: nonNegative("GATEWAY_DELAY_SCALE", 1),
    gatewayPollMs,
    // Sem a variável (ou com ela vazia), vale a chave padrão do README.
    partnerApiKey: process.env.PARTNER_API_KEY || DEFAULT_PARTNER_API_KEY,
  };
}
