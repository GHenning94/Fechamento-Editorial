import { unzlibSync } from "fflate";

/** 0 = preto, 1 = branco. Lê a luminância média de um PNG exportado pelo InDesign. */
export function averageLuminance(bytes: Uint8Array): number | null {
  if (bytes.length < 8 || bytes[0] !== 0x89 || bytes[1] !== 0x50) return null;

  let offset = 8;
  let width = 0;
  let height = 0;
  let colorType = 2;
  const chunks: Uint8Array[] = [];

  while (offset + 8 <= bytes.length) {
    const length = readUint32(bytes, offset);
    offset += 4;
    const type = String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);
    offset += 4;
    const data = bytes.subarray(offset, offset + length);
    offset += length + 4;
    if (type === "IHDR" && data.length >= 10) {
      width = readUint32(data, 0);
      height = readUint32(data, 4);
      colorType = data[9];
    } else if (type === "IDAT") {
      chunks.push(data);
    } else if (type === "IEND") {
      break;
    }
  }

  if (width <= 0 || height <= 0 || chunks.length === 0) return null;
  const compressed = joinChunks(chunks);
  let raw: Uint8Array;
  try {
    raw = unzlibSync(compressed);
  } catch {
    return null;
  }

  const channels = colorType === 6 ? 4 : colorType === 0 || colorType === 4 ? 1 : 3;
  const stride = width * channels;
  if (raw.length < height * (stride + 1)) return null;

  let position = 0;
  const previous = new Uint8Array(stride);
  let total = 0;
  let count = 0;

  for (let y = 0; y < height; y++) {
    const filter = raw[position];
    position += 1;
    const row = raw.subarray(position, position + stride);
    position += stride;
    for (let x = 0; x < stride; x++) {
      const left = x >= channels ? row[x - channels] : 0;
      const up = previous[x];
      const upLeft = x >= channels ? previous[x - channels] : 0;
      let value = row[x];
      if (filter === 1) value = (value + left) & 255;
      else if (filter === 2) value = (value + up) & 255;
      else if (filter === 3) value = (value + Math.floor((left + up) / 2)) & 255;
      else if (filter === 4) value = (value + paeth(left, up, upLeft)) & 255;
      row[x] = value;
    }
    previous.set(row);

    for (let x = 0; x < width; x++) {
      const red = channels === 1 ? row[x] : row[x * channels];
      const green = channels === 1 ? row[x] : row[x * channels + 1];
      const blue = channels === 1 ? row[x] : row[x * channels + 2];
      total += relativeLuminance(red, green, blue);
      count += 1;
    }
  }

  return count > 0 ? total / count : null;
}

export function relativeLuminance(red: number, green: number, blue: number): number {
  const channel = (value: number): number => {
    const normalized = value / 255;
    return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(red) + 0.7152 * channel(green) + 0.0722 * channel(blue);
}

function paeth(left: number, up: number, upLeft: number): number {
  const estimate = left + up - upLeft;
  const distanceLeft = Math.abs(estimate - left);
  const distanceUp = Math.abs(estimate - up);
  const distanceUpLeft = Math.abs(estimate - upLeft);
  if (distanceLeft <= distanceUp && distanceLeft <= distanceUpLeft) return left;
  if (distanceUp <= distanceUpLeft) return up;
  return upLeft;
}

function readUint32(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0;
}

function joinChunks(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const joined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    joined.set(chunk, offset);
    offset += chunk.length;
  }
  return joined;
}
