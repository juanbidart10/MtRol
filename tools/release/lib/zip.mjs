// Escritor/lector ZIP mínimo y determinista (sin dependencias). Sin ZIP64:
// falla cerrado si el archivo supera los límites del formato clásico.
import zlib from "node:zlib";

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_EOCD = 0x06054b50;
const FLAG_UTF8 = 0x0800;
const DOS_TIME = 0; // 00:00:00
const DOS_DATE = (0 << 9) | (1 << 5) | 1; // 1980-01-01: ZIP reproducible
const MAX32 = 0xffffffff;
const STORED_EXTENSIONS = Object.freeze([".png", ".jpg", ".jpeg", ".webp", ".webm", ".gif", ".mp3", ".mp4", ".ogg", ".m4a", ".woff", ".woff2", ".zip"]);

let crcTable = null;
function crc32(buf) {
  if (typeof zlib.crc32 === "function") return zlib.crc32(buf) >>> 0;
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function shouldStore(path) {
  const lower = path.toLowerCase();
  return STORED_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

/** entries: [{ path, data: Buffer }] en el orden dado. */
export function writeZip(entries) {
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const { path, data } of entries) {
    const name = Buffer.from(path, "utf8");
    const store = shouldStore(path);
    const body = store ? data : zlib.deflateRawSync(data, { level: 9 });
    const method = store ? 0 : 8;
    const crc = crc32(data);
    if (data.length >= MAX32 || body.length >= MAX32 || offset >= MAX32) throw new Error(`ZIP_TOO_LARGE: ${path} requiere ZIP64`);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(SIG_LOCAL, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(FLAG_UTF8, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    chunks.push(local, name, body);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(SIG_CENTRAL, 0);
    cd.writeUInt16LE((3 << 8) | 20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(FLAG_UTF8, 8);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt16LE(DOS_TIME, 12);
    cd.writeUInt16LE(DOS_DATE, 14);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(body.length, 20);
    cd.writeUInt32LE(data.length, 24);
    cd.writeUInt16LE(name.length, 28);
    cd.writeUInt16LE(0, 30);
    cd.writeUInt16LE(0, 32);
    cd.writeUInt16LE(0, 34);
    cd.writeUInt16LE(0, 36);
    cd.writeUInt32LE((0o100644 << 16) >>> 0, 38);
    cd.writeUInt32LE(offset, 42);
    central.push(cd, name);
    offset += local.length + name.length + body.length;
  }
  if (entries.length > 0xffff) throw new Error("ZIP_TOO_MANY_ENTRIES: requiere ZIP64");
  const cdBuf = Buffer.concat(central);
  if (offset + cdBuf.length >= MAX32) throw new Error("ZIP_TOO_LARGE: requiere ZIP64");
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(SIG_EOCD, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...chunks, cdBuf, eocd]);
}

/** Lee todas las entradas, verificando firma, método, tamaño y CRC. */
export function readZip(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 0xffff); i--) {
    if (buf.readUInt32LE(i) === SIG_EOCD) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("ZIP_NO_EOCD");
  const count = buf.readUInt16LE(eocd + 10);
  const cdSize = buf.readUInt32LE(eocd + 12);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (count === 0xffff || cdSize === MAX32 || cdOffset === MAX32) throw new Error("ZIP_ZIP64_UNSUPPORTED");
  const out = [];
  let p = cdOffset;
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== SIG_CENTRAL) throw new Error(`ZIP_BAD_CENTRAL_HEADER at ${p}`);
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const csize = buf.readUInt32LE(p + 20);
    const usize = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28);
    const xlen = buf.readUInt16LE(p + 30);
    const clen = buf.readUInt16LE(p + 32);
    const localOffset = buf.readUInt32LE(p + 42);
    const path = buf.subarray(p + 46, p + 46 + nlen).toString(flags & FLAG_UTF8 ? "utf8" : "latin1");
    p += 46 + nlen + xlen + clen;
    if (flags & 0x1) throw new Error(`ZIP_ENCRYPTED: ${path}`);
    if (csize === MAX32 || usize === MAX32 || localOffset === MAX32) throw new Error(`ZIP_ZIP64_UNSUPPORTED: ${path}`);
    if (buf.readUInt32LE(localOffset) !== SIG_LOCAL) throw new Error(`ZIP_BAD_LOCAL_HEADER: ${path}`);
    const lnlen = buf.readUInt16LE(localOffset + 26);
    const lxlen = buf.readUInt16LE(localOffset + 28);
    const start = localOffset + 30 + lnlen + lxlen;
    const body = buf.subarray(start, start + csize);
    let data;
    if (method === 0) data = Buffer.from(body);
    else if (method === 8) {
      try { data = zlib.inflateRawSync(body); } catch (err) { throw new Error(`ZIP_INFLATE_FAILED: ${path}: ${err.message}`); }
    } else throw new Error(`ZIP_UNSUPPORTED_METHOD ${method}: ${path}`);
    if (data.length !== usize) throw new Error(`ZIP_SIZE_MISMATCH: ${path}`);
    if (crc32(data) !== crc) throw new Error(`ZIP_CRC_MISMATCH: ${path}`);
    out.push({ path, data });
  }
  return out;
}
