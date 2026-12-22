# 资产收件箱

把下载/生成的资源丢这个目录，然后跑：

```bash
node tools/glb-audit.mjs
```

看到 `✔ PASS` 或 `△ WARN` 就告诉我；`✖ FAIL` 按提示在 Blender 重导出（见下）。

## 目录约定

```
assets/incoming/
  *.glb                    模型（我会挑、改名、移进 assets/models/）
  *.png / *.jpg            贴图、图标、立绘、概念图（文件名带组号，如 g4-op-vulcan.png）
  notes.txt                可选：来源链接 + 作者 + 许可，方便我写致谢页
```

**文件名里带关键词，audit 会自动套用对应预算：**

| 文件名含 | 判为 | 面数上限 | 体积上限 | 必须有骨骼 |
|---|---|---|---|---|
| `soldier` `operator` `char` `enemy` | 角色 | 60,000 | 12MB | ✅ |
| `rifle` `gun` `weapon` `pistol` `smg` | 武器 | 30,000 | 8MB | — |
| `crate` `barrel` `container` `prop` `wall` | 道具 | 20,000 | 6MB | — |
| 其他 | 自动 | 60,000 | 10MB | — |

## FAIL 了怎么办（Blender 三步）

1. `File → Import → glTF 2.0 (.glb/.gltf)`
2. 选中物体，右下角 `N` 面板确认 `Dimensions` 高度 ≈ 1.8（角色）
3. `File → Export → glTF 2.0`：
   - 格式选 **glTF Binary (.glb)**
   - **不要勾** `Compression`（Draco）—— 本项目没装 decoder，勾了就白屏
   - **不要勾** `WebP` / KTX2 贴图
   - `Images` 选 `Automatic`，贴图上限 2048

## 许可底线（必须记）

| 许可 | 能不能用 | 要不要署名 |
|---|---|---|
| CC0 / Public Domain | ✅ | 不用 |
| CC BY | ✅ | **要**，把作者名写进 `notes.txt` |
| CC BY-SA | ⚠ 尽量避开 | 要，且衍生作品必须同协议（会传染整个项目）|
| CC BY-NC | ❌ | 本项目不是纯非商业 |
| CC BY-ND | ❌ | 不许改，等于不能用 |
| Standard / Royalty-Free（付费） | 看条款 | 一般不用 |

**别下带"Fan Art"、"Ripped from XXX"、角色名/游戏名的模型** —— 那是别人从游戏里扒的，
用了就是直接侵权，和"不抄三角洲素材"是同一条红线。
