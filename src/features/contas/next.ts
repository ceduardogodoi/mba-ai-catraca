// Barra invertida (navegadores a leem como `/`) e caracteres de controle:
// abaixo de U+0020 e U+007F. Navegadores descartam TAB, CR e LF ao interpretar
// uma URL, então `/<TAB>/example.com` viraria `//example.com`; e CR, LF e NUL
// nem são aceitos em um cabeçalho `Location`.
// biome-ignore lint/suspicious/noControlCharactersInRegex: a regra é sobre eles.
const FORBIDDEN = /[\\\u0000-\u001f\u007f]/;

function isLocalPath(value: string): boolean {
  return (
    value.startsWith("/") && !value.startsWith("//") && !FORBIDDEN.test(value)
  );
}

/**
 * Valida o `next` do login. Só vale caminho local: começa com `/`, não começa
 * com `//` e não tem barra invertida nem caractere de controle, nem depois de
 * decodificado da URL. Qualquer outro valor devolve `null`, sem lançar erro.
 */
export function safeNext(value: unknown): string | null {
  if (typeof value !== "string" || !isLocalPath(value)) {
    return null;
  }
  // O valor pode chegar ainda codificado (`/%09/...`), inclusive mais de uma
  // vez: decodifica até estabilizar e confere cada forma.
  let current = value;
  for (let i = 0; i < 5; i++) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(current);
    } catch {
      return null;
    }
    if (decoded === current) {
      return value;
    }
    if (!isLocalPath(decoded)) {
      return null;
    }
    current = decoded;
  }
  return null;
}
