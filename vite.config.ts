import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const SERVER = `localhost:${process.env.PORT ?? 3001}`;

export default defineConfig({
  root: r('./src/client'),
  build: {
    outDir: r('./dist/client'),
    emptyOutDir: true,
    rollupOptions: {
      input: {
        main: r('./src/client/index.html'),
        teacher: r('./src/client/teacher.html'),
        admin: r('./src/client/admin.html'),
        tutorial: r('./src/client/tutorial.html'),
      },
    },
  },
  server: {
    port: 5173,
    host: true, // reachable from teammates' devices on the same network
    proxy: {
      '/ws': { target: `ws://${SERVER}`, ws: true },
      '/admin/api': `http://${SERVER}`,
    },
  },
});
