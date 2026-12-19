import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../../..");

export default defineConfig({
  root,
  plugins: [tailwindcss(), react()],
  resolve: {
    alias: [
      { find: /^@\/_core\/auth$/, replacement: path.join(here, "mockAuth.ts") },
      { find: /^@shared\/atsEmployerSubmit$/, replacement: path.join(here, "atsEmployerSubmitCapture.ts") },
      { find: /^@\//, replacement: path.join(root, "client/src/") },
      { find: /^@shared\//, replacement: path.join(root, "shared/") },
    ],
  },
});
