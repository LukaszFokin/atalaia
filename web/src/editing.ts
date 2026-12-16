// Edição de texto como no resto do Mac (o preset "Natural Text Editing" do iTerm). O terminal não
// conhece ⌘ nem ⌥ como teclas de edição: cada atalho vira a sequência que o readline, o zsh e o
// Claude Code já entendem.

type Keyish = Pick<KeyboardEvent, 'key' | 'metaKey' | 'altKey' | 'ctrlKey' | 'shiftKey'>;

/** Os bytes que o atalho de edição manda ao terminal, ou null quando não é um deles. */
export function editingInput(e: Keyish): string | null {
  if (e.ctrlKey || e.shiftKey) return null; // ⇧ fica com a seleção; ⌃ já é do terminal
  const cmd = e.metaKey && !e.altKey;
  const opt = e.altKey && !e.metaKey;
  if (!cmd && !opt) return null;
  // e.key, não e.code: no teclado compacto, fn+⌫ chega como Delete com code Backspace.
  const key = e.key;
  if (cmd) {
    switch (key) {
      case 'Backspace':
        return '\x15'; // ⌃U: apaga do cursor até o começo da linha
      case 'Delete':
        return '\x0b'; // ⌃K: apaga do cursor até o fim da linha
      case 'ArrowLeft':
        return '\x01'; // ⌃A: começo da linha
      case 'ArrowRight':
        return '\x05'; // ⌃E: fim da linha
    }
    return null;
  }
  switch (key) {
    case 'Backspace':
      return '\x17'; // ⌃W: apaga a palavra anterior
    case 'Delete':
      return '\x1bd'; // Esc d: apaga a próxima palavra
    case 'ArrowLeft':
      return '\x1bb'; // Esc b: palavra anterior
    case 'ArrowRight':
      return '\x1bf'; // Esc f: próxima palavra
  }
  return null;
}
