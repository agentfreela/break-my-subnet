export function fromHex(hex) {
  const plain = hex.replace(/^0x/, '');
  return Uint8Array.from({ length: plain.length / 2 }, (_, i) => parseInt(plain.slice(2 * i, 2 * i + 2), 16));
}

export function reader(hex) {
  const bytes = fromHex(hex);
  const view = new DataView(bytes.buffer);
  let at = 0;
  const take = (size) => {
    if (at + size > bytes.length) throw new RangeError(`The value ends at byte ${bytes.length}, before the ${size} bytes read at ${at}.`);
    at += size;
    return at - size;
  };
  const read = {
    u8: () => bytes[take(1)],
    bool: () => bytes[take(1)] !== 0,
    u16: () => view.getUint16(take(2), true),
    i16: () => view.getInt16(take(2), true),
    u32: () => view.getUint32(take(4), true),
    u64: () => Number(view.getBigUint64(take(8), true)),
    compact() {
      const first = read.u8();
      const mode = first & 3;
      if (mode === 0) return first >> 2;
      if (mode === 1) return (first >> 2) | (read.u8() << 6);
      if (mode === 2) return ((first >> 2) | (read.u8() << 6) | (read.u8() << 14) | (read.u8() << 22)) >>> 0;
      throw new RangeError('This list is longer than any subnet can have.');
    },
    list: (item) => Array.from({ length: read.compact() }, () => item(read)),
    pair: () => [read.u16(), read.u16()],
    account: () => Array.from(bytes.subarray(take(32), at), (byte) => byte.toString(16).padStart(2, '0')).join(''),
  };
  return read;
}

export const u16Hex = (value) => [value & 255, value >> 8].map((byte) => byte.toString(16).padStart(2, '0')).join('');
