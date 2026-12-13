import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const bffTarget = process.env.BFF_TARGET ??
  `http://127.0.0.1:${process.env.BFF_PORT ?? "3000"}`;

export default defineConfig({
  plugins: [react()],
  publicDir: "../docs",
  server: {
    proxy: {
      "/api": { target: bffTarget },
      "/ws/images": { target: bffTarget, ws: true },
      "/ws/events": { target: bffTarget, ws: true },
    },
  },
});
