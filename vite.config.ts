import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
    build: {
        chunkSizeWarningLimit: 1500,
        rollupOptions: {
            output: {
                manualChunks: {
                    react: ["react", "react-dom", "react-router-dom"],
                    charts: ["chart.js", "react-chartjs-2"],
                    excel: ["exceljs", "@e965/xlsx"],
                    utils: [
                        "axios",
                        "date-fns",
                        "papaparse",
                        "react-toastify",
                        "lucide-react",
                    ],
                },
            },
        },
    },
    plugins: [
        react(),
        VitePWA({
            registerType: "autoUpdate",
            devOptions: {
                enabled: true,
            },
            workbox: {
                maximumFileSizeToCacheInBytes: 3 * 1024 * 1024, // 3 MiB
                globPatterns: ["**/*.{js,css,html,ico,png,svg}"],
                cleanupOutdatedCaches: true,
            },
            manifest: {
                name: "AGOS",
                short_name: "AGOS",
                display: "standalone",
                background_color: "#ffffff",
                theme_color: "#ffffff",
                icons: [
                    {
                        src: "/agos.png",
                        sizes: "1000x1000",
                        type: "image/png",
                    },
                ],
            },
        }),
    ],
});
