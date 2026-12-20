import type { Db } from "../db/prisma.js";

export type CurrentUser = {
  id: string;
  name: string;
  email: string;
  role: "PARTICIPANT" | "ORGANIZER";
};

// Ambiente tipado de toda a aplicação: `new Hono<AppEnv>()`.
export type AppEnv = {
  Variables: {
    db: Db;
    user: CurrentUser | null;
  };
};
