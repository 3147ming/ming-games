# 搜打撤 真实采样音效出处与许可（Q2-real）

本目录 `assets/audio/{gunshots,mech,jump}/*.ogg` 全部为 CC0 1.0 Universal（公有领域，免署名可商用）真实录音切分/归一化处理版本。
离线处理：单声道 44.1kHz，60Hz 高通、16kHz 低通，末端 20~45ms 淡出，峰值归一化（枪声 -2 dBFS / 换弹约 -3.3~-4.5 dBFS），Vorbis q5 编码。

## 1. gunshots/（22 条真实枪声变体）
来源平台：Freesound（检索时显式限定 license="Creative Commons 0"），除 pistol_2 外均为 Freesound CC0 录音；pistol_2 为 OpenGameArt kurt CC0 .22 手枪实录。

| 文件 | 原始来源 | 原页 |
|---|---|---|
| rifle_1.ogg, rifle_2.ogg | Freesound #725850（实枪射击录音，同段两发不同变体） | https://freesound.org/s/725850/ |
| rifle_3.ogg | Freesound #414826（实枪单发饱满录音） | https://freesound.org/s/414826/ |
| sniper_1.ogg | Freesound #540824（步枪/大口径靶场单发，截取干净前段） | https://freesound.org/s/540824/ |
| sniper_2.ogg | Freesound #351777（大口径长混响尾枪声） | https://freesound.org/s/351777/ |
| sniper_3.ogg | Freesound #524738（大口径低沉轰鸣长枪声） | https://freesound.org/s/524738/ |
| shotgun_1.ogg | Freesound #865991（AA12 自动霰弹枪实录切单发） | https://freesound.org/s/865991/ |
| shotgun_2.ogg | Freesound #159710（Mossberg 500A 霰弹枪单发+泵动，AnthonyChan0） | https://freesound.org/s/159710/ |
| shotgun_3.ogg | Freesound #619041（霰弹枪低沉轰鸣） | https://freesound.org/s/619041/ |
| mg_1.ogg | Freesound #161003（机枪单发，洪亮中低频） | https://freesound.org/s/161003/ |
| mg_2.ogg | Freesound #486049（重机枪单发，含低频 23%） | https://freesound.org/s/486049/ |
| mg_3.ogg | Freesound #482121（轻机枪短脆单发） | https://freesound.org/s/482121/ |
| mg_4.ogg | Freesound #482122（同系列机枪另一发） | https://freesound.org/s/482122/ |
| smg_1.ogg | Freesound #567612（冲锋枪实录单发，高瞬态） | https://freesound.org/s/567612/ |
| smg_2.ogg | Freesound #616757（冲锋枪/卡宾短促单发） | https://freesound.org/s/616757/ |
| smg_3.ogg | Freesound #842997（轻型自动武器单发） | https://freesound.org/s/842997/ |
| pistol_1.ogg | Freesound #157970（手枪靶场单发） | https://freesound.org/s/157970/ |
| pistol_2.ogg | OpenGameArt "Gunshots" 作者 kurt，22 Pistol.wav 切单发（CC0） | https://opengameart.org/content/gunshots |
| pistol_3.ogg | Freesound #628335（手枪实射单发） | https://freesound.org/s/628335/ |
| suppressed_1.ogg | Freesound #693855（FN FNX .45 + SilencerCo Osprey 消音实枪） | https://freesound.org/s/693855/ |
| suppressed_2.ogg | Freesound #855656（消音手枪单发实录） | https://freesound.org/s/855656/ |
| suppressed_3.ogg | Freesound #384685（Silenced Gunshot 3，闷噗声） | https://freesound.org/s/384685/ |

## 2. mech/（换弹与切枪机械金属实录）
| 文件 | 来源 |
|---|---|
| mag_out.ogg（拔匣 0~0.30s 段内金属拔匣声）、mag_in.ogg（插匣卡入）、bolt.ogg（拉栓上膛） | 同一把步枪实录：OpenGameArt "Gun reload sounds" 作者 SpringySpringo，assaultriflereload1_0.wav，CC0 1.0，https://opengameart.org/content/gun-reload-sounds |
| swap.ogg（切枪轻快金属碰击） | 由 mag_in 同源片段微调（低增益） |

## 3. jump/（跳跃起落声）
| 文件 | 来源 |
|---|---|
| jump_takeoff.ogg（起跳蹬地+轻低频冲击） | 原始脚步声 OpenGameArt "Different steps on wood, stone, leaves, gravel and mud" 作者 TinyWorlds，stone01.ogg（CC0 1.0），https://opengameart.org/content/different-steps-on-wood-stone-leaves-gravel-and-mud |
| jump_land.ogg（重踏混凝土 + 78Hz 50ms 物理衰减冲击补强，非持续电子音） | 同上 stone01.ogg（CC0 1.0） |
