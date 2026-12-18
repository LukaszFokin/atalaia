// Which language colors a file, by its name: its extension, or a known name such as Dockerfile.

import { LanguageDescription } from '@codemirror/language';
import { languages } from '@codemirror/language-data';

export function languageOf(path: string): LanguageDescription | null {
  return LanguageDescription.matchFilename(languages, path.split('/').pop() ?? path);
}
