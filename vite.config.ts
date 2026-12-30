import { defineConfig } from 'vite';
import basicSsl from '@vitejs/plugin-basic-ssl';

const disableSsl = process.env.VITE_DISABLE_SSL === '1';

export default defineConfig({
  plugins: disableSsl ? [] : [basicSsl()],
  server: {
    host: true,
    port: 5173,
    strictPort: true,
  },
  preview: {
    host: true,
    port: 4173,
  },
});
