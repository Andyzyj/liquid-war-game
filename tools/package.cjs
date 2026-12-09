'use strict';
// Build both playable targets from the same source tree, with paths relative to
// the archive root so WeChat can import the minigame folder directly.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'),out=path.join(root,'交付');
fs.mkdirSync(out,{recursive:true});
execFileSync(process.execPath,[path.join(__dirname,'build-web.cjs')],{stdio:'inherit'});
const staging=fs.mkdtempSync(path.join(os.tmpdir(),'inktide-pack-'));
const archive=path.join(out,'液体战争-20关与局域网对战-v1.1.zip');
try {
  fs.cpSync(path.join(root,'wechat'),path.join(staging,'微信小游戏'),{recursive:true,filter:p=>!path.basename(p).startsWith('.')});
  const web=path.join(staging,'网页试玩');fs.mkdirSync(web);
  fs.copyFileSync(path.join(root,'墨潮实验室.html'),path.join(web,'液体战争.html'));
  fs.copyFileSync(path.join(__dirname,'lan-server.cjs'),path.join(web,'lan-server.cjs'));
  fs.writeFileSync(path.join(web,'启动局域网.command'),'#!/bin/sh\ncd -- "$(dirname -- "$0")" || exit 1\nexport PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"\nif ! command -v node >/dev/null; then echo "请安装 Node.js 18 或更新版本，再运行此启动器"; read -r answer; exit 1; fi\nnode lan-server.cjs "液体战争.html"\n',{mode:0o755});
  fs.writeFileSync(path.join(web,'启动局域网.cmd'),'@echo off\r\nchcp 65001 >nul\r\ncd /d "%~dp0"\r\nnode lan-server.cjs "液体战争.html"\r\npause\r\n');
  fs.copyFileSync(path.join(root,'使用说明.txt'),path.join(staging,'使用说明.txt'));
  const temp=path.join(staging,'pack.zip');
  const zipper = [
    'import pathlib, sys, zipfile',
    'root = pathlib.Path(sys.argv[1])',
    'with zipfile.ZipFile(sys.argv[2], "w", zipfile.ZIP_DEFLATED, compresslevel=9) as archive:',
    '    for name in ["微信小游戏", "网页试玩", "使用说明.txt"]:',
    '        path = root / name',
    '        for item in sorted(path.rglob("*")) if path.is_dir() else [path]:',
    '            if item.is_file(): archive.write(item, item.relative_to(root).as_posix())'
  ].join('\n');
  execFileSync(process.env.PYTHON || 'python3',['-c',zipper,staging,temp]);
  fs.copyFileSync(temp,archive);console.log(archive);
} finally {fs.rmSync(staging,{recursive:true,force:true});}
