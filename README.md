# 液体战争 · 墨潮实验室

v1.1 · 20 关单机战役 · 2–4 人局域网对抗

用鼠标拖动或触屏引导墨潮。联机时可用双指分流，绕侧同化对手、抢占补给泵，并利用闸门和潮流改变路线。最后一队存活时获胜，打满两分钟则按剩余墨量排名。游戏提供科技与水墨两套画面。

## 网页试玩

克隆仓库或下载 ZIP 后，双击 [墨潮实验室.html](墨潮实验室.html) 即可离线进入单机战役。

网页联机需要一台安装了 Node.js 18 或更新版本的电脑。在仓库根目录运行以下命令。

```sh
node tools/lan-server.cjs
```

所有玩家连接同一个 Wi-Fi，在浏览器打开终端显示的同一个「手机」地址。房主选择「局域网联机 → 创建房间」，其余玩家搜索并加入。默认端口为 `8787`，可通过环境变量 `INK_PORT` 修改。

## 微信小游戏

在微信开发者工具中导入 [`wechat/`](wechat/) 目录。工程预设游客 AppID，可用于本地导入。真机预览时选择有权限的小游戏 AppID，确保所有手机在同一 Wi-Fi 上运行同一版本。微信端使用局域网 UDP，网页端使用本地 Node 服务，每局玩家使用同一端。

## 源码与构建

| 路径 | 内容 |
| --- | --- |
| [`web/`](web/) | 网页入口、单机关卡、样式和素材 |
| [`wechat/`](wechat/) | 微信小游戏入口、共享模拟与联机模块 |
| [`tools/`](tools/) | 网页构建、打包、局域网服务和测试 |

在仓库根目录运行以下命令。

```sh
node tools/build-web.cjs  # 同步共享素材与模块并重建单文件 HTML
node tools/package.cjs    # 需要 Python 3，在交付/ 生成完整 ZIP
```

单文件 HTML 由构建脚本生成，方便直接试玩。修改游戏时请编辑源码，再重新构建。

## 本地验证

```sh
node tools/qa-levels.cjs
node tools/qa-battle.cjs
node tools/qa-room.cjs
```

安装 Playwright 和它自带的 Chromium 后，还可运行 `node tools/qa-wechat.cjs` 和 `node tools/qa-lan-field.cjs`，检查微信运行时模拟和联机战场渲染。

字体使用 Noto Serif CJK SC 子集，许可见 [SIL Open Font License 1.1](web/assets/ink-song-license.txt)。
