// Runs the Worker in the Workers runtime under `cf dev`, and builds it for `cf deploy`.
import { defineConfig } from "vite";
import { cloudflare } from "@cloudflare/vite-plugin";

export default defineConfig({
  plugins: [cloudflare()],
});
