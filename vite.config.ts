import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { images } from "./src/data";
import manifest from "./src/image-manifest.json";

export default defineConfig({
  plugins: [react(), {
    name: "preload-hero",
    transformIndexHtml() {
      const image = (manifest as Record<string, { variants: { src: string; width: number }[] }>)[images.hero];
      if (!image) return;
      return [{
        tag: "link",
        attrs: {
          rel: "preload", as: "image", fetchpriority: "high",
          imagesrcset: image.variants.map(({ src, width }) => `${src} ${width}w`).join(", "),
          imagesizes: "(max-width: 700px) 100vw, 50vw",
        },
        injectTo: "head-prepend",
      }];
    },
  }],
});
