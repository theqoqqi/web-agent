import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
    plugins: [
        react(),
    ],
    server: {
        proxy: {
            "/ws": {
                target: "ws://127.0.0.1:3001",
                ws: true,
            },
            "/files": {
                target: "http://127.0.0.1:3001",
            },
            "/api": {
                target: "http://127.0.0.1:3001",
            },
        },
    },
    build: {
        outDir: "dist",
        emptyOutDir: true,
    },
});
