import { describe, expect, it } from "vitest";
import { readCsvRows } from "./readCsvRows";

const limits = { maxChunkBytes: 65536, maxFieldChars: 2048, maxColumns: 10, maxRows: 200000 };
async function* chunks(bytes: Uint8Array, size: number) {
  for (let offset = 0; offset < bytes.length; offset += size) yield bytes.subarray(offset, offset + size);
}
async function collect(text: string, size = 1) {
  const rows: string[][] = [];
  for await (const row of readCsvRows(chunks(new TextEncoder().encode(text), size), limits)) rows.push(row);
  return rows;
}
describe("bounded CSV reader", () => {
  it("handles split UTF-8, CRLF, escaped quotes and multiline fields", async () => {
    expect(await collect('\ufeffid,note\r\n1,"café, ""yes""\r\nnext"\r\n2,end')).toEqual([
      ["id", "note"], ["1", 'café, "yes"\r\nnext'], ["2", "end"]
    ]);
  });
  it("rejects malformed input and bounded fields", async () => {
    await expect(collect('a\n"unfinished')).rejects.toThrow("Invalid CSV");
    await expect(collect('a\n"x"oops')).rejects.toThrow("Invalid CSV");
    await expect(collect('a\n"x" "y"')).rejects.toThrow("Invalid CSV");
    await expect(collect("a\n" + "x".repeat(2049), 1024)).rejects.toThrow("field exceeds");
    const bad = async function* () { yield new Uint8Array([0xff]); };
    await expect(async () => { for await (const _row of readCsvRows(bad(), limits)) { /* consume */ } }).rejects.toThrow();
  });
  it("reads a synthetic 6 MiB source in bounded chunks without retaining rows", async () => {
    const line = `42,${"x".repeat(122)}\n`;
    const lineBytes = new TextEncoder().encode(line);
    const total = 6 * 1024 * 1024;
    async function* source() {
      // A bounded source emits complete records; the final partial record makes exactly 6 MiB.
      let remaining = total;
      while (remaining >= lineBytes.length) { remaining -= lineBytes.length; yield lineBytes; }
      if (remaining) yield new TextEncoder().encode("z".repeat(remaining));
    }
    let count = 0, first: string[] | undefined, last: string[] | undefined;
    for await (const row of readCsvRows(source(), limits)) { first ??= row; last = row; count++; }
    expect(first).toEqual(["42", "x".repeat(122)]);
    expect(count).toBe(Math.ceil(total / lineBytes.length));
    expect(last).toEqual(["z".repeat(total % lineBytes.length)]);
  });
});
