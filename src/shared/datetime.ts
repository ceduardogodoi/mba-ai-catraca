// Datas do produto são lidas e mostradas no fuso fixo `-03:00`
// (America/Sao_Paulo não tem horário de verão). A conversão é aritmética sobre
// o instante: não depende do fuso do processo nem de `Intl`.

const OFFSET_MS = -3 * 60 * 60 * 1000;
const OFFSET_LABEL = "-03:00";

const LOCAL_INPUT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

type Parts = {
  year: string;
  month: string;
  day: string;
  hour: string;
  minute: string;
  second: string;
};

function pad(value: number, length = 2): string {
  return value.toString().padStart(length, "0");
}

// Os campos do relógio de parede em `-03:00`: desloca o instante e lê em UTC.
function localParts(date: Date): Parts {
  const shifted = new Date(date.getTime() + OFFSET_MS);
  return {
    year: pad(shifted.getUTCFullYear(), 4),
    month: pad(shifted.getUTCMonth() + 1),
    day: pad(shifted.getUTCDate()),
    hour: pad(shifted.getUTCHours()),
    minute: pad(shifted.getUTCMinutes()),
    second: pad(shifted.getUTCSeconds()),
  };
}

/**
 * Converte `AAAA-MM-DDTHH:MM` (campo `datetime-local`) em `Date`, lendo o
 * horário em `-03:00`. Devolve `null` para texto fora do formato ou data que
 * não existe (`2026-02-30T10:00`).
 */
export function parseLocalDateTime(text: string): Date | null {
  const match = LOCAL_INPUT.exec(text.trim());
  if (!match) {
    return null;
  }
  const [year, month, day, hour, minute] = match.slice(1).map(Number) as [
    number,
    number,
    number,
    number,
    number,
  ];
  const wallClock = new Date(0);
  // `setUTCFullYear` não reinterpreta anos de 0 a 99, ao contrário de
  // `Date.UTC`.
  wallClock.setUTCFullYear(year, month - 1, day);
  wallClock.setUTCHours(hour, minute, 0, 0);
  if (
    wallClock.getUTCFullYear() !== year ||
    wallClock.getUTCMonth() !== month - 1 ||
    wallClock.getUTCDate() !== day ||
    wallClock.getUTCHours() !== hour ||
    wallClock.getUTCMinutes() !== minute
  ) {
    return null;
  }
  return new Date(wallClock.getTime() - OFFSET_MS);
}

/** `05/12/2026 21:00`, no fuso `-03:00`. */
export function formatDateTime(date: Date): string {
  const p = localParts(date);
  return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}`;
}

/** `2026-12-05T21:00:00-03:00`, para a API de parceiros. */
export function toIsoWithOffset(date: Date): string {
  const p = localParts(date);
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}${OFFSET_LABEL}`;
}

/** `2026-12-05T21:00`, para preencher o campo `datetime-local` na edição. */
export function toLocalInputValue(date: Date): string {
  const p = localParts(date);
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}
