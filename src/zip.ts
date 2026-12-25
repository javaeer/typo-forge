// 零依赖 ZIP 打包（store，不压缩）—— 产物一键下载
// 确定性：固定 DOS 时间戳（1980-01-01），同内容同字节，便于哈希比对
import * as fs from 'fs';
import * as path from 'path';

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c >>> 0;
  }
  return t;
})();

export function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export interface ZipEntry {
  name: string;      // 包内路径（用 / 分隔）
  data: Buffer;
}

export function buildZip(entries: ZipEntry[]): Buffer {
  if (entries.length > 0xffff) {
    throw new Error(`ZIP 条目数超出上限：${entries.length}（最多 65535）`);
  }
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  const seen = new Set<string>();
  let offset = 0;
  const DOS_TIME = 0;
  const DOS_DATE = 0x0021;   // 1980-01-01

  for (const e of entries) {
    const norm = e.name.replace(/\\/g, '/');
    if (!norm || norm.startsWith('/') || /^[a-zA-Z]:/.test(norm) || norm.split('/').includes('..') || norm.includes('\0')) {
      throw new Error(`ZIP 条目路径非法：${e.name}`);
    }
    if (seen.has(norm)) {
      throw new Error(`ZIP 条目重名：${norm}`);
    }
    seen.add(norm);
    const name = Buffer.from(norm, 'utf-8');
    if (name.length > 0xffff) throw new Error(`ZIP 文件名过长：${norm}`);
    if (e.data.length > 0xffffffff) throw new Error(`ZIP 单文件超过 4GB 上限：${norm}`);
    if (offset > 0xffffffff) throw new Error('ZIP 总大小超过 4GB 上限');
    const crc = crc32(e.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);          // version needed
    local.writeUInt16LE(0x0800, 6);      // flags: UTF-8 文件名
    local.writeUInt16LE(0, 8);           // method: store
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(e.data.length, 18);
    local.writeUInt32LE(e.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, name, e.data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);        // version made by
    central.writeUInt16LE(20, 6);        // version needed
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(DOS_TIME, 12);
    central.writeUInt16LE(DOS_DATE, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(e.data.length, 20);
    central.writeUInt32LE(e.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);        // extra
    central.writeUInt16LE(0, 32);        // comment
    central.writeUInt16LE(0, 34);        // disk
    central.writeUInt16LE(0, 36);        // internal attrs
    central.writeUInt32LE(0, 38);        // external attrs
    central.writeUInt32LE(offset, 42);   // local header offset
    centrals.push(central, name);

    offset += local.length + name.length + e.data.length;
    if (offset > 0xffffffff) throw new Error('ZIP 总大小超过 4GB 上限');
  }

  const centralBuf = Buffer.concat(centrals);
  if (offset + centralBuf.length > 0xffffffff) throw new Error('ZIP 总大小超过 4GB 上限');
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...locals, centralBuf, eocd]);
}

/** 把目录打成一个 zip（有意仅收一级文件；产物目录为扁平结构） */
export function zipDir(dir: string): Buffer {
  const files = fs.readdirSync(dir)
    .filter((f) => fs.statSync(path.join(dir, f)).isFile())
    .sort();
  return buildZip(files.map((f) => ({ name: f, data: fs.readFileSync(path.join(dir, f)) })));
}
