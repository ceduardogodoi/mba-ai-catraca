import { afterEach, describe, expect, it, vi } from "vitest";
import { loadConfig } from "./config.js";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("loadConfig: gateway", () => {
  it("sem as variáveis, segue a tabela do brief: escala 1 e worker a cada 250 ms", () => {
    vi.stubEnv("GATEWAY_DELAY_SCALE", undefined);
    vi.stubEnv("GATEWAY_POLL_MS", undefined);
    const config = loadConfig();
    expect(config.gatewayDelayScale).toBe(1);
    expect(config.gatewayPollMs).toBe(250);
  });

  it("variável vazia vale como ausente", () => {
    vi.stubEnv("GATEWAY_DELAY_SCALE", "");
    vi.stubEnv("GATEWAY_POLL_MS", "");
    const config = loadConfig();
    expect(config.gatewayDelayScale).toBe(1);
    expect(config.gatewayPollMs).toBe(250);
  });

  it("lê a escala, inclusive zero e fração, e o intervalo do worker", () => {
    vi.stubEnv("GATEWAY_DELAY_SCALE", "0");
    vi.stubEnv("GATEWAY_POLL_MS", "20");
    expect(loadConfig()).toMatchObject({
      gatewayDelayScale: 0,
      gatewayPollMs: 20,
    });
    vi.stubEnv("GATEWAY_DELAY_SCALE", "0.05");
    expect(loadConfig().gatewayDelayScale).toBe(0.05);
  });

  it.each(["-1", "abc", "Infinity", "NaN"])(
    "recusa GATEWAY_DELAY_SCALE=%s",
    (value) => {
      vi.stubEnv("GATEWAY_DELAY_SCALE", value);
      expect(() => loadConfig()).toThrow("GATEWAY_DELAY_SCALE");
    },
  );

  it.each(["0", "-5", "1.5", "abc"])("recusa GATEWAY_POLL_MS=%s", (value) => {
    vi.stubEnv("GATEWAY_POLL_MS", value);
    expect(() => loadConfig()).toThrow("GATEWAY_POLL_MS");
  });
});

describe("loadConfig: chave de parceiro", () => {
  it("sem a variável, ou com ela vazia, vale a chave padrão", () => {
    vi.stubEnv("PARTNER_API_KEY", undefined);
    expect(loadConfig().partnerApiKey).toBe("pk_catraca_demo_2026");
    vi.stubEnv("PARTNER_API_KEY", "");
    expect(loadConfig().partnerApiKey).toBe("pk_catraca_demo_2026");
  });

  it("lê a chave de PARTNER_API_KEY", () => {
    vi.stubEnv("PARTNER_API_KEY", "pk_outra_chave");
    expect(loadConfig().partnerApiKey).toBe("pk_outra_chave");
  });
});
