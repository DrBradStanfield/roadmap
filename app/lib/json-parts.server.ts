// Counts brackets and commas outside strings in the raw bytes, because parsing a list costs far more memory than its text.
export function partsWithin(body: Buffer, max: number): boolean {
  let parts = 0;
  for (let i = 0; i < body.length; i++) {
    const byte = body[i];
    if (byte === 0x22) {
      for (i = body.indexOf(0x22, i + 1); i !== -1 && escaped(body, i); i = body.indexOf(0x22, i + 1));
      if (i === -1) return true; // an open string: JSON.parse refuses it
    } else if ((byte === 0x2c || byte === 0x5b || byte === 0x7b) && ++parts > max) return false;
  }
  return true;
}

function escaped(body: Buffer, quote: number): boolean {
  let at = quote;
  while (body[at - 1] === 0x5c) at--;
  return (quote - at) % 2 === 1;
}
