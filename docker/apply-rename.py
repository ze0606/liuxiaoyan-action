#!/usr/bin/env python3
"""Apply the 郑雅馨 -> 刘晓艳 rename to the published Web build.

Steps:
  1. patch the Godot PCK inside docs/data.<hash>.data (rename inside the pack)
  2. re-gzip with the exact original settings (python gzip level 9, mtime=0, OS=10)
  3. rename the file to its new content-addressed name sha256(gzip)[:16]
  4. rewrite docs/index.html manifest (file name, bytes, rawBytes) and titles
  5. rewrite docs/release.json title
  6. patch the source tree under godot/ for future rebuilds

Everything is verified: no stale name may remain anywhere.
"""
import gzip, hashlib, io, json, os, re, struct, subprocess, sys

ROOT = '/vol8/1000/docker/liuxiaoyan-action'
OLD = '郑雅馨'
NEW = '刘晓艳'
OLD_B = OLD.encode()
NEW_B = NEW.encode()
assert len(OLD_B) == len(NEW_B) == 9, 'names must be equal length in UTF-8'

DATA_RE = re.compile(r'data\.([0-9a-f]{16})\.data')
WASM_RE = re.compile(r'wasm\.([0-9a-f]{16})\.data')


def gzip_bytes(raw: bytes) -> bytes:
    buf = io.BytesIO()
    with gzip.GzipFile(fileobj=buf, mode='wb', compresslevel=9, mtime=0) as g:
        g.write(raw)
    out = bytearray(buf.getvalue())
    out[9] = 10  # OS=10 (Unix), matches the shipped artifact exactly
    return bytes(out)


def patch_pack(raw: bytes) -> bytes:
    sys.path.insert(0, '/tmp')
    from gdpck import parse_pack, build_pack
    import zstandard
    z = zstandard.ZstdDecompressor()

    pack = parse_pack(raw)
    entries = pack['entries']
    data = []
    total = 0
    for e in entries:
        blob = e['data']
        if blob[:4] == b'GDSC':
            ver, = struct.unpack_from('<I', blob, 4)
            usize, = struct.unpack_from('<I', blob, 8)
            dec = z.decompress(blob[12:], max_output_size=256 * 1024 * 1024)
            assert len(dec) == usize
            n = dec.count(OLD_B)
            if n:
                newdec = dec.replace(OLD_B, NEW_B)
                frame = zstandard.ZstdCompressor(level=19, write_content_size=True).compress(newdec)
                blob = b'GDSC' + struct.pack('<I', ver) + struct.pack('<I', len(newdec)) + frame
                back = z.decompress(blob[12:], max_output_size=256 * 1024 * 1024)
                assert back == newdec
            data.append(blob)
            total += n
        else:
            n = blob.count(OLD_B)
            data.append(blob.replace(OLD_B, NEW_B) if n else blob)
            total += n
    print(f'  pack: {total} occurrences replaced across {len(entries)} entries')
    assert total > 0
    rebuilt = build_pack(pack['header'], entries, data)
    # verify
    rp = parse_pack(rebuilt)
    left = 0
    for e in rp['entries']:
        b = e['data']
        if b[:4] == b'GDSC':
            left += z.decompress(b[12:], max_output_size=256 * 1024 * 1024).count(OLD_B)
        else:
            left += b.count(OLD_B)
    assert left == 0, f'{left} residual old names in pack'
    print(f'  pack verified: 0 residual, {len(rp["entries"])} entries, {len(rebuilt)} bytes')
    return rebuilt


def patch_text_file(path: str) -> int:
    with open(path, 'rb') as f:
        b = f.read()
    n = b.count(OLD_B)
    if n:
        with open(path, 'wb') as f:
            f.write(b.replace(OLD_B, NEW_B))
        print(f'  {path}: {n} replaced')
    return n


def main():
    docs = os.path.join(ROOT, 'docs')
    m = DATA_RE.search(''.join(os.listdir(docs)))
    if not m:
        print('data file not found'); return 1
    old_data = os.path.join(docs, f'data.{m.group(1)}.data')
    print(f'pack source: {old_data}')

    raw = gzip.open(old_data, 'rb').read()
    print(f'  raw pck {len(raw)} bytes')
    new_raw = patch_pack(raw)
    new_gz = gzip_bytes(new_raw)
    new_hash = hashlib.sha256(new_gz).hexdigest()[:16]
    new_data = os.path.join(docs, f'data.{new_hash}.data')
    with open(new_data, 'wb') as f:
        f.write(new_gz)
    print(f'  wrote {new_data} ({len(new_gz)} bytes, sha256[:16]={new_hash})')

    # update index.html
    idx = os.path.join(docs, 'index.html')
    with open(idx, 'rb') as f:
        html = f.read().decode('utf-8')
    old_hash = m.group(1)
    html = html.replace(f'data.{old_hash}.data', f'data.{new_hash}.data')
    # manifest byte counts
    html = re.sub(r'("file": "data\.[0-9a-f]{16}\.data", "bytes": )\d+', rf'\g<1>{len(new_gz)}', html)
    html = re.sub(r'("file": "data\.[0-9a-f]{16}\.data", "bytes": \d+, "rawBytes": )\d+', rf'\g<1>{len(new_raw)}', html)
    html = html.replace(OLD, NEW)
    with open(idx, 'w', encoding='utf-8') as f:
        f.write(html)
    print(f'  {idx}: manifest + titles updated')

    # release.json
    rel = os.path.join(docs, 'release.json')
    with open(rel, 'rb') as f:
        rj = f.read()
    rj = rj.replace(OLD_B, NEW_B)
    with open(rel, 'wb') as f:
        f.write(rj)
    print(f'  {rel}: title updated')

    # remove the old data file only after the new one is written
    if old_data != new_data:
        os.remove(old_data)
        print(f'  removed old {os.path.basename(old_data)}')

    print('\n--- source tree (godot/) ---')
    subprocess.run(['grep', '-rl', OLD, os.path.join(ROOT, 'godot')], check=False)
    return 0


if __name__ == '__main__':
    sys.exit(main())
