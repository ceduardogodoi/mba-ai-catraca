-- CreateEnum
CREATE TYPE "TicketChannel" AS ENUM ('WEB', 'PARTNER');

-- CreateEnum
CREATE TYPE "TicketStatus" AS ENUM ('PENDING', 'CONFIRMED', 'DECLINED', 'CANCELLED', 'REFUNDED');

-- CreateEnum
CREATE TYPE "GatewayOutcome" AS ENUM ('APPROVED', 'DECLINED');

-- CreateTable
CREATE TABLE "tickets" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "event_id" TEXT NOT NULL,
    "channel" "TicketChannel" NOT NULL,
    "buyer_user_id" TEXT,
    "buyer_email" TEXT NOT NULL,
    "status" "TicketStatus" NOT NULL DEFAULT 'PENDING',
    "price_paid_cents" INTEGER NOT NULL,
    "checked_in_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "tickets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "simulated_gateway_charges" (
    "id" TEXT NOT NULL,
    "ticket_id" TEXT NOT NULL,
    "outcome" "GatewayOutcome" NOT NULL,
    "due_at" TIMESTAMPTZ(3) NOT NULL,
    "delivered_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "simulated_gateway_charges_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "tickets_code_key" ON "tickets"("code");

-- CreateIndex
CREATE INDEX "tickets_event_id_status_idx" ON "tickets"("event_id", "status");

-- CreateIndex
CREATE INDEX "tickets_buyer_user_id_idx" ON "tickets"("buyer_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "simulated_gateway_charges_ticket_id_key" ON "simulated_gateway_charges"("ticket_id");

-- CreateIndex
CREATE INDEX "simulated_gateway_charges_delivered_at_due_at_idx" ON "simulated_gateway_charges"("delivered_at", "due_at");

-- AddForeignKey
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "events"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_buyer_user_id_fkey" FOREIGN KEY ("buyer_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "simulated_gateway_charges" ADD CONSTRAINT "simulated_gateway_charges_ticket_id_fkey" FOREIGN KEY ("ticket_id") REFERENCES "tickets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Acrescentado à mão: o Prisma não declara CHECK no schema. É a única edição
-- manual desta migração (spec da F03, modelo de dados).
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_price_paid_cents_check" CHECK ("price_paid_cents" > 0);
