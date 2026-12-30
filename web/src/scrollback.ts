/** Whether terminal output holds ESC[3J, "erase the scrollback". */
export function clearsScrollback(bytes: Uint8Array): boolean {
  for (let i = 0; i + 3 < bytes.length; i++) {
    if (bytes[i] === 0x1b && bytes[i + 1] === 0x5b && bytes[i + 2] === 0x33 && bytes[i + 3] === 0x4a) return true;
  }
  return false;
}
