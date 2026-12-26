// Copia o worker e as fontes padrão do pdf.js para /public/pdfjs (mesma versão do pacote).
// Usado pela tela de impressão direta do pedido.
import { cpSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const root = dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json"));
const out = join(process.cwd(), "public", "pdfjs");
mkdirSync(out, { recursive: true });
cpSync(join(root, "build", "pdf.worker.min.mjs"), join(out, "pdf.worker.min.mjs"));
cpSync(join(root, "standard_fonts"), join(out, "standard_fonts"), { recursive: true });
