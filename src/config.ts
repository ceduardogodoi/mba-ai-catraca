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

export type Config = {
  databaseUrl: string;
  port: number;
  dbPoolMax: number;
};

export function loadConfig(): Config {
  return {
    databaseUrl: required("DATABASE_URL"),
    port: integer("PORT", 3000),
    dbPoolMax: integer("DB_POOL_MAX", 20),
  };
}
