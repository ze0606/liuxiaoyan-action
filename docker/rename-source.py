#!/usr/bin/env python3
"""Rename 刘晓艳 -> 郑雅馨 across the Godot source tree.

The published build ships as a compiled PCK; this keeps the source in sync so a
future re-export produces the same name. The mp3 asset file is renamed too,
which changes its res:// path length, so its .import file is regenerated with a
matching md5-based import path (Godot derives <name>-<md5(res://path)>.ext).
"""
import hashlib, os, re, sys, shutil

ROOT = '/vol8/1000/docker/liuxiaoyan-action/godot'
OLD = '刘晓艳'
NEW = '郑雅馨'
OLD_B = OLD.encode()
NEW_B = NEW.encode()

TEXT_EXT = {'.gd', '.godot', '.cfg', '.md', '.html', '.json', '.import', '.txt', '.mjs', '.js'}


def rename_file(path: str, dry=False) -> str:
    """Rename a file whose name contains OLD, updating its .import sibling."""
    name = os.path.basename(path)
    if OLD not in name:
        return path
    new_name = name.replace(OLD, NEW)
    new_path = os.path.join(os.path.dirname(path), new_name)
    print(f'  file: {name} -> {new_name}')
    if dry:
        return new_path

    # .import files embed the res:// path and an md5-derived import path.
    import_path = path[:-len('.import')] if path.endswith('.import') else path
    if import_path.endswith('.import'):
        import_path = import_path[:-len('.import')]
    if import_path != path:
        # renaming the .import file itself
        pass

    src = path
    if src.endswith('.import'):
        with open(src, 'rb') as f:
            body = f.read().decode('utf-8')
        old_res = f'res://assets/voice/{name[:-len(".import")]}' if name.endswith('.import') else None
        new_res = old_res.replace(OLD, NEW) if old_res else None
        if old_res:
            # Godot's import path suffix = md5 of the res:// source path
            suffix = hashlib.md5(new_res.encode()).hexdigest()
            base = new_res.split('/')[-1]
            ext = os.path.splitext(base)[1]
            new_dest = f'res://.godot/imported/{base[:-len(ext)]}-{suffix}{ext}str'
            body = body.replace(old_res, new_res)
            body = re.sub(r'(res://\.godot/imported/)[^"]*', rf'\g<1>{base[:-len(ext)]}-{suffix}{ext}str', body)
            body = body.replace(OLD, NEW)
            with open(src, 'w', encoding='utf-8') as f:
                f.write(body)
            print(f'    .import res path -> {new_res}')
            print(f'    .import dest     -> {new_dest}')
        os.rename(src, new_path)
        return new_path

    os.rename(path, new_path)
    return new_path


def main():
    changed = []
    for dirpath, dirnames, filenames in os.walk(ROOT):
        for fn in filenames:
            p = os.path.join(dirpath, fn)
            if fn.endswith(OLD + '.mp3'):
                changed.append(rename_file(p))
                continue
            if fn.endswith(OLD + '.mp3.import'):
                changed.append(rename_file(p))
                continue
            ext = os.path.splitext(fn)[1]
            if ext in TEXT_EXT:
                try:
                    with open(p, 'rb') as f:
                        b = f.read()
                except Exception:
                    continue
                n = b.count(OLD_B)
                if n:
                    with open(p, 'wb') as f:
                        f.write(b.replace(OLD_B, NEW_B))
                    print(f'  {os.path.relpath(p, ROOT)}: {n} replaced')
                    changed.append(p)
    print(f'\n{len(changed)} files changed')
    return 0


if __name__ == '__main__':
    sys.exit(main())
