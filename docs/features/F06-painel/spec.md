# Spec: F06 Painel

| | |
|---|---|
| Feature | F06 |
| Wave | 4 (paralela, com F04 e F05) |
| PRD | [docs/PRD.md](../../PRD.md), regra R12, critérios F06-C01 a F06-C07 e os critérios cross-feature X-09 e X-10 |

## Escopo

Entrega o painel do evento na página de gestão, com os seis números de R12. É uma feature só de leitura.

Fica de fora: gráficos, exportação, histórico e atualização em tempo real. Recarregar a página mostra o estado novo.

## Consome

| De | O quê | Onde |
|---|---|---|
| F02 | `sections/dashboard-section.tsx` e `SectionProps` | F06 é a dona do arquivo e troca o conteúdo |
| F02 | `EventRecord`; a guarda de dono, que já protege a página de gestão | `src/features/eventos/` |
| F02 | `formatCents` | `src/shared/money.ts` |
| F03 | `availableSeats` | `src/features/compra/seats.ts` |
| F03 | Ingresso: `status`, `pricePaidCents`, `checkedInAt` | modelo `Ticket` |
| F03 | `createTestTicket` | `src/test/tickets.ts` |

## Provê

A pasta da feature é `src/features/painel/`.

```ts
// src/features/painel/dashboard.ts
export type Dashboard = {
  confirmed: number;      // Confirmados
  pending: number;        // Pendentes
  checkIns: number;       // Check-ins
  availableSeats: number; // Vagas disponíveis
  revenueCents: number;   // Receita
  refunded: number;       // Estornados
};

export async function getDashboard(db: Db, event: EventRecord): Promise<Dashboard>;
```

A feature não tem rota própria e não altera `src/app.tsx`: o painel aparece dentro da página de gestão, que F02 já protege com a guarda de dono.

## Decisões técnicas

1. **Os números são calculados na leitura, a partir dos ingressos.** Não há contador nem tabela de resumo. Foi um contador divergente que fez a primeira tentativa do produto somar estorno como receita.
2. **Uma leitura consistente.** `getDashboard` faz as consultas dentro de uma transação com isolamento `REPEATABLE READ`, para os seis números virem do mesmo instante do banco. Sem isso, uma compra entre duas consultas poderia mostrar confirmados e vagas que não fecham.
3. **Vagas disponíveis vêm de `availableSeats`, de F03.** O painel não refaz a conta de vagas: é a regra 1 de domínio do `AGENTS.md`. Os outros cinco números são contagens e uma soma por status, que não são cálculo de vaga.
4. **Receita é a soma de `price_paid_cents` dos ingressos `CONFIRMED`.** Nunca preço atual vezes quantidade: o preço pode ter mudado entre as compras (R03).
5. **O painel não filtra por canal.** Ingressos da vitrine e da API entram nas mesmas contas.
6. **Cada número em um elemento identificável**, para a conferência por comando: `<dd data-metric="...">`.

## Modelo de dados

Nenhuma tabela ou coluna nova. Sem migração.

## Tela

### Definição dos números

| Rótulo | `data-metric` | Definição |
|---|---|---|
| `Confirmados` | `confirmed` | Ingressos `CONFIRMED`, com ou sem check-in |
| `Pendentes` | `pending` | Ingressos `PENDING` |
| `Check-ins` | `check-ins` | Ingressos `CONFIRMED` com `checked_in_at` preenchido |
| `Vagas disponíveis` | `available-seats` | `availableSeats(db, event)`: zero em evento cancelado |
| `Receita` | `revenue` | Soma de `price_paid_cents` dos `CONFIRMED`, formatada por `formatCents` |
| `Estornados` | `refunded` | Ingressos `REFUNDED` |

### Seção `Painel`

Mantém o `<section>` e o `<h2>Painel</h2>`. Mostra uma lista de definição (`<dl>`) com os seis pares, nesta ordem, cada um como `<dt>Rótulo</dt><dd data-metric="chave">valor</dd>`. Os rótulos são literais do brief. A receita aparece como `R$ 0,00`, com espaço comum.

A seção aparece em qualquer status do evento: rascunho, publicado e cancelado.

## Regras e casos de borda

- **Check-in em ingresso não confirmado não conta.** Um ingresso `REFUNDED` com a marca de check-in conta em Estornados, não em Check-ins nem em Confirmados.
- **Recusados e cancelados** não entram em nenhum dos seis números, mas liberam vaga.
- **Evento cancelado:** Vagas disponíveis é zero, mesmo com lotação livre.
- **Evento sem ingressos:** zeros, `R$ 0,00` e Vagas disponíveis igual à lotação.
- **Outro organizador (R13):** a página de gestão responde como evento inexistente antes de a seção ser montada. `getDashboard` nunca é chamada para um evento que não seja do usuário.
- **Só o evento da página:** toda consulta filtra por `event_id`.

## Estratégia de testes

Todos contra o Postgres real, com `createTestEvent` e `createTestTicket`.

| Alvo | O que cobre |
|---|---|
| `getDashboard` | Evento vazio; um ingresso de cada status; confirmados com e sem check-in; ingresso estornado com marca de check-in; receita com preços diferentes; receita sem pendentes, recusados, cancelados e estornados; os dois canais; evento cancelado com vagas zero; ingressos de outro evento ignorados |
| Consistência | Painel lido durante uma rajada de compras: em toda leitura, confirmados mais pendentes mais vagas disponíveis é igual à lotação |
| Seção | Os seis rótulos literais, na ordem, com os `data-metric`; receita formatada; presente em rascunho, publicado e cancelado |
| Página de gestão | Painel só para o dono; outro organizador, visitante e participante não recebem nenhum número |
