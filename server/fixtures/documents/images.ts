import { crc32, deflateSync } from "node:zlib";
import sharp from "sharp";

export const locationMarker = "fixture-location";
const xmp = `<x:xmpmeta xmlns:x="adobe:ns:meta/">${locationMarker}</x:xmpmeta>`;

function pngChunk(type: "iTXt" | "tEXt" | "zTXt", data: Buffer) {
  const chunk = Buffer.alloc(data.length + 12);
  chunk.writeUInt32BE(data.length);
  chunk.write(type, 4, "ascii");
  data.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4);
  return chunk;
}

export async function imageFixture(format: "jpeg" | "png", tagged = true) {
  const image = sharp({
    create: { width: 8, height: 4, channels: 3, background: "#448899" },
  });
  if (!tagged) return image.toFormat(format).toBuffer();
  const bytes = await image
    .withMetadata({ orientation: 6 })
    .withExifMerge({
      IFD3: {
        GPSLatitudeRef: "N",
        GPSLatitude: "0/1 0/1 0/1",
        GPSLongitudeRef: "E",
        GPSLongitude: "0/1 0/1 0/1",
      },
    })
    .withXmp(xmp)
    .toFormat(format)
    .toBuffer();
  if (format === "jpeg") return bytes;

  // Add all three text chunk types before IEND independently of libvips'
  // choice of compression for the image's XMP.
  return Buffer.concat([
    bytes.subarray(0, -12),
    pngChunk("tEXt", Buffer.from(`Location\0${locationMarker}`)),
    pngChunk("iTXt", Buffer.from(`Place\0\0\0\0\0${locationMarker}`)),
    pngChunk("zTXt", Buffer.concat([
      Buffer.from("Position\0\0"), deflateSync(locationMarker),
    ])),
    bytes.subarray(-12),
  ]);
}
