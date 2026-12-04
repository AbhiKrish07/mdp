import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';
import { defineConfig } from 'vite';

const api = process.env.SIM_API_URL ?? 'http://127.0.0.1:8710';
const proxy = {
  '/api': { target: api, changeOrigin: true },
  '/assets/robot': { target: api, changeOrigin: true },
  '/ws': { target: api, changeOrigin: true, ws: true },
};

export const appConfig = (port: number) =>
  defineConfig({
    plugins: [react(), tailwind()],
    server: { port, strictPort: true, host: 'localhost', proxy },
    preview: { port: port - 1000, strictPort: true, host: 'localhost', proxy },
    build: { chunkSizeWarningLimit: 1600 },
  });
