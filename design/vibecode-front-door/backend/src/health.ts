import { existsSync } from "node:fs";

let pendingQuery: Promise<void> | undefined;

export async function checkDatabase(): Promise<void> {
  // Match scripts/prisma-setup.sh: templates without a schema have no database.
  if (!existsSync(new URL("../prisma/schema.prisma", import.meta.url))) return;

  // Reuse the app's client; a missing or ungenerated client must fail closed.
  const clientModule = "./prisma";
  pendingQuery ??= (async () => {
    const { prisma } = await import(clientModule);
    await prisma.$queryRaw`SELECT 1`;
  })().finally(() => {
    pendingQuery = undefined;
  });

  // Bound the response, and share unfinished work so probes cannot queue queries.
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      pendingQuery,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Database health check timed out")), 1000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
