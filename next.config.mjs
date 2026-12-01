/** @type {import("next").NextConfig} */
export default {
  poweredByHeader: false,
  // Conversor de HEIC (biblioteca grande, só no servidor): fica fora do bundle.
  serverExternalPackages: ["heic-convert"],
  // Anexos (PDF e imagens) sobem pelas server actions: até 40 MB por envio (ver LIMITE_ENVIO_MB em src/lib/dados.ts).
  experimental: { serverActions: { bodySizeLimit: "45mb" } },
};
