import fs from "node:fs";
import path from "node:path";
import { marked } from "marked";

export const dynamic = "force-static";
export const metadata = { title: "Methodology" };

/** Rendered at build time from docs/METHODOLOGY.md so the page and the repository documentation never diverge. */
export default function MethodologyPage() {
  const md = fs.readFileSync(path.join(process.cwd(), "docs", "METHODOLOGY.md"), "utf8");
  const html = marked.parse(md, { async: false }) as string;
  return <article className="prose-gixo mx-auto max-w-[900px]" dangerouslySetInnerHTML={{ __html: html }} />;
}
