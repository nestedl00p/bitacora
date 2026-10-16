import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Bitácora",
    short_name: "Bitácora",
    description: "Alquiler de maquinaria, paros y cobros en un solo lugar",
    lang: "es-SV",
    start_url: "/flota",
    display: "standalone",
    background_color: "#fafaf9",
    theme_color: "#b45309",
    icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" }],
  };
}
