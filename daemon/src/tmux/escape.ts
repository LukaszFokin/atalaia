// tmux control mode escapes bytes below 0x20 and the backslash as \ooo (three octal digits).
// Everything else arrives raw, so we work on Buffers to keep multi-byte UTF-8 intact.

const BACKSLASH = 0x5c;

export function decodeOctal(input: Buffer): Buffer {
  if (!input.includes(BACKSLASH)) return input;
  const out = Buffer.allocUnsafe(input.length);
  let o = 0;
  for (let i = 0; i < input.length; i++) {
    const b = input[i]!;
    if (b === BACKSLASH && i + 3 < input.length &&isOctal(input[i + 1]) && isOctal(input[i + 2]) && isOctal(input[i + 3])) {
      out[o++] = ((input[i + 1]! - 48) << 6) | ((input[i + 2]! - 48) << 3) | (input[i + 3]! - 48);
      i += 3;
    } else {
      out[o++] = b;
    }
  }
  return out.subarray(0, o);
}

function isOctal(b: number | undefined): boolean {
  return b !== undefined && b >= 48 && b <= 55;
}

/** Hex pairs for `send-keys -H`, which sends each byte as-is (UTF-8 safe). */
export function toHexKeys(bytes: Buffer): string {
  const parts: string[] = [];
  for (const b of bytes) parts.push(b.toString(16).padStart(2, '0'));
  return parts.join(' ');
}

/** Quote a value for a tmux command line sent over control mode. */
export function quoteArg(value: string): string {
  return "'" + value.replace(/'/g, `'\\''`) + "'";
}
