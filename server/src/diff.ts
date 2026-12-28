/**
 * Lightweight line-level unified diff generator (zero external deps).
 */
export function createUnifiedDiff(fileName: string, before: string, after: string): string {
  const a = before.replace(/\r\n/g, "\n").split("\n");
  const b = after.replace(/\r\n/g, "\n").split("\n");
  if (before === after) return "";

  const header = [`--- a/${fileName}`, `+++ b/${fileName}`, `@@ -1,${a.length} +1,${b.length} @@`];
  const out: string[] = [...header];
  const maxLen = Math.max(a.length, b.length);
  for (let i = 0; i < maxLen; i++) {
    const la = a[i];
    const lb = b[i];
    if (la === lb) {
      out.push(` ${la ?? ""}`);
    } else {
      if (la !== undefined) out.push(`-${la}`);
      if (lb !== undefined) out.push(`+${lb}`);
    }
  }
  return out.join("\n") + "\n";
}
