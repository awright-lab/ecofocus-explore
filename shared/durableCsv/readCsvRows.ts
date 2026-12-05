/** Bounded UTF-8 CSV decoding for future private imports. This does not persist or authorize data. */
export interface CsvReadLimits {
  maxChunkBytes: number;
  maxFieldChars: number;
  maxColumns: number;
  maxRows: number;
}

/** Yields one nonempty record at a time. Callers must discard partial writes on error. */
export async function* readCsvRows(source: AsyncIterable<Uint8Array>, limits: CsvReadLimits): AsyncGenerator<string[]> {
  for (const value of Object.values(limits)) {
    if (!Number.isSafeInteger(value) || value < 1) throw new Error("Invalid CSV read limit.");
  }
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let field = "", row: string[] = [], state: "plain" | "quoted" | "closed" | "closed-space" = "plain";
  let skipLf = false, record = 1, count = 0, first = true;
  const hasOpenQuote = () => state === "quoted";
  const malformed = () => { throw new Error(`Invalid CSV at record ${record}, column ${row.length + 1}.`); };
  const append = (char: string) => {
    field += char;
    if (field.length > limits.maxFieldChars) throw new Error("CSV field exceeds the size limit.");
  };
  const pushCell = () => {
    if (row.length >= limits.maxColumns) throw new Error("CSV exceeds the column limit.");
    row.push(field.trim()); field = ""; state = "plain";
  };
  const pushRow = () => {
    const result = row; row = []; record++;
    if (!result.some(cell => cell.length > 0)) return undefined;
    if (++count > limits.maxRows) throw new Error("CSV exceeds the row limit.");
    return result;
  };
  function* consume(text: string): Generator<string[]> {
    for (let i = 0; i < text.length; i++) {
      const char = text[i];
      if (first) { first = false; if (char === "\ufeff") continue; }
      if (skipLf) { skipLf = false; if (char === "\n") continue; }
      if (state === "quoted") {
        if (char === '"') state = "closed"; else append(char);
      } else if (state === "closed" && char === '"') {
        append('"'); state = "quoted";
      } else if (char === ",") pushCell();
      else if (char === "\r" || char === "\n") {
        pushCell(); const completed = pushRow(); if (completed) yield completed;
        if (char === "\r") skipLf = true;
      } else if (char === '"') {
        if (state === "closed" || state === "closed-space" || field.trim()) malformed();
        state = "quoted";
      } else {
        if (state === "closed" || state === "closed-space") {
          if (char !== " " && char !== "\t") malformed();
          state = "closed-space";
        }
        append(char);
      }
    }
  }
  for await (const chunk of source) {
    if (!(chunk instanceof Uint8Array) || chunk.byteLength > limits.maxChunkBytes) throw new Error("CSV chunk exceeds the size limit.");
    yield* consume(decoder.decode(chunk, { stream: true }));
  }
  yield* consume(decoder.decode());
  if (hasOpenQuote()) malformed();
  pushCell(); const final = pushRow(); if (final) yield final;
}
