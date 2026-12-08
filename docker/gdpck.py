"""Godot 4.5.1 PCK (GDPC) packer/unpacker — proven by byte-identical round-trip.

Format (reverse-engineered and verified against the shipped pack):
  header, 112 bytes:
      0  u32 magic 'GDPC'
      4  u32 pack_format_version (3)
      8  u32 engine_major, 12 engine_minor, 16 engine_patch
     20  u32 pack_flags (2)
     24  u64 file_base (112)      <- data section starts here
     32  u64 dir_offset (absolute)
     40..112 reserved (zero)
  data section: entries laid out sequentially, each start aligned to 16 bytes;
      directory offsets are RELATIVE to file_base. Layout order is independent
      of directory order (directory is path-sorted).
  directory (at dir_offset):
      u32 file_count
      per entry: u32 path_len | path[path_len] | u64 off | u64 size | md5[16] | u32 flags
"""
import struct, hashlib

HEADER_SIZE = 112
ALIGN = 16


def parse_pack(buf):
    assert buf[0:4] == b'GDPC', 'not a GDPC pack'
    file_base, = struct.unpack_from('<Q', buf, 24)
    dir_offset, = struct.unpack_from('<Q', buf, 32)
    pos = dir_offset
    count, = struct.unpack_from('<I', buf, pos); pos += 4
    entries = []
    for _ in range(count):
        plen, = struct.unpack_from('<I', buf, pos); pos += 4
        raw_path = bytes(buf[pos:pos + plen]); pos += plen
        off, = struct.unpack_from('<Q', buf, pos); pos += 8
        size, = struct.unpack_from('<Q', buf, pos); pos += 8
        md5 = bytes(buf[pos:pos + 16]); pos += 16
        flags, = struct.unpack_from('<I', buf, pos); pos += 4
        entries.append(dict(raw_path=raw_path, off=off, size=size, md5=md5, flags=flags))
    assert pos == len(buf), f'dir does not end at EOF: {pos} != {len(buf)}'
    for e in entries:
        e['data'] = bytes(buf[file_base + e['off']: file_base + e['off'] + e['size']])
        assert hashlib.md5(e['data']).digest() == e['md5'], f'md5 mismatch {e["raw_path"]!r}'
    return dict(header=bytes(buf[:HEADER_SIZE]), file_base=file_base, entries=entries)


def build_pack(header, entries, data_by_index):
    """Rebuild a pack. Data is laid out in ascending original-offset order;
    the directory keeps its original (path-sorted) order with recomputed offsets."""
    out = bytearray(header[:HEADER_SIZE].ljust(HEADER_SIZE, b'\x00'))

    order = sorted(range(len(entries)), key=lambda i: entries[i]['off'])
    new_off = {}
    cur = 0
    for i in order:
        new_off[i] = cur
        blob = data_by_index[i]
        out += blob
        cur += len(blob)
        pad = (-cur) % ALIGN
        out += b'\x00' * pad
        cur += pad

    dir_offset = len(out)
    dirb = bytearray(struct.pack('<I', len(entries)))
    for i, e in enumerate(entries):
        blob = data_by_index[i]
        dirb += struct.pack('<I', len(e['raw_path']))
        dirb += e['raw_path']
        dirb += struct.pack('<Q', new_off[i])
        dirb += struct.pack('<Q', len(blob))
        dirb += hashlib.md5(blob).digest()
        dirb += struct.pack('<I', e['flags'])
    out += dirb
    struct.pack_into('<Q', out, 32, dir_offset)
    return bytes(out)


if __name__ == '__main__':
    orig = open('/tmp/pck.bin', 'rb').read()
    p = parse_pack(orig)
    rebuilt = build_pack(p['header'], p['entries'], [e['data'] for e in p['entries']])
    print('entries:', len(p['entries']))
    print('orig size  :', len(orig))
    print('rebuilt    :', len(rebuilt))
    print('BYTE-IDENTICAL ROUND-TRIP:', rebuilt == orig)
    if rebuilt != orig:
        n = min(len(orig), len(rebuilt))
        shown = 0
        for i in range(n):
            if orig[i] != rebuilt[i]:
                print('diff at', i, hex(orig[i]), hex(rebuilt[i]))
                shown += 1
                if shown >= 8: break
        print('total len diff:', len(orig) - len(rebuilt))
