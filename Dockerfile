FROM node:24-alpine AS base
WORKDIR /app
# O motor de migrações do Prisma depende do OpenSSL.
RUN apk add --no-cache openssl

# Dependências completas, código-fonte e cliente Prisma gerado: usado pelos gates.
FROM base AS dev
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npx prisma generate

FROM dev AS build
RUN npx tsc -p tsconfig.build.json

# Imagem do produto: dependências de produção, código compilado e migrações.
FROM base AS runtime
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY prisma ./prisma
COPY prisma.config.ts ./
COPY --from=build /app/dist ./dist
USER node
EXPOSE 3000
# Aplica as migrações pendentes e sobe o servidor.
CMD ["sh", "-c", "node_modules/.bin/prisma migrate deploy && exec node dist/server.js"]
