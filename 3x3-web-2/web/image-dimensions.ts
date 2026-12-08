/** 画素数ガードの上限（5000 万画素） */
const MAX_IMAGE_PIXELS = 50_000_000;
/** ヘッダ読み取り時に 1 回の file.slice で読む最大バイト数 */
const HEADER_CHUNK_BYTES = 65536;
/** JPEG ヘッダ走査の上限（細切れマーカー / 連続 0xFF による DoS 防止） */
const MAX_JPEG_MARKERS = 1024;
const MAX_JPEG_SCAN_BYTES = 2 * 1024 * 1024;
const MAX_JPEG_FILL_BYTES = 1024;

/**
 * Blob の指定範囲を必要に応じて追加読みするヘッダリーダーを作る。
 * ファイル全体は読まず、要求された範囲を含む 64KB 単位のチャンクだけを読む。
 */
function createHeaderReader(file: Blob) {
  let chunkStart = 0;
  let chunk = new DataView(new ArrayBuffer(0));
  return async (offset: number, length: number): Promise<DataView | null> => {
    if (offset < 0 || offset + length > file.size) return null;
    if (
      offset < chunkStart ||
      offset + length > chunkStart + chunk.byteLength
    ) {
      chunkStart = offset;
      chunk = new DataView(
        await file
          .slice(offset, offset + Math.max(length, HEADER_CHUNK_BYTES))
          .arrayBuffer(),
      );
    }
    return new DataView(chunk.buffer, offset - chunkStart, length);
  };
}

/**
 * JPEG のマーカーをセグメント長に従って辿り、SOF（C0〜CF、ただし C4・C8・CC を除く）から寸法を読む。
 * SOS より前に SOF が見つからない場合や、構造が壊れている場合は null を返す。
 */
async function readJpegDimensions(
  read: ReturnType<typeof createHeaderReader>,
): Promise<{ width: number; height: number } | null> {
  let offset = 2;
  let markers = 0;
  let fillBytes = 0;
  while (offset < MAX_JPEG_SCAN_BYTES && markers < MAX_JPEG_MARKERS) {
    const header = await read(offset, 2);
    if (!header || header.getUint8(0) !== 0xff) return null;
    const marker = header.getUint8(1);
    // 0xFF の連続はフィルバイト（上限付きで読み飛ばす）
    if (marker === 0xff) {
      fillBytes += 1;
      if (fillBytes > MAX_JPEG_FILL_BYTES) return null;
      offset += 1;
      continue;
    }
    // SOS より前にバイトスタッフィング 0x00 が出現した場合は不正
    if (marker === 0x00) return null;
    markers += 1;
    // 長さを持たない単独マーカー（TEM・RST0〜7）は 2 バイト進める
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }
    // SOS・EOI に到達した時点で SOF が無ければ寸法不明
    if (marker === 0xda || marker === 0xd9) return null;
    const lengthView = await read(offset + 2, 2);
    if (!lengthView) return null;
    const length = lengthView.getUint16(0);
    if (length < 2) return null;
    const isSof =
      marker >= 0xc0 &&
      marker <= 0xcf &&
      marker !== 0xc4 &&
      marker !== 0xc8 &&
      marker !== 0xcc;
    if (isSof) {
      // SOF の中身: 精度 (1) ・高さ (2) ・幅 (2)
      const sof = await read(offset + 4, 5);
      if (!sof || length < 7) return null;
      return { height: sof.getUint16(1), width: sof.getUint16(3) };
    }
    offset += 2 + length;
  }
  return null;
}

/**
 * 画像のヘッダだけを読んで寸法を返す。対応形式は PNG・JPEG・WebP（VP8 / VP8L / VP8X）・GIF・BMP。
 * 寸法を判定できない場合は null を返す（呼び出し側でデコード前に拒否する）。
 */
export async function readImageDimensions(
  file: Blob,
): Promise<{ width: number; height: number } | null> {
  const read = createHeaderReader(file);
  const head = await read(0, Math.min(32, file.size));
  if (!head) return null;
  const n = head.byteLength;
  // PNG: 89 50 4E 47 0D 0A 1A 0A の後に IHDR (49 48 44 52) の幅・高さ
  if (
    n >= 24 &&
    head.getUint32(0) === 0x89504e47 &&
    head.getUint32(4) === 0x0d0a1a0a &&
    head.getUint32(12) === 0x49484452
  ) {
    return { width: head.getUint32(16), height: head.getUint32(20) };
  }
  // JPEG: FF D8
  if (n >= 4 && head.getUint16(0) === 0xffd8) {
    return readJpegDimensions(read);
  }
  // WebP: "RIFF" ???? "WEBP" の後に最初のチャンク（VP8L は 25 バイト〜、VP8/VP8X は 30 バイト〜）
  if (
    n >= 25 &&
    head.getUint32(0) === 0x52494646 &&
    head.getUint32(8) === 0x57454250
  ) {
    const fourcc = head.getUint32(12);
    // VP8X: キャンバス幅 - 1・高さ - 1 を 24 bit リトルエンディアンで保持
    if (fourcc === 0x56503858 && n >= 30) {
      const w = head.getUint16(24, true) | (head.getUint8(26) << 16);
      const h = head.getUint16(27, true) | (head.getUint8(29) << 16);
      return { width: w + 1, height: h + 1 };
    }
    // VP8 (非可逆): スタートコード 9D 01 2A の後に 14 bit の幅・高さ
    if (
      fourcc === 0x56503820 &&
      n >= 30 &&
      head.getUint32(23) >>> 8 === 0x9d012a
    ) {
      return {
        width: head.getUint16(26, true) & 0x3fff,
        height: head.getUint16(28, true) & 0x3fff,
      };
    }
    // VP8L (可逆): シグネチャ 0x2F の後に 14 bit の幅 - 1・高さ - 1
    if (fourcc === 0x5650384c && head.getUint8(20) === 0x2f) {
      const bits = head.getUint32(21, true);
      return {
        width: (bits & 0x3fff) + 1,
        height: ((bits >>> 14) & 0x3fff) + 1,
      };
    }
    return null;
  }
  // GIF: "GIF8" の後に論理画面の幅・高さ（リトルエンディアン）
  if (n >= 10 && head.getUint32(0) === 0x47494638) {
    return { width: head.getUint16(6, true), height: head.getUint16(8, true) };
  }
  // BMP: "BM" の後の DIB ヘッダ（BITMAPCOREHEADER は 16 bit、それ以外は 32 bit 符号付き）
  if (n >= 26 && head.getUint16(0) === 0x424d) {
    if (head.getUint32(14, true) === 12) {
      return {
        width: head.getUint16(18, true),
        height: head.getUint16(20, true),
      };
    }
    return {
      width: Math.abs(head.getInt32(18, true)),
      height: Math.abs(head.getInt32(22, true)),
    };
  }
  return null;
}

/**
 * デコード前に画像の寸法をヘッダから判定し、巨大画像や判定不能な形式を拒否する（原則 ③ Fail-fast）。
 */
export async function checkImagePixelCount(
  file: Blob,
  maxPixels = MAX_IMAGE_PIXELS,
): Promise<void> {
  const size = await readImageDimensions(file);
  if (!size) {
    throw new Error(
      "画像の形式または寸法を判別できません（PNG・JPEG・WebP・GIF・BMP を選択してください）。",
    );
  }
  const { width, height } = size;
  if (width === 0 || height === 0) {
    throw new Error("画像の寸法が不正です（幅または高さが0）。");
  }
  if (width * height > maxPixels) {
    throw new Error(
      `画像サイズが大きすぎます（${width}×${height}、最大5000万画素以内）。`,
    );
  }
}
