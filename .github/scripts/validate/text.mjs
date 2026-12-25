// Small helpers shared by the checks.

export const UTF8_BOM = Buffer.from([0xef, 0xbb, 0xbf]);

export function startsWithBom(bytes) {
  return bytes.subarray(0, 3).equals(UTF8_BOM);
}

// The bytes as text, or null when they are not valid UTF-8. A byte-order mark
// at the start is left out of the text.
export function decodeUtf8(bytes) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

// The number of the line that holds position `index` of `text`.
export function lineOf(text, index) {
  let line = 1;
  for (let at = text.indexOf('\n'); at !== -1 && at < index; at = text.indexOf('\n', at + 1)) line++;
  return line;
}

export function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// A value as it would be written in JSON, for error messages.
export function describe(value) {
  return value === undefined ? 'nothing' : JSON.stringify(value);
}
