/**
 * Low-Poly 程序化模型工厂
 *
 * 全部造型由内置几何体拼装 + `flatShading` 出效果，零外部贴图 / 模型文件。
 * 模块边界：本文件允许 `import THREE`（渲染层专用）。
 *
 * 朝向约定：模型一律"面朝 -Z"建模，与 THREE 相机默认前向一致，
 * 逻辑角 angle → 场景 yaw 的换算见 `yawFromAngle`。
 *
 * 尺寸约定：config 中的尺寸以"米"为单位，建模时统一乘 `VIEW3D.metersToUnits`。
 */

import * as THREE from '../vendor/three.module.js';
import { VIEW3D, PALETTE3D, WEAPONS, ARMORS, RARITY, SURFACE3D, PBR3D, GROUND3D, VM_HANDS, ENEMY_RIG_MAP, CRANE_MODEL } from './config.js';
import { bakeSurface, normalFromHeight, bytesChecksum, tileNoise } from './surfaces.js';
import { loadGLB, glbLambert, assetUrl } from './assets.js';
// W7：地面顶点高程读同一份地形真值，避免"渲染起伏"与"逻辑高程"各算一套而漂移。
import { terrainHeightAt } from './mapgen.js';
// C1-01 v2：地面乘色查 MAP_LOOK（纯函数，零 THREE），建图时乘一次
import { lookForMap } from './grade3d.js';
// 尺寸真值单独成文件（零 three 依赖）：3D 枪模与战前改枪台的 2D 线稿读同一份，避免两表漂移
import { VM_PARAMS, resolvedBarrel } from './vmparams.js';

/** 米 → 场景单位的换算系数（见 config.VIEW3D 的单位说明） */
const U = VIEW3D.metersToUnits;

/**
 * 米 → 场景单位。
 * @param {number} meters 米
 * @returns {number} 场景单位
 */
export function u(meters) {
  return meters * U;
}

/**
 * 逻辑朝向角 → 场景 yaw。
 * 逻辑 (x, y) 映射为场景 (x, h, y)，前向 (cos a, 0, sin a)。
 * @param {number} angle 逻辑朝向弧度
 * @returns {number} 绕 Y 轴的 yaw
 */
export function yawFromAngle(angle) {
  return -Math.PI / 2 - angle;
}

/**
 * 创建一个 Low-Poly 材质。
 *
 * 默认仍是廉价的 MeshLambertMaterial（角色、道具等数量多的对象）。
 * 传 `standard: true` 时改用 MeshStandardMaterial：带粗糙度 / 金属度并接收场景环境贴图，
 * 用于地面、墙体、掩体箱这类**大面积表面** —— 这是画面从"塑料感"变成"有材质"的关键。
 * @param {string} color 颜色
 * @param {object} opts 附加参数
 *   { emissive, transparent, opacity, phong, shininess, specular,
 *     standard, roughness, metalness, envIntensity, flat, normalMap, normalScale }
 * @returns {THREE.Material} 材质
 */
export function lowPolyMat(color, opts = {}) {
  const params = {
    color: new THREE.Color(color),
    flatShading: opts.flat !== false,
  };
  if (opts.emissive) params.emissive = new THREE.Color(opts.emissive);
  if (opts.emissiveIntensity != null) params.emissiveIntensity = opts.emissiveIntensity;
  if (opts.transparent) {
    params.transparent = true;
    params.opacity = opts.opacity != null ? opts.opacity : 1;
  }
  if (opts.map) params.map = opts.map;
  // 顶点色必须在**构造时**声明：先 new 再赋 material.vertexColors 不会重建 program，
  // USE_COLOR 宏永远不定义，顶点色被静默忽略（地面斑驳曾经整批失效就是这个原因）。
  if (opts.vertexColors) params.vertexColors = true;

  if (opts.standard) {
    params.roughness = opts.roughness != null ? opts.roughness : 0.85;
    params.metalness = opts.metalness != null ? opts.metalness : 0.0;
    params.envMapIntensity = opts.envIntensity != null ? opts.envIntensity : VIEW3D.envIntensity;
    // P12 细节通道：凹凸 / 粗糙度贴图只在 Standard 分支挂（Lambert 不支持 roughnessMap）。
    if (opts.bumpMap) {
      params.bumpMap = opts.bumpMap;
      params.bumpScale = opts.bumpScale != null ? opts.bumpScale : SURFACE3D.bumpScale;
    }
    // W6：真法线贴图。与 bumpMap 同时挂时 three 会两者都算——大面积表面二选一，
    // 调用方（surfaceMat / 地面）传 normalMap 时不要再传 bumpMap，避免双重凹凸。
    if (opts.normalMap) {
      params.normalMap = opts.normalMap;
      const ns = opts.normalScale != null ? opts.normalScale : SURFACE3D.normalScale;
      params.normalScale = new THREE.Vector2(ns, ns);
    }
    if (opts.roughnessMap) params.roughnessMap = opts.roughnessMap;
    const mat = new THREE.MeshStandardMaterial(params);
    return mat;
  }

  const Mat = opts.phong ? THREE.MeshPhongMaterial : THREE.MeshLambertMaterial;
  const mat = new Mat(params);
  if (opts.phong) {
    mat.shininess = opts.shininess != null ? opts.shininess : 26;
    mat.specular = new THREE.Color(opts.specular || '#202830');
  }
  return mat;
}

/**
 * 大面积表面（地面 / 墙面 / 掩体箱）专用：Standard 材质 + 贴图 + 统一粗糙度。
 * @param {string} color 颜色
 * @param {?THREE.Texture} map 贴图
 * @param {number} roughness 粗糙度
 * @returns {THREE.Material} 材质
 */
export function surfaceMat(color, map, roughness = VIEW3D.wallRoughness, detail = null) {
  return lowPolyMat(color, {
    standard: true,
    map: map || undefined,
    roughness,
    metalness: VIEW3D.metalness,
    flat: false, // 大平面不需要 flatShading，否则会露出三角形硬边
    // P12：detail = { bumpMap, normalMap, roughnessMap }，低画质 / 无 DOM 时为 null 自动降级。
    // W6：有法线图就用法线（真 PBR），没则退回 P12 的 bumpMap，二者不同挂。
    normalMap: detail && detail.normalMap ? detail.normalMap : null,
    bumpMap: detail && !detail.normalMap ? detail.bumpMap : null,
    roughnessMap: detail ? detail.roughnessMap : null,
  });
}

/**
 * 合并若干几何体为一个（要求都带 normal 属性；全部带 color 时一并合并）。
 * three 的 BufferGeometryUtils 属于 examples，本项目只有核心包，故手写合并。
 * @param {Array<THREE.BufferGeometry>} geos 几何体列表（各自已应用变换）
 * @returns {THREE.BufferGeometry} 合并后的非索引几何体
 */
export function mergeGeometries(geos, useGroups = false) {
  const list = [];
  let total = 0;
  let withColor = true;
  let withUv = true;
  for (const g of geos) {
    const ng = g.index ? g.toNonIndexed() : g;
    list.push(ng);
    total += ng.attributes.position.count;
    if (!ng.attributes.color) withColor = false;
    // P12：P3 以来这里只合并 position/normal/color，把 uv 丢了 ——
    // 结果是墙体/掩体箱合并后 material.map 根本采样不到，贴图一直没生效。
    // 现在按同样口径带上 uv；不含 uv 的输入（如手工灌木几何）整批跳过该属性。
    if (!ng.attributes.uv) withUv = false;
  }
  const position = new Float32Array(total * 3);
  const normal = new Float32Array(total * 3);
  const color = withColor ? new Float32Array(total * 3) : null;
  const uv = withUv ? new Float32Array(total * 2) : null;
  let offset = 0;
  for (const g of list) {
    position.set(g.attributes.position.array, offset * 3);
    normal.set(g.attributes.normal.array, offset * 3);
    if (color) color.set(g.attributes.color.array, offset * 3);
    if (uv) uv.set(g.attributes.uv.array, offset * 2);
    offset += g.attributes.position.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(position, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  if (color) out.setAttribute('color', new THREE.BufferAttribute(color, 3));
  if (uv) out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  if (useGroups) {
    let gStart = 0;
    for (let gi = 0; gi < list.length; gi += 1) {
      const cnt = list[gi].attributes.position.count;
      out.addGroup(gStart, cnt, gi);
      gStart += cnt;
    }
  }
  out.computeBoundingSphere();
  return out;
}

/**
 * 把同一父节点下的静态小件按材质合并（只合并 2 个以上同材质 Mesh）。
 *
 * 用途：程序化敌人 / 队友（?glb=0）每个关节组里有若干 BoxGeometry，
 * 同一个关节里的零件不会相对运动，合并后关节旋转依旧生效，draw 却少一截。
 * ⚠ 只合并同一父节点内的直接子 Mesh，绝不跨关节，否则走路动画会把腿粘在一起。
 * ⚠ 被遮蔽的 Mesh（detailMeshes / 枪口火光 / 显式 keep）必须跳过：
 *    它们会被逐帧改 visible 或单独引用，合并后就无法单独控制。
 * @param {THREE.Object3D} root 模型根
 * @param {THREE.Object3D[]} keep 必须保留独立对象的 Mesh
 * @returns {number} 合并掉的 Mesh 数量
 */
export function mergeRigidParts(root, keep = []) {
  const skip = new Set(keep.filter(Boolean));
  const parents = [];
  root.traverse((o) => { if (o.children.length) parents.push(o); });
  let removed = 0;
  for (const parent of parents) {
    const byMat = new Map();
    for (const child of parent.children) {
      if (!child.isMesh || child.isSprite || child.isInstancedMesh || skip.has(child)) continue;
      if (child.userData && child.userData.noMerge) continue;
      const mat = child.material;
      if (!mat || Array.isArray(mat)) continue;
      if (!byMat.has(mat)) byMat.set(mat, []);
      byMat.get(mat).push(child);
    }
    for (const [mat, meshes] of byMat) {
      if (meshes.length < 2) continue;
      const geos = meshes.map((m) => {
        m.updateMatrix();
        const g = m.geometry.clone();
        g.applyMatrix4(m.matrix);
        return g;
      });
      const merged = mergeGeometries(geos);
      for (const g of geos) g.dispose();
      const out = new THREE.Mesh(merged, mat);
      out.castShadow = meshes.some((m) => m.castShadow);
      out.receiveShadow = meshes.some((m) => m.receiveShadow);
      parent.add(out);
      for (const m of meshes) parent.remove(m);
      removed += meshes.length - 1;
    }
  }
  return removed;
}

/** 便捷：把几何体平移后返回自身 */
function at(geo, x, y, z) {
  geo.translate(x, y, z);
  return geo;
}

/**
 * D-性能：把 detailMeshes 里「同一父节点 + 同一材质」的小件合并成单 mesh。
 *
 * 背景：程序化敌人每个约 15 件 detail（护膝/绑带/弹匣袋/面罩/天线…），
 * 因 P0-3 LOD 需要「逐帧整体 visible」而被 mergeRigidParts 全部跳过，
 * 于是每个敌人保留 ~13 个 draw；touch 档 12 敌人 -> 209 draws（预算 120）。
 *
 * 关键：合并只在**同一父节点**内做 —— 跨关节（腿/躯干/头）合并会破坏骨骼动画跟随。
 * 同父+同材质的 detail 合为一个 mesh 后加入 detailMeshes 替换原成员，
 * LOD 的「整体 visible 开关」语义完全不变，动画跟随也不变，只是 draw 少了。
 *
 * @param {THREE.Group} root 角色根
 * @param {THREE.Mesh[]} detailMeshes 需要参与合并的 detail 列表（原地更新）
 * @returns {number} 减少的 mesh 数
 */
export function mergeDetailMeshes(root, detailMeshes) {
  if (!detailMeshes || detailMeshes.length < 2) return 0;
  // 按 (父节点, 材质) 分桶。用 Map<parent, Map<mat, mesh[]>>
  const byParent = new Map();
  for (const m of detailMeshes) {
    if (!m || !m.parent || !m.isMesh || Array.isArray(m.material) || !m.material) continue;
    let mats = byParent.get(m.parent);
    if (!mats) { mats = new Map(); byParent.set(m.parent, mats); }
    let arr = mats.get(m.material);
    if (!arr) { arr = []; mats.set(m.material, arr); }
    arr.push(m);
  }
  let removed = 0;
  const replace = [];
  for (const [parent, mats] of byParent) {
    for (const [mat, meshes] of mats) {
      if (meshes.length < 2) continue;
      const geos = meshes.map((m) => {
        m.updateMatrix();
        const g = m.geometry.clone();
        g.applyMatrix4(m.matrix);
        return g;
      });
      const mergedGeo = mergeGeometries(geos);
      for (const g of geos) g.dispose();
      if (!mergedGeo) continue;
      const out = new THREE.Mesh(mergedGeo, mat);
      out.castShadow = meshes.some((m) => m.castShadow);
      out.receiveShadow = meshes.some((m) => m.receiveShadow);
      out.visible = meshes[0].visible;
      parent.add(out);
      for (const m of meshes) {
        parent.remove(m);
        const i = detailMeshes.indexOf(m);
        if (i >= 0) detailMeshes.splice(i, 1);
      }
      detailMeshes.push(out);
      removed += meshes.length - 1;
    }
  }
  return removed;
}

/**
 * 生成一个带"逐面顶点色"的长方体（用于墙体 / 掩体箱这类需要区分顶面的体块）。
 * @param {number} sx x 尺寸（场景单位）
 * @param {number} sy y 尺寸
 * @param {number} sz z 尺寸
 * @param {Array<string>} faces 六面颜色 [+X, -X, +Y, -Y, +Z, -Z]
 * @returns {THREE.BufferGeometry} 几何体（位于原点）
 */
export function boxWithFaceColors(sx, sy, sz, faces) {
  const geo = new THREE.BoxGeometry(sx, sy, sz).toNonIndexed();
  const count = geo.attributes.position.count; // 36：每面 6 个顶点
  const colors = new Float32Array(count * 3);
  const c = new THREE.Color();
  for (let face = 0; face < 6; face += 1) {
    c.set(faces[face]);
    for (let v = 0; v < 6; v += 1) {
      const i = (face * 6 + v) * 3;
      colors[i] = c.r;
      colors[i + 1] = c.g;
      colors[i + 2] = c.b;
    }
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

/* ============================ 程序化贴图 ============================ */

/**
 * 用 Canvas2D 程序化生成贴图（零外部资源）。
 * Node 无头环境下 document 不存在，返回 null，调用方据此回退为纯色材质，
 * 不影响游戏逻辑与单元测试（集成冒烟在 Node 中也不会真正建贴图）。
 * @param {function(CanvasRenderingContext2D, number):void} draw 绘制回调
 * @param {number} size 贴图边长（像素）
 * @returns {THREE.CanvasTexture|null}
 */
export function makeCanvasTexture(draw, size = 64) {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  draw(ctx, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}

/**
 * #150 程序化细节覆盖层：接缝线（每 2m 一条，明度 ±8%）+ 低频污渍斑（10%~18% 覆盖）。
 * 纯函数、零 DOM、零外部贴图；墙地参数分开（SURFACE3D.detail.floor / concrete）。
 * 频率取整数并按 UV 取模，四边可无缝平铺。
 * @returns {{seam:number, stain:number}} seam∈[-1,1] 为明度方向，stain∈[0,1] 为污渍强度
 */
export function detailOverlayAt(kind, u, v) {
  const cfg = SURFACE3D.detail[kind];
  if (!cfg || !cfg.seams) return { seam: 0, stain: 0 };
  const fu = ((u * cfg.seams) % 1 + 1) % 1;
  const fv = ((v * cfg.seams) % 1 + 1) % 1;
  const du = Math.min(fu, 1 - fu);
  const dv = Math.min(fv, 1 - fv);
  const line = Math.max(Math.max(0, 1 - du / 0.06), Math.max(0, 1 - dv / 0.06));
  // 相邻缝交替明暗：±8% 既有分仓线也有板缝错落感，不会整体压暗。
  const idx = Math.floor(u * cfg.seams) + Math.floor(v * cfg.seams);
  const seam = line * (idx % 2 === 0 ? -1 : 1);
  const n = tileNoise(u, v, cfg.stainFreq, cfg.seed);
  const threshold = 1 - cfg.stainCoverage * 1.6;
  const stain = n > threshold ? Math.min(1, (n - threshold) / Math.max(1e-6, 1 - threshold)) : 0;
  return { seam, stain };
}

/**
 * #150 加性暗部抬升：把本图 keyColor 的极弱一份加进表面 emissive。
 * 这是"加法抬黑位"，与光照/后处理的乘法提亮不同，能真正把 luma<0.08 的暗面抬过阈值。
 * 只改材质实例，不改 MAP_LOOK 的主光/雾/地面乘色结论。
 */
export function applyDarkLift(material, look) {
  if (!material || !material.emissive || !look || !look.keyColor) return;
  material.emissive.add(new THREE.Color(look.keyColor).multiplyScalar(VIEW3D.darkLift || 0));
}

/** 用既有 makeCanvasTexture 生成覆盖层贴图（浏览器内一次，Node 下为 null 自动降级） */
const _detailCache = {};
function makeDetailOverlay(kind) {
  if (!SURFACE3D.enabled || !SURFACE3D.detail[kind]) return null;
  if (_detailCache[kind] !== undefined) return _detailCache[kind];
  const cfg = SURFACE3D.detail[kind];
  const tex = makeCanvasTexture((ctx, size) => {
    const img = ctx.createImageData(size, size);
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const o = detailOverlayAt(kind, x / size, y / size);
        const lift = o.seam * cfg.seamDelta - o.stain * cfg.seamDelta * 1.5;
        const i = (y * size + x) * 4;
        img.data[i] = lift >= 0 ? 255 : 0;
        img.data[i + 1] = img.data[i];
        img.data[i + 2] = img.data[i];
        img.data[i + 3] = Math.round(Math.min(1, Math.abs(lift)) * 255);
      }
    }
    ctx.putImageData(img, 0, 0);
  }, SURFACE3D.size);
  _detailCache[kind] = tex;
  return tex;
}

/** 模块级贴图缓存（按 key 懒生成，保证同进程只建一次） */
const _texCache = {};
function getTex(key, draw, size = 64) {
  if (_texCache[key] === undefined) _texCache[key] = makeCanvasTexture(draw, size);
  return _texCache[key];
}

/**
 * P12：把 surfaces.js 烘焙出的 RGBA 字节包成贴图。
 * albedo 走 sRGB，height / roughness 必须走线性（NoColorSpace），
 * 否则凹凸会被 gamma 抬歪、粗糙度会被整体压低。
 * @param {Uint8ClampedArray} pixels RGBA 字节
 * @param {number} size 边长
 * @param {boolean} linear 是否为数据通道（非颜色）
 * @returns {THREE.CanvasTexture|null}
 */
function surfaceTexture(pixels, size, linear, overlay = null) {
  if (typeof document === 'undefined') return null;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.putImageData(new ImageData(pixels, size, size), 0, 0);
    // #150：在既有 albedo 上叠程序化接缝/污渍；height/roughness 不叠，避免凹凸被误调制。
    if (overlay && overlay.image && typeof ctx.drawImage === 'function') ctx.drawImage(overlay.image, 0, 0);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = linear ? THREE.NoColorSpace : THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = 4;
    return tex;
  } catch {
    return null;
  }
}

/** P12 三通道贴图缓存（按配方懒烘焙，同进程只算一次） */
const _surfaceCache = {};

/**
 * 取某配方的 { map, bumpMap, roughnessMap } 集合。
 * 无 DOM（Node 单测）/ 配置关闭 / 烘焙失败时返回 null，调用方回退到 P3 简易贴图。
 * @param {string} kind SURFACE_KINDS 之一
 * @returns {object|null}
 */
export function getSurfaceMaps(kind) {
  if (!SURFACE3D.enabled) return null;
  if (_surfaceCache[kind] !== undefined) return _surfaceCache[kind];
  let maps = null;
  try {
    const baked = bakeSurface(kind, SURFACE3D.size, SURFACE3D.seed);
    const map = surfaceTexture(baked.albedo, baked.size, false, makeDetailOverlay(kind));
    if (map) {
      // W6：height → Sobel 法线（真 PBR），同时保留 bumpMap 供老调用方/对比。
      // 法线与 roughness 都是数据通道，必须 linear=true（NoColorSpace），
      // 否则 sRGB 编码会把法线方向抬歪、粗糙度整体压低。
      const normalPixels = normalFromHeight(baked.height, baked.size, SURFACE3D.normalStrength);
      maps = {
        map,
        bumpMap: surfaceTexture(baked.height, baked.size, true),
        normalMap: surfaceTexture(normalPixels, baked.size, true),
        roughnessMap: surfaceTexture(baked.roughness, baked.size, true),
        normalChecksum: bytesChecksum(normalPixels),
        checksum: baked.checksum,
        size: baked.size,
      };
    }
  } catch {
    maps = null;
  }
  _surfaceCache[kind] = maps;
  return maps;
}

/**
 * 贴图专用的确定性随机（mulberry32）。
 *
 * 贴图只烘焙一次、之后一直复用，但它决定的是**画面本身**。用 Math.random 的话，
 * 同一个 commit 每次启动画出来的污渍/裂纹都不一样，像素统计与 A/B 截图就没法对比了。
 * 固定种子让"改了什么"变成可归因的差异。
 * @param {number} seed 种子
 * @returns {() => number} [0,1) 随机数
 */
function texRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 在画布上撒噪点，营造材质颗粒感 */
function speckle(ctx, size, base, spread, count) {
  for (let i = 0; i < count; i += 1) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const r = Math.random() * size * 0.05;
    const k = 1 + (Math.random() - 0.5) * spread;
    ctx.fillStyle = `rgba(${Math.round(base[0] * k)},${Math.round(base[1] * k)},${Math.round(base[2] * k)},0.5)`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
}

// 各贴图绘制函数（仅在浏览器中执行）
const FLOOR_TEX = (ctx, s) => {
  const rnd = texRng(0x51f00d);
  ctx.fillStyle = '#9fa8b3'; ctx.fillRect(0, 0, s, s);

  // 大尺度污渍：这是"地面不像塑料板"的关键。只撒细噪点在缩略/远处会被 mipmap 抹平，
  // 剩下一个纯灰面；直径 20%~45% 的柔和斑块才能在中距离保住。
  for (let i = 0; i < 9; i += 1) {
    const cx = rnd() * s; const cy = rnd() * s;
    const r = s * (0.16 + rnd() * 0.28);
    const dark = rnd() < 0.62;
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    const col = dark ? '60,68,78' : '196,203,212';
    g.addColorStop(0, `rgba(${col},${dark ? 0.20 : 0.14})`);
    g.addColorStop(1, `rgba(${col},0)`);
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
  }

  speckle(ctx, s, [150, 160, 175], 0.62, 420);

  // 分仓缝：2m 一格的混凝土板缝，加内侧高光做出"缝有深度"的错觉
  ctx.strokeStyle = 'rgba(38,46,58,0.55)'; ctx.lineWidth = Math.max(2, s / 64);
  ctx.strokeRect(0, 0, s, s);
  ctx.beginPath(); ctx.moveTo(s / 2, 0); ctx.lineTo(s / 2, s); ctx.moveTo(0, s / 2); ctx.lineTo(s, s / 2); ctx.stroke();
  ctx.strokeStyle = 'rgba(205,212,222,0.16)'; ctx.lineWidth = Math.max(1, s / 128);
  ctx.beginPath(); ctx.moveTo(0, s / 2 + 2); ctx.lineTo(s, s / 2 + 2); ctx.stroke();

  // 细裂纹：几条折线，只在近处可见，但能让地面在脚下"有内容"
  ctx.strokeStyle = 'rgba(46,54,66,0.42)'; ctx.lineWidth = Math.max(1, s / 160);
  for (let c = 0; c < 3; c += 1) {
    let x = rnd() * s; let y = rnd() * s;
    ctx.beginPath(); ctx.moveTo(x, y);
    for (let k = 0; k < 5; k += 1) {
      x += (rnd() - 0.5) * s * 0.34;
      y += (rnd() - 0.5) * s * 0.34;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
};
const CONCRETE_TEX = (ctx, s) => {
  const rnd = texRng(0xc0de11);
  ctx.fillStyle = '#6e7884'; ctx.fillRect(0, 0, s, s);

  // 大块色差：同一面墙也要有"这段新、那段旧"的观感，否则大面积单色一眼假
  for (let i = 0; i < 7; i += 1) {
    const cx = rnd() * s; const cy = rnd() * s;
    const r = s * (0.2 + rnd() * 0.3);
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    const light = rnd() < 0.45;
    const col = light ? '146,158,172' : '52,60,72';
    g.addColorStop(0, `rgba(${col},${light ? 0.16 : 0.22})`);
    g.addColorStop(1, `rgba(${col},0)`);
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
  }

  speckle(ctx, s, [110, 122, 138], 0.7, 420);

  // 预制板缝：每 1/3 一道，缝下带一条浅色反光，读起来才有厚度
  for (const f of [s * 0.33, s * 0.66]) {
    ctx.strokeStyle = 'rgba(34,42,54,0.52)'; ctx.lineWidth = Math.max(1.5, s / 96);
    ctx.beginPath(); ctx.moveTo(0, f); ctx.lineTo(s, f); ctx.stroke();
    ctx.strokeStyle = 'rgba(190,200,212,0.14)'; ctx.lineWidth = Math.max(1, s / 200);
    ctx.beginPath(); ctx.moveTo(0, f + 2); ctx.lineTo(s, f + 2); ctx.stroke();
    ctx.strokeStyle = 'rgba(34,42,54,0.42)'; ctx.lineWidth = Math.max(1.5, s / 96);
    ctx.beginPath(); ctx.moveTo(f, 0); ctx.lineTo(f, s); ctx.stroke();
  }

  // 竖向雨痕：从缝往下淌，宽窄不一
  for (let i = 0; i < 5; i += 1) {
    const x = rnd() * s;
    const w = s * (0.02 + rnd() * 0.05);
    const top = rnd() * s * 0.35;
    const g = ctx.createLinearGradient(0, top, 0, s);
    g.addColorStop(0, 'rgba(30,38,48,0)');
    g.addColorStop(0.35, `rgba(30,38,48,${0.1 + rnd() * 0.12})`);
    g.addColorStop(1, 'rgba(30,38,48,0.04)');
    ctx.fillStyle = g;
    ctx.fillRect(x, top, w, s - top);
  }

  // 底部潮气：从下往上加深，与地面接触处不再"浮"着
  const grd = ctx.createLinearGradient(0, 0, 0, s);
  grd.addColorStop(0, 'rgba(28,36,46,0)');
  grd.addColorStop(0.7, 'rgba(28,36,46,0.10)');
  grd.addColorStop(1, 'rgba(28,36,46,0.30)');
  ctx.fillStyle = grd; ctx.fillRect(0, 0, s, s);

  speckle(ctx, s, [70, 80, 92], 0.45, 140);
};
const WOOD_TEX = (ctx, s) => {
  ctx.fillStyle = '#8a5a2a'; ctx.fillRect(0, 0, s, s);
  for (let i = 0; i < 18; i += 1) {
    const y = (i / 18) * s + Math.random() * 4;
    ctx.strokeStyle = `rgba(${90 + Math.random() * 40},${50 + Math.random() * 30},${20 + Math.random() * 20},0.5)`;
    ctx.lineWidth = 1 + Math.random() * 2;
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(s, y + (Math.random() - 0.5) * 6); ctx.stroke();
  }
  speckle(ctx, s, [120, 80, 40], 0.4, 120);
};
const METAL_TEX = (ctx, s) => {
  ctx.fillStyle = '#9aa3ad'; ctx.fillRect(0, 0, s, s);
  for (let i = 0; i < 40; i += 1) {
    const y = Math.random() * s;
    ctx.strokeStyle = `rgba(255,255,255,${0.04 + Math.random() * 0.07})`;
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(s, y); ctx.stroke();
  }
  speckle(ctx, s, [120, 128, 140], 0.5, 80);
};
const MEDKIT_TEX = (ctx, s) => {
  ctx.fillStyle = '#f4f6f8'; ctx.fillRect(0, 0, s, s);
  const w = s * 0.22;
  ctx.fillStyle = '#e23b3b';
  ctx.fillRect(s / 2 - w / 2, s * 0.18, w, s * 0.64);
  ctx.fillRect(s * 0.18, s / 2 - w / 2, s * 0.64, w);
};
const AMMO_TEX = (ctx, s) => {
  ctx.fillStyle = '#2b2f36'; ctx.fillRect(0, 0, s, s);
  ctx.fillStyle = '#c9a227'; ctx.fillRect(0, s * 0.34, s, s * 0.32);
  ctx.fillStyle = '#1c1f25'; ctx.font = `bold ${Math.floor(s * 0.2)}px monospace`;
  ctx.textAlign = 'center'; ctx.fillText('5.56', s / 2, s * 0.56);
};
const ARMOR_TEX = (ctx, s) => {
  ctx.fillStyle = '#7f8c9b'; ctx.fillRect(0, 0, s, s);
  ctx.fillStyle = 'rgba(20,24,30,0.5)';
  for (const [px, py] of [[0.18, 0.2], [0.82, 0.2], [0.18, 0.8], [0.82, 0.8]]) {
    ctx.beginPath(); ctx.arc(px * s, py * s, s * 0.05, 0, Math.PI * 2); ctx.fill();
  }
  speckle(ctx, s, [120, 132, 148], 0.4, 60);
};

/** 三张大面贴图：优先用 P12 分层烘焙，无 DOM / 关闭开关时回退到 P3 撒点画法。 */
export function getFloorTexture() {
  const m = getSurfaceMaps('floor');
  return m ? m.map : getTex('floor', FLOOR_TEX, 128);
}
export function getConcreteTexture() {
  const m = getSurfaceMaps('concrete');
  return m ? m.map : getTex('concrete', CONCRETE_TEX, 128);
}
export function getWoodTexture() { return getTex('wood', WOOD_TEX, 128); }
export function getMetalTexture() {
  const m = getSurfaceMaps('metal');
  return m ? m.map : getTex('metal', METAL_TEX, 128);
}
export function getMedkitTexture() { return getTex('medkit', MEDKIT_TEX, 64); }
export function getAmmoTexture() { return getTex('ammo', AMMO_TEX, 64); }
export function getArmorTexture() { return getTex('armor', ARMOR_TEX, 64); }

/** P3 室内灯地面光池：径向衰减的暖白贴图，纯程序化生成，零外部素材 */
const LAMP_POOL_TEX = (ctx, s) => {
  const g = ctx.createRadialGradient(s / 2, s / 2, s * 0.04, s / 2, s / 2, s * 0.5);
  g.addColorStop(0, 'rgba(255,233,196,0.95)');
  g.addColorStop(0.42, 'rgba(255,208,148,0.45)');
  g.addColorStop(1, 'rgba(255,190,120,0)');
  ctx.clearRect(0, 0, s, s);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
};
export function getLampPoolTexture() { return getTex('lampPool', LAMP_POOL_TEX, 96); }

/** P3-C2 地面贴花：血迹（径向暗红血池 + 飞溅），纯程序化，零外部素材 */
const BLOOD_TEX = (ctx, s) => {
  ctx.clearRect(0, 0, s, s);
  const g = ctx.createRadialGradient(s / 2, s / 2, s * 0.04, s / 2, s / 2, s * 0.5);
  g.addColorStop(0, 'rgba(92,12,14,0.95)');
  g.addColorStop(0.5, 'rgba(120,20,22,0.62)');
  g.addColorStop(1, 'rgba(60,8,10,0)');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(s / 2, s / 2, s / 2, 0, Math.PI * 2); ctx.fill();
  for (let i = 0; i < 6; i += 1) {
    const a = Math.random() * Math.PI * 2;
    const rr = s * (0.18 + Math.random() * 0.3);
    const px = s / 2 + Math.cos(a) * rr;
    const py = s / 2 + Math.sin(a) * rr;
    const r = s * (0.03 + Math.random() * 0.05);
    ctx.fillStyle = 'rgba(110,16,18,0.7)';
    ctx.beginPath(); ctx.arc(px, py, r, 0, Math.PI * 2); ctx.fill();
  }
};
/** P3-C2 地面贴花：弹着焦痕（径向炭黑 + 零星火星焦斑），纯程序化 */
const SCORCH_TEX = (ctx, s) => {
  ctx.clearRect(0, 0, s, s);
  const g = ctx.createRadialGradient(s / 2, s / 2, s * 0.03, s / 2, s / 2, s * 0.5);
  g.addColorStop(0, 'rgba(22,18,16,0.85)');
  g.addColorStop(0.42, 'rgba(46,38,32,0.5)');
  g.addColorStop(1, 'rgba(40,34,28,0)');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(s / 2, s / 2, s / 2, 0, Math.PI * 2); ctx.fill();
  for (let i = 0; i < 8; i += 1) {
    const a = Math.random() * Math.PI * 2;
    const rr = s * (0.1 + Math.random() * 0.36);
    const px = s / 2 + Math.cos(a) * rr;
    const py = s / 2 + Math.sin(a) * rr;
    const r = s * (0.012 + Math.random() * 0.03);
    ctx.fillStyle = 'rgba(14,11,9,0.7)';
    ctx.beginPath(); ctx.arc(px, py, r, 0, Math.PI * 2); ctx.fill();
  }
};
export function getBloodTexture() { return getTex('blood', BLOOD_TEX, 128); }
export function getScorchTexture() { return getTex('scorch', SCORCH_TEX, 128); }

/**
 * P5 烟幕贴图：不是规整的圆，而是若干个偏移的软斑叠出来的"团块"。
 * 规整圆在 3D 里一眼就能看出是贴片；叠斑能让相邻的几张 Sprite 互相咬合成一片体积。
 */
const SMOKE_TEX = (ctx, s) => {
  ctx.clearRect(0, 0, s, s);
  const blobs = 7;
  for (let i = 0; i < blobs; i += 1) {
    const a = (i / blobs) * Math.PI * 2 + (i % 2) * 0.4;
    const rr = s * (0.10 + (i % 3) * 0.055);
    const px = s / 2 + Math.cos(a) * s * 0.17;
    const py = s / 2 + Math.sin(a) * s * 0.17;
    const g = ctx.createRadialGradient(px, py, 0, px, py, s * 0.32);
    g.addColorStop(0, 'rgba(214,222,232,0.52)');
    g.addColorStop(0.55, 'rgba(186,196,210,0.30)');
    g.addColorStop(1, 'rgba(170,182,198,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(px, py, s * 0.32 + rr, 0, Math.PI * 2); ctx.fill();
  }
  // 中心补一层，避免中间出现"空心环"
  const core = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s * 0.34);
  core.addColorStop(0, 'rgba(222,228,238,0.42)');
  core.addColorStop(1, 'rgba(200,210,224,0)');
  ctx.fillStyle = core;
  ctx.beginPath(); ctx.arc(s / 2, s / 2, s * 0.34, 0, Math.PI * 2); ctx.fill();
};
/**
 * B 档 VFX：真实贴图异步加载器。
 * 同一目标纹理实例原地换图（所有已引用它的材质自动刷新），加载失败保留程序化占位。
 * @param {THREE.Texture|null} target 目标纹理（通常是 getTex 的程序化 CanvasTexture）
 * @param {string} rel 相对 assets/ 的路径
 * @param {() => void} [onFail] 失败回调（例如弹孔贴图需要整体跳过而不是画占位）
 * @returns {void}
 */
function loadVfxTexture(target, rel, onFail) {
  if (!target || typeof document === 'undefined' || typeof THREE.TextureLoader !== 'function') {
    if (onFail) onFail();
    return;
  }
  try {
    const loader = new THREE.TextureLoader();
    loader.load(
      assetUrl(rel),
      (loaded) => {
        const img = loaded && loaded.image ? loaded.image : null;
        if (!img) { if (onFail) onFail(); return; }
        target.image = img;
        if ('colorSpace' in target) target.colorSpace = THREE.SRGBColorSpace;
        else if ('encoding' in target && THREE.sRGBEncoding !== undefined) target.encoding = THREE.sRGBEncoding;
        target.needsUpdate = true;
      },
      undefined,
      () => { if (onFail) onFail(); },
    );
  } catch {
    if (onFail) onFail();
  }
}

/** B 档 VFX 贴图只加载一次（模块级标记）。 */
const _vfxLoad = { smoke: false, flash: false, hole: false };

export function getSmokeTexture() {
  const tex = getTex('smoke', SMOKE_TEX, 128); // 程序化兜底：首帧不空
  if (tex && !_vfxLoad.smoke) {
    _vfxLoad.smoke = true;
    loadVfxTexture(tex, 'art/vfx/smoke.png'); // 成功后原地替换为真实烟贴图（同实例，材质自动跟随）
  }
  return tex;
}

/**
 * B 档：枪口焰贴图（真实素材 flash.jpg，纯黑底 + Additive 混合 → 黑底不外显）。
 * 加载完成前/失败时为程序化径向光斑 CanvasTexture，绝不让开火没火光。
 */
const FLASH_TEX = (ctx, s) => {
  ctx.clearRect(0, 0, s, s);
  const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s * 0.5);
  g.addColorStop(0, 'rgba(255,250,235,1)');
  g.addColorStop(0.25, 'rgba(255,214,150,0.95)');
  g.addColorStop(0.55, 'rgba(255,150,70,0.45)');
  g.addColorStop(1, 'rgba(255,110,40,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(s / 2, s / 2, s * 0.5, 0, Math.PI * 2);
  ctx.fill();
};

export function getMuzzleFlashTexture() {
  const tex = getTex('muzzleflash', FLASH_TEX, 128); // 程序化兜底：首帧不空
  if (tex && !_vfxLoad.flash) {
    _vfxLoad.flash = true;
    loadVfxTexture(tex, 'art/vfx/flash.jpg');
  }
  return tex;
}

/**
 * B2：墙面弹孔贴图（真实素材 hole.png）。
 * 与烟/焰不同：**没有程序化兜底** —— 未就绪或加载失败时返回 null，渲染层整体跳过弹孔，
 * 绝不画一块黑方块。加载成功后返回同一个 Texture 实例（image.width > 0 才算就绪）。
 * @returns {THREE.Texture|null}
 */
let _holeTex = null;
let _holeTexStarted = false;
export function getBulletHoleTexture() {
  if (typeof document === 'undefined') return null;
  if (!_holeTexStarted) {
    _holeTexStarted = true;
    try {
      const tex = new THREE.Texture();
      if ('colorSpace' in tex) tex.colorSpace = THREE.SRGBColorSpace;
      else if ('encoding' in tex && THREE.sRGBEncoding !== undefined) tex.encoding = THREE.sRGBEncoding;
      _holeTex = tex;
      const loader = new THREE.TextureLoader();
      loader.load(
        assetUrl('art/vfx/hole.png'),
        (loaded) => {
          const img = loaded && loaded.image ? loaded.image : null;
          if (!img) { _holeTex = null; return; }
          tex.image = img;
          tex.needsUpdate = true;
        },
        undefined,
        () => { _holeTex = null; }, // 失败：整体跳过弹孔
      );
    } catch {
      _holeTex = null;
    }
  }
  return _holeTex && _holeTex.image && _holeTex.image.width ? _holeTex : null;
}

/**
 * P5 火焰地面贴图：橙红核心 + 向外衰减，用作燃烧区的加色圆盘。
 * 中心不要纯白 —— 纯白在 tone mapping 之后会直接烧成一块死白，看不出火在动。
 */
const FIRE_TEX = (ctx, s) => {
  ctx.clearRect(0, 0, s, s);
  const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s * 0.5);
  g.addColorStop(0, 'rgba(255,196,96,0.92)');
  g.addColorStop(0.34, 'rgba(255,124,40,0.72)');
  g.addColorStop(0.7, 'rgba(198,54,16,0.34)');
  g.addColorStop(1, 'rgba(90,20,6,0)');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(s / 2, s / 2, s * 0.5, 0, Math.PI * 2); ctx.fill();
  for (let i = 0; i < 10; i += 1) {
    const a = (i / 10) * Math.PI * 2;
    const rr = s * (0.12 + (i % 4) * 0.07);
    const px = s / 2 + Math.cos(a) * rr;
    const py = s / 2 + Math.sin(a) * rr;
    ctx.fillStyle = `rgba(255,${180 + (i % 3) * 20},90,${0.25 + (i % 3) * 0.08})`;
    ctx.beginPath(); ctx.arc(px, py, s * 0.05, 0, Math.PI * 2); ctx.fill();
  }
};
export function getFireTexture() { return getTex('fire', FIRE_TEX, 128); }

/* ============================ 地面 ============================ */

/**
 * 构建地面：按 tile 生成棋盘格顶点色，叠加混凝土噪点贴图。
 *
 * W8 P1：大图（格数 > GROUND.chunkThreshold）按 chunk 切成多个 Mesh，共享一份材质，
 * 每帧只显示玩家附近若干块 —— 整图单 Mesh 时包围球覆盖全图、视锥剔除永远不生效，
 * 400m 图地面 80k 面全画。小图保持单 Mesh（旧图 golden / level3d 测试零回归）。
 *
 * @param {object} map 地图对象
 * @returns {THREE.Mesh|THREE.Group} 小图返回单 Mesh；大图返回 Group（userData.chunks / updateVisible）
 */
export function buildGround(map) {
  const { cols, rows, tile } = map;

  /**
   * 地面斑驳：按格顶点色做低频噪声（5 格波长），缩多远都不会被 mipmap 抹掉。
   */
  const hash2 = (x, y) => {
    let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const smooth2 = (x, y) => {
    const gx = x / 5; const gy = y / 5;
    const x0 = Math.floor(gx); const y0 = Math.floor(gy);
    const fx = gx - x0; const fy = gy - y0;
    const sm = (t) => t * t * (3 - 2 * t);
    const u2 = sm(fx); const v = sm(fy);
    const a = hash2(x0, y0); const b = hash2(x0 + 1, y0);
    const c = hash2(x0, y0 + 1); const d = hash2(x0 + 1, y0 + 1);
    return (a * (1 - u2) + b * u2) * (1 - v) + (c * (1 - u2) + d * u2) * v;
  };
  // W7：地面顶点按地形高度场抬升（与 elevationAt 同源双线性采样），无地形字段时恒 0。
  const vY = (wx, wz) => u(terrainHeightAt(map, wx, wz));

  /** 生成 [tx0,tx1)×[ty0,ty1) 范围的几何（顶点与世界坐标逐位同旧版） */
  const buildGeo = (tx0, ty0, tx1, ty1) => {
    const quads = []; const colors = []; const uvs = [];
    for (let ty = ty0; ty < ty1; ty += 1) {
      for (let tx = tx0; tx < tx1; tx += 1) {
        const x0 = tx * tile; const z0 = ty * tile;
        const x1 = x0 + tile; const z1 = z0 + tile;
        const y00 = vY(x0, z0); const y01 = vY(x0, z1);
        const y11 = vY(x1, z1); const y10 = vY(x1, z0);
        quads.push(x0, y00, z0, x0, y01, z1, x1, y11, z1);
        quads.push(x0, y00, z0, x1, y11, z1, x1, y10, z0);
        uvs.push(0, 0, 0, 1, 1, 1, 0, 0, 1, 1, 1, 0);
        const patch = smooth2(tx, ty);
        const k = 0.043 + patch * 0.021 + (hash2(tx * 7 + 1, ty * 13 + 3) - 0.5) * 0.008;
        for (let j = 0; j < 6; j += 1) colors.push(k * 0.96, k, k * 1.04);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(quads), 3));
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(colors), 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uvs), 2));
    geo.computeVertexNormals();
    return geo;
  };

  // 共享材质：Standard + 贴图 + 法线 + 粗糙度（W7 哑光标定）
  const detail = getSurfaceMaps('floor');
  const groundMat = lowPolyMat('#FFFFFF', {
    standard: true,
    map: getFloorTexture(),
    roughness: VIEW3D.groundRoughness,
    metalness: VIEW3D.groundMetalness,
    envIntensity: VIEW3D.groundEnvIntensity,
    flat: false,
    vertexColors: true,
    normalMap: detail && detail.normalMap ? detail.normalMap : null,
    bumpMap: detail && !detail.normalMap ? detail.bumpMap : null,
    roughnessMap: detail ? detail.roughnessMap : null,
  });
  // C1-01 v2：地面材质 albedo 乘本图 groundTint —— 只在建图时乘一次，绝不每帧改材质。
  // 乘在材质 color（基色 #FFFFFF）上：顶点色斑驳与分缝贴图仍是主变化源，乘色只调色温。
  const groundLook = lookForMap(map && map.id);
  if (groundMat && groundMat.color && groundLook && groundLook.groundTint) {
    groundMat.color.multiply(new THREE.Color(groundLook.groundTint));
  }

  const useChunks = GROUND3D.enabled && (cols * rows) > GROUND3D.chunkThreshold;
  if (!useChunks) {
    const mesh = new THREE.Mesh(buildGeo(0, 0, cols, rows), groundMat);
    mesh.receiveShadow = true;
    mesh.name = 'ground';
    return mesh;
  }

  // 大图：按 chunk 切块，共享材质。每块记录中心与半径，供可见性判定。
  const cs = GROUND3D.chunkTiles;
  const chunks = [];
  const group = new THREE.Group();
  group.name = 'ground';
  for (let cy = 0; cy < rows; cy += cs) {
    for (let cx = 0; cx < cols; cx += cs) {
      const geo = buildGeo(cx, cy, Math.min(cx + cs, cols), Math.min(cy + cs, rows));
      const mesh = new THREE.Mesh(geo, groundMat);
      mesh.receiveShadow = true;
      mesh.name = `ground:${Math.floor(cx / cs)},${Math.floor(cy / cs)}`;
      mesh.userData.cx = (cx + Math.min(cs, cols - cx) / 2) * tile;
      mesh.userData.cz = (cy + Math.min(cs, rows - cy) / 2) * tile;
      chunks.push(mesh);
      group.add(mesh);
    }
  }
  const visibleRadius = GROUND3D.visibleChunks; // 半径（块数），(2r+1)^2 块可见
  const radiusUnits = (visibleRadius + 0.5) * cs * tile;
  group.userData.groundChunks = chunks;
  group.userData.groundMat = groundMat;
  group.userData.updateVisible = (px, pz) => {
    for (const m of chunks) {
      m.visible = Math.hypot(m.userData.cx - px, m.userData.cz - pz) <= radiusUnits;
    }
  };
  group.userData.radiusUnits = radiusUnits;
  return group;
}

/* ============================ 灌木 ============================ */

/**
 * 灌木：数个低分段二十面体拼成的团块（面朝任意方向，本身无朝向语义）。
 * @param {object} rng 随机源（必须来自 rng.js 子流，保证同 seed 一致）
 * @returns {THREE.BufferGeometry} 合并后的几何体（尺寸以米为单位建模）
 */
export function buildBushGeometry(rng) {
  const parts = [];
  const clusters = VIEW3D.level.bushClusters;
  for (let i = 0; i < clusters; i += 1) {
    const r = rng.float(0.26, 0.42);
    const g = new THREE.IcosahedronGeometry(r, 0);
    g.scale(1, rng.float(0.7, 1.05), 1);
    const a = (Math.PI * 2 * i) / clusters + rng.float(-0.4, 0.4);
    parts.push(at(g, Math.cos(a) * 0.24, r * 0.82, Math.sin(a) * 0.24));
  }
  const merged = mergeGeometries(parts);
  // 以米为单位建模，这里统一换算到场景单位
  merged.scale(U, U, U);
  merged.computeBoundingSphere();
  merged.userData.radiusMeters = 0.24 + 0.42; // 团块外缘半径（米），供 level3d 按逻辑半径缩放
  return merged;
}

/* ============================ 容器 ============================ */

/**
 * 各类型容器的几何体（原点在底部中心，面朝 -Z；尺寸以米为单位，已换算到场景单位）。
 * 带 trim 的类型额外提供一层"高光配件"，level3d 会为它单独开一个 InstancedMesh。
 * @returns {Record<string, {main: THREE.BufferGeometry, trim?: THREE.BufferGeometry, trimColor?: string}>}
 */
export function buildContainerParts() {
  const parts = {};

  // 抽屉：矮柜 + 两道抽屉缝（主体），把手（配件）
  {
    const main = mergeGeometries([
      at(new THREE.BoxGeometry(u(0.78), u(0.62), u(0.52)), 0, u(0.31), 0),
      at(new THREE.BoxGeometry(u(0.70), u(0.05), u(0.02)), 0, u(0.42), u(-0.27)),
      at(new THREE.BoxGeometry(u(0.70), u(0.05), u(0.02)), 0, u(0.20), u(-0.27)),
    ]);
    const trim = mergeGeometries([
      at(new THREE.BoxGeometry(u(0.26), u(0.05), u(0.05)), 0, u(0.42), u(-0.30)),
      at(new THREE.BoxGeometry(u(0.26), u(0.05), u(0.05)), 0, u(0.20), u(-0.30)),
    ]);
    parts.drawer = { main, trim, trimColor: PALETTE3D.safeTrim, mainTex: getConcreteTexture(), trimTex: getMetalTexture() };
  }

  // 补给箱：木箱 + 顶盖（主体），四角包角（配件）
  {
    const main = mergeGeometries([
      at(new THREE.BoxGeometry(u(0.92), u(0.62), u(0.70)), 0, u(0.31), 0),
      at(new THREE.BoxGeometry(u(0.98), u(0.10), u(0.76)), 0, u(0.66), 0),
    ]);
    const trim = mergeGeometries([
      at(new THREE.BoxGeometry(u(0.12), u(0.70), u(0.12)), u(-0.44), u(0.35), u(-0.33)),
      at(new THREE.BoxGeometry(u(0.12), u(0.70), u(0.12)), u(0.44), u(0.35), u(-0.33)),
      at(new THREE.BoxGeometry(u(0.12), u(0.70), u(0.12)), u(-0.44), u(0.35), u(0.33)),
      at(new THREE.BoxGeometry(u(0.12), u(0.70), u(0.12)), u(0.44), u(0.35), u(0.33)),
    ]);
    parts.crate = { main, trim, trimColor: PALETTE3D.crateTrim, mainTex: getWoodTexture(), trimTex: getMetalTexture() };
  }

  // 武器箱：长条军绿箱 + 顶盖（主体），锁扣（配件）
  {
    const main = mergeGeometries([
      at(new THREE.BoxGeometry(u(1.32), u(0.42), u(0.56)), 0, u(0.21), 0),
      at(new THREE.BoxGeometry(u(1.38), u(0.08), u(0.62)), 0, u(0.45), 0),
    ]);
    const trim = mergeGeometries([
      at(new THREE.BoxGeometry(u(0.16), u(0.18), u(0.10)), u(-0.42), u(0.40), u(-0.30)),
      at(new THREE.BoxGeometry(u(0.16), u(0.18), u(0.10)), u(0.42), u(0.40), u(-0.30)),
    ]);
    parts.weaponbox = { main, trim, trimColor: PALETTE3D.safeTrim, mainTex: getMetalTexture(), trimTex: getMetalTexture() };
  }

  // 保险箱：厚重金属箱（主体），门板 + 转盘 + 铰链（高光配件）
  {
    const main = mergeGeometries([
      at(new THREE.BoxGeometry(u(0.80), u(0.86), u(0.66)), 0, u(0.43), 0),
    ]);
    const dial = new THREE.CylinderGeometry(u(0.11), u(0.11), u(0.06), 8);
    dial.rotateX(Math.PI / 2); // 圆柱默认沿 Y 轴，转成"贴在门板上"
    const trim = mergeGeometries([
      at(new THREE.BoxGeometry(u(0.66), u(0.66), u(0.04)), 0, u(0.44), u(-0.35)),
      at(dial, u(0.14), u(0.44), u(-0.40)),
      at(new THREE.BoxGeometry(u(0.06), u(0.22), u(0.06)), u(-0.24), u(0.44), u(-0.40)),
    ]);
    parts.safe = { main, trim, trimColor: PALETTE3D.safeTrim, mainTex: getMetalTexture(), trimTex: getMetalTexture() };
  }

  // 尸体：躯干 + 头 + 四肢（贴地，无配件）
  {
    const main = mergeGeometries([
      at(new THREE.BoxGeometry(u(0.52), u(0.20), u(0.86)), 0, u(0.10), u(0.06)),
      at(new THREE.IcosahedronGeometry(u(0.15), 0), 0, u(0.14), u(-0.46)),
      at(new THREE.BoxGeometry(u(0.16), u(0.12), u(0.44)), u(-0.34), u(0.07), u(0.20)),
      at(new THREE.BoxGeometry(u(0.16), u(0.12), u(0.44)), u(0.34), u(0.07), u(0.20)),
    ]);
    parts.body = { main };
  }

  // 空投箱：主箱体 + 顶盖（主体），橙色信标条（配件，突出"稀有补给"辨识度）
  {
    const main = mergeGeometries([
      at(new THREE.BoxGeometry(u(0.95), u(0.74), u(0.75)), 0, u(0.37), 0),
      at(new THREE.BoxGeometry(u(1.02), u(0.12), u(0.82)), 0, u(0.80), 0),
    ]);
    const trim = mergeGeometries([
      // 四角橙色立柱
      at(new THREE.BoxGeometry(u(0.08), u(0.74), u(0.08)), u(-0.43), u(0.37), u(-0.30)),
      at(new THREE.BoxGeometry(u(0.08), u(0.74), u(0.08)), u(0.43), u(0.37), u(-0.30)),
      at(new THREE.BoxGeometry(u(0.08), u(0.74), u(0.08)), u(-0.43), u(0.37), u(0.30)),
      at(new THREE.BoxGeometry(u(0.08), u(0.74), u(0.08)), u(0.43), u(0.37), u(0.30)),
      // 顶盖中央信标条
      at(new THREE.BoxGeometry(u(0.66), u(0.10), u(0.12)), 0, u(0.88), 0),
    ]);
    parts.airdrop = { main, trim, trimColor: PALETTE3D.airdrop, mainTex: getMetalTexture(), trimTex: null };
  }

  return parts;
}

/** 容器类型 → 主体颜色 */
export const CONTAINER_COLORS = {
  drawer: PALETTE3D.drawer,
  crate: PALETTE3D.crate,
  weaponbox: PALETTE3D.weaponbox,
  safe: PALETTE3D.safe,
  body: PALETTE3D.body,
  airdrop: PALETTE3D.airdrop,
};

/* ============================ 撤离点 ============================ */

/**
 * 撤离点标记：地面光环 + 向上光柱（自发光材质，不参与光照计算）。
 * @param {number} radius 半径（场景单位）
 * @returns {THREE.Group} 标记组（userData 暴露 ring / beam / 材质）
 */
export function buildExtractMarker(radius) {
  const group = new THREE.Group();

  const ringGeo = new THREE.RingGeometry(radius * 0.74, radius, 24);
  ringGeo.rotateX(-Math.PI / 2);
  const ringMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(PALETTE3D.extract),
    transparent: true,
    opacity: 0.55,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.position.y = u(0.04);
  group.add(ring);

  const beamGeo = new THREE.CylinderGeometry(
    radius * 0.46, radius * 0.86, u(VIEW3D.extractBeamHeight),
    VIEW3D.level.extractBeamSegments, 1, true,
  );
  const beamMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(PALETTE3D.extract),
    transparent: true,
    opacity: 0.16,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const beam = new THREE.Mesh(beamGeo, beamMat);
  beam.position.y = u(VIEW3D.extractBeamHeight) / 2;
  group.add(beam);

  group.userData = { ring, beam, ringMat, beamMat };
  return group;
}

/* ============================ POI 目标点 ============================ */

/**
 * 数据终端：立式机柜 + 斜面发光屏幕（面朝 -Z）。
 * 屏幕用 PALETTE3D.terminal 自发光，破解后由渲染层改成 terminalHacked。
 * 约 0.7m 宽 × 1.4m 高，原点在底部中心。
 * @returns {THREE.Group} 终端模型（userData 暴露 mats / screenMat / _lastColor）
 */
export function buildTerminalModel() {
  const group = new THREE.Group();
  const bodyMat = lowPolyMat(PALETTE3D.metal);
  const baseMat = lowPolyMat(PALETTE3D.safeTrim);
  const screenMat = lowPolyMat(PALETTE3D.terminal, { emissive: PALETTE3D.terminal });

  // 底座
  const base = new THREE.Mesh(new THREE.BoxGeometry(u(0.80), u(0.18), u(0.70)), baseMat);
  base.position.y = u(0.09);
  group.add(base);

  // 机柜主体
  const cabinet = new THREE.Mesh(new THREE.BoxGeometry(u(0.70), u(1.00), u(0.50)), bodyMat);
  cabinet.position.y = u(0.18 + 0.50);
  group.add(cabinet);

  // 顶盖
  const cap = new THREE.Mesh(new THREE.BoxGeometry(u(0.74), u(0.12), u(0.54)), bodyMat);
  cap.position.y = u(0.18 + 1.00 + 0.06);
  group.add(cap);

  // 斜面屏幕（朝 -Z 面，顶部向后倾斜，便于俯视辨识）
  const screenGeo = new THREE.BoxGeometry(u(0.58), u(0.44), u(0.06));
  screenGeo.rotateX(0.32); // 顶部后倾
  const screen = new THREE.Mesh(screenGeo, screenMat);
  screen.position.set(0, u(0.95), -u(0.27));
  group.add(screen);

  const mats = [bodyMat, baseMat, screenMat];
  group.traverse((o) => { if (o.isMesh) o.castShadow = true; });

  group.userData = {
    mats,
    screenMat,
    _lastColor: null, // 渲染层缓存比对用，避免逐帧写材质
  };
  return group;
}

/**
 * M-03 闸刀：底座 + 立柱 + 可扳动拉杆（面朝 -Z）。
 * 未拉时拉杆自发光琥珀（PALETTE3D.airdrop），拉下后渲染层改成 terminalHacked 绿。
 * 约 0.6m 宽 × 1.1m 高，原点在底部中心；结构与终端同构，便于共用交互模型。
 * @returns {THREE.Group} 闸刀模型（userData 暴露 leverMat / _lastColor）
 */
export function buildSwitchModel() {
  const group = new THREE.Group();
  const metal = lowPolyMat(PALETTE3D.metal);
  const trim = lowPolyMat(PALETTE3D.safeTrim);
  const leverMat = lowPolyMat(PALETTE3D.airdrop, { emissive: PALETTE3D.airdrop });

  const base = new THREE.Mesh(new THREE.BoxGeometry(u(0.62), u(0.16), u(0.52)), trim);
  base.position.y = u(0.08);
  group.add(base);
  const post = new THREE.Mesh(new THREE.BoxGeometry(u(0.20), u(0.86), u(0.18)), metal);
  post.position.y = u(0.16 + 0.43);
  group.add(post);
  // 拉杆向上前倾，拉开与终端方盒的轮廓差异（一眼能认出"这是能扳的东西"）
  const leverGeo = new THREE.BoxGeometry(u(0.13), u(0.52), u(0.12));
  leverGeo.rotateX(-0.38);
  const lever = new THREE.Mesh(leverGeo, leverMat);
  lever.position.set(0, u(0.99), -u(0.16));
  group.add(lever);
  const grip = new THREE.Mesh(new THREE.BoxGeometry(u(0.22), u(0.13), u(0.18)), trim);
  grip.position.set(0, u(1.22), -u(0.26));
  group.add(grip);

  group.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  group.userData = { leverMat, _lastColor: null };
  return group;
}

/**
 * 空投信标：地面光环 + 向上光柱（比撤离点更亮更高，突出"稀有"）。
 * 半径以场景单位传入（与 buildExtractMarker 一致，直接吃逻辑半径、不额外套 u()）。
 * @param {number} radius 半径（场景单位）
 * @returns {THREE.Group} 信标组（userData 暴露 ring / beam / mats）
 */
export function buildAirdropBeacon(radius) {
  const group = new THREE.Group();
  const color = PALETTE3D.airdrop;

  const ringGeo = new THREE.RingGeometry(radius * 0.6, radius, 28);
  ringGeo.rotateX(-Math.PI / 2);
  const ringMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(color),
    transparent: true,
    opacity: 0.7,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.position.y = u(0.05);
  group.add(ring);

  // 比撤离点更高（×1.4）的传说金光柱
  const beamH = u(VIEW3D.extractBeamHeight * 1.4);
  const beamGeo = new THREE.CylinderGeometry(
    radius * 0.36, radius * 0.70, beamH,
    VIEW3D.level.extractBeamSegments, 1, true,
  );
  const beamMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(color),
    transparent: true,
    opacity: 0.30, // 比撤离点更亮
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const beam = new THREE.Mesh(beamGeo, beamMat);
  beam.position.y = beamH / 2;
  group.add(beam);

  group.userData = { ring, beam, mats: [ringMat, beamMat] };
  return group;
}

/**
 * 构建一辆越野载具（车头朝 +X，与逻辑角 0 一致）。
 * 低多边形：底盘 + 驾驶舱 + 货斗 + 4 个轮子 + 挡风玻璃，全部程序化，无外部资源。
 *
 * P1-2 性能：载具是纯静态场景道具（轮子不转，全仓无 wheels 引用），原先 13 个独立 Mesh
 * = 13 draw；改为**按材质合并几何**，5 种材质各 1 个 Mesh = 5 draw。视觉逐面一致，
 * 只是少了 8 次 draw call。若将来要轮子滚动，需把 wheel 组拆回独立 Mesh。
 * @returns {THREE.Group} 载具模型（userData 暴露 mats 供统一改色）
 */
export function buildVehicleModel() {
  const group = new THREE.Group();
  const bodyMat = lowPolyMat(PALETTE3D.vehicleBody || PALETTE3D.metal);
  const darkMat = lowPolyMat(PALETTE3D.vehicleDark || '#2A2E33');
  const glassMat = lowPolyMat(PALETTE3D.vehicleGlass || '#7FA8C4');
  const wheelMat = lowPolyMat('#15171A');
  const lampMat = lowPolyMat('#F2E2B0', { emissive: '#F2E2B0' });

  const L = 4.3; // 车长（米）
  const W = 1.95; // 车宽
  const wheelR = 0.42;
  const cabLen = L * 0.42;

  // 按材质收集已就位的几何，最后各合并成 1 个 Mesh（视觉不变，draw 13→5）。
  const byMat = new Map();
  const add = (mat, geo) => { if (!byMat.has(mat)) byMat.set(mat, []); byMat.get(mat).push(geo); };
  const box = (sx, sy, sz, x, y, z) => at(new THREE.BoxGeometry(u(sx), u(sy), u(sz)), x, y, z);

  add(darkMat, box(L, 0.55, W, 0, u(wheelR + 0.12), 0));                 // 底盘
  add(bodyMat, box(L * 0.92, 0.62, W * 0.96, 0, u(wheelR + 0.55), 0));   // 车身
  add(bodyMat, box(cabLen, 0.62, W * 0.86, u(L * 0.16), u(wheelR + 1.15), 0)); // 驾驶舱
  add(glassMat, box(0.08, 0.44, W * 0.74, u(L * 0.16 + cabLen / 2 + 0.02), u(wheelR + 1.15), 0));
  for (const dz of [-1, 1]) {
    add(bodyMat, box(L * 0.30, 0.30, 0.10, -u(L * 0.24), u(wheelR + 0.95), dz * u(W * 0.46))); // 货斗围栏
  }
  add(bodyMat, box(0.10, 0.30, W * 0.92, -u(L * 0.38), u(wheelR + 0.95), 0)); // 尾板

  // 4 个轮子：共享一个已旋转的圆柱原型，每份 clone 后平移到位再合并
  const wheelProto = new THREE.CylinderGeometry(u(wheelR), u(wheelR), u(0.26), 10);
  wheelProto.rotateX(Math.PI / 2);
  for (const dx of [1, -1]) {
    for (const dz of [1, -1]) {
      add(wheelMat, at(wheelProto.clone(), dx * u(L * 0.30), u(wheelR), dz * u(W * 0.50)));
    }
  }
  wheelProto.dispose();

  // 车灯（车头两盏，自发光便于远处识别）
  for (const dz of [-1, 1]) {
    add(lampMat, box(0.08, 0.18, 0.22, u(L * 0.47), u(wheelR + 0.62), dz * u(W * 0.30)));
  }

  for (const [mat, geos] of byMat) {
    const merged = mergeGeometries(geos);
    for (const g of geos) g.dispose();
    const mesh = new THREE.Mesh(merged, mat);
    mesh.castShadow = true;
    group.add(mesh);
  }
  group.userData = { mats: [bodyMat, darkMat, glassMat, wheelMat, lampMat] };
  return group;
}

/* ============================ 敌人 ============================ */

/**
 * 构建一个敌人模型（独立 Group，便于各自转向与受击闪红）。
 * @param {string} typeId 敌人类型（patrol / elite / marksman / rusher）
 * @returns {THREE.Group} 敌人模型
 */
export function buildEnemyModel(typeId, opts = {}) {
  // 体型：精英与精确射手用大号，冲锋兵用瘦小号，其余用标准
  const dims = VIEW3D.enemy;
  const dim = (typeId === 'elite' || typeId === 'marksman')
    ? dims.elite
    : (typeId === 'rusher' ? dims.rusher : dims.patrol);
  const tints = {
    patrol: PALETTE3D.enemyPatrol,
    elite: PALETTE3D.enemyElite,
    marksman: PALETTE3D.enemyMarksman,
    rusher: PALETTE3D.enemyRusher,
  };
  // opts.tint 允许复用同一套建模逻辑给友军（改色），不改变敌人默认外观。
  const tint = (opts && opts.tint) || tints[typeId] || PALETTE3D.enemyPatrol;
  const group = new THREE.Group();
  // Q1 B1：节点映射（ENEMY_RIG_MAP）；旋转序 YXZ 让死亡倒地沿自身朝向绕本地 X 轴倒下
  group.name = ENEMY_RIG_MAP.root;
  group.rotation.order = 'YXZ';
  // P0-3：远距离/低画质可隐藏的小部件（脸、眼、眉、鼻、耳罩、帽檐、弹匣袋、肩甲、背包顶）。
  // 它们对轮廓识别贡献很小，但每个都是一次 draw；GLB 接管后整组程序化部件会被隐藏。
  const detailMeshes = [];

  const bodyMat = lowPolyMat(tint); // 军服（布料：Lambert 足够，省 PBR 光循环）
  const darkMat = lowPolyMat(PALETTE3D.vmDark); // 背心 / 靴 / 手套 / 耳机
  // W6：只给金属武器 + 玻璃镜片升 Standard —— 这两件近景最容易读出"塑料 vs 真材质"。
  // 布料/皮肤/背包留 Lambert：16 敌人 × 7 材质全上 PBR 会吃满移动端帧率预算。
  const gunMat = PBR3D.actorMetal
    ? lowPolyMat(PALETTE3D.vmBody, {
      standard: true, // 保留默认 flatShading：枪/盔是硬边方盒，平滑着色会把棱角抹圆
      roughness: PBR3D.actorMetalRoughness, metalness: PBR3D.actorMetalness,
    })
    : lowPolyMat(PALETTE3D.vmBody);
  const skinMat = lowPolyMat(PALETTE3D.hand); // 面部与手（皮肤色）
  const helmetMat = lowPolyMat(PALETTE3D.helmet);
  const packMat = lowPolyMat(PALETTE3D.backpack);
  // 护目镜镜片：不要用纯黑，留一点冷色反光，近看才有"玻璃"而不是"黑洞"
  const lensMat = PBR3D.actorMetal
    ? lowPolyMat('#5E7E86', {
      standard: true,
      roughness: PBR3D.actorLensRoughness, metalness: PBR3D.actorLensMetalness,
    })
    : lowPolyMat('#5E7E86');
  // mats 用于受击闪红，因此要覆盖所有可见材质
  const mats = [bodyMat, darkMat, gunMat, skinMat, helmetMat, packMat, lensMat];

  // #P0-2 夜战可见性：给敌人全体可见材质加一层轻微自发光，暗处也能看清轮廓
  // （30m 外仍可见）。baseEmissive 会被 renderer3d 的受击闪红逻辑还原，
  // 空闲帧不会被刷成纯黑而丢失底亮度。友军走独立的绿色自发光，便于战场上和敌人区分。
  const ENEMY_EM = new THREE.Color((opts && opts.emissive) || VIEW3D.enemyEmissive);
  const ENEMY_EMI = (opts && opts.emissiveIntensity != null)
    ? opts.emissiveIntensity
    : VIEW3D.enemyEmissiveIntensity;
  for (const m of mats) {
    m.emissive.copy(ENEMY_EM);
    m.emissiveIntensity = ENEMY_EMI;
    m.userData.baseEmissive = ENEMY_EM.clone();
  }

  const legH = u(dim.legH);
  const torsoH = u(dim.torsoH);
  const torsoW = u(dim.torsoW);
  const torsoD = u(dim.torsoD);
  const headR = u(dim.headR);

  /* ---------- 下半身：髋 → 大腿 → 膝（护膝）→ 小腿 → 靴 ----------
   * 比例按真人重排：髋高 ≈ 身高一半，大腿 / 小腿 / 靴 ≈ 0.50 / 0.38 / 0.12。
   * 旧的 0.72m 腿 + 0.95m 躯干是"Q 版"比例，站在 3m 内一眼就露馅（本作是 CQB）。
   */
  const thighH = legH * 0.50;
  const shinH = legH * 0.38;
  const bootH = legH * 0.12;
  const legW = u(0.165);
  const legD = u(0.185);
  const legs = [];
  for (const side of [-1, 1]) {
    const hip = new THREE.Group(); // 髋关节：走路时绕它摆动整条腿
    hip.position.set(side * torsoW * 0.22, legH, 0);

    const thigh = new THREE.Mesh(new THREE.BoxGeometry(legW, thighH, legD), bodyMat);
    thigh.position.y = -thighH / 2;
    hip.add(thigh);

    const knee = new THREE.Group(); // 膝关节：抬腿时弯小腿
    knee.position.y = -thighH;
    const shin = new THREE.Mesh(new THREE.BoxGeometry(legW * 0.94, shinH, legD * 0.92), bodyMat);
    shin.position.y = -shinH / 2;
    knee.add(shin);

    // 护膝：贴在膝关节正面（-Z 是正面），是"战术装备"最容易读出的一件
    const kneePad = new THREE.Mesh(new THREE.BoxGeometry(legW * 1.02, u(0.13), u(0.055)), darkMat);
    kneePad.position.set(0, -shinH * 0.10, -legD * 0.50);
    knee.add(kneePad);
    detailMeshes.push(kneePad);

    const boot = new THREE.Mesh(new THREE.BoxGeometry(legW * 1.06, bootH, legD * 1.55), darkMat);
    boot.position.set(0, -shinH - bootH / 2, -u(0.035));
    knee.add(boot);

    hip.add(knee);
    group.add(hip);
    legs.push({ hip, knee });
  }

  /* ---------- 躯干（整体作为一个 Group，便于做呼吸 / 步行的上下起伏） ---------- */
  const torso = new THREE.Group();
  torso.name = ENEMY_RIG_MAP.torso;
  torso.position.y = legH;
  group.add(torso);

  const pelvis = new THREE.Mesh(new THREE.BoxGeometry(torsoW * 0.94, torsoH * 0.18, torsoD), darkMat);
  pelvis.position.y = torsoH * 0.09;
  torso.add(pelvis);

  const abdomen = new THREE.Mesh(new THREE.BoxGeometry(torsoW * 0.88, torsoH * 0.26, torsoD * 0.94), bodyMat);
  abdomen.position.y = torsoH * 0.38;
  torso.add(abdomen);

  const chest = new THREE.Mesh(new THREE.BoxGeometry(torsoW, torsoH * 0.30, torsoD), bodyMat);
  chest.position.y = torsoH * 0.70;
  torso.add(chest);

  // 板甲：前后两片 + 肩带。一整块"马甲"盒子会把腰线糊死，分开才有"穿在人身上"的层次。
  const carrierF = new THREE.Mesh(new THREE.BoxGeometry(torsoW * 1.02, torsoH * 0.40, u(0.055)), darkMat);
  carrierF.position.set(0, torsoH * 0.60, -torsoD * 0.52);
  torso.add(carrierF);
  const carrierB = new THREE.Mesh(new THREE.BoxGeometry(torsoW * 1.02, torsoH * 0.42, u(0.06)), darkMat);
  carrierB.position.set(0, torsoH * 0.58, torsoD * 0.50);
  torso.add(carrierB);
  for (const side of [-1, 1]) {
    const strap = new THREE.Mesh(new THREE.BoxGeometry(torsoW * 0.16, torsoH * 0.34, u(0.05)), darkMat);
    strap.position.set(side * torsoW * 0.28, torsoH * 0.86, -torsoD * 0.30);
    torso.add(strap);
    detailMeshes.push(strap);
  }

  // 胸前弹匣袋 ×3 + 侧袋
  for (const i of [-1, 0, 1]) {
    const pouch = new THREE.Mesh(new THREE.BoxGeometry(torsoW * 0.22, torsoH * 0.18, u(0.05)), packMat);
    pouch.position.set(i * torsoW * 0.28, torsoH * 0.40, -torsoD * 0.60);
    torso.add(pouch);
    detailMeshes.push(pouch);
  }
  for (const side of [-1, 1]) {
    const sidePouch = new THREE.Mesh(new THREE.BoxGeometry(u(0.06), torsoH * 0.22, torsoD * 0.52), packMat);
    sidePouch.position.set(side * torsoW * 0.56, torsoH * 0.34, 0);
    torso.add(sidePouch);
    detailMeshes.push(sidePouch);
  }

  // 腰带
  const belt = new THREE.Mesh(new THREE.BoxGeometry(torsoW * 1.04, u(0.06), torsoD * 1.06), darkMat);
  belt.position.y = torsoH * 0.06;
  torso.add(belt);

  // 肩垫：把肩线撑出去，远看才有"战术背心"的方肩轮廓
  for (const side of [-1, 1]) {
    const pad = new THREE.Mesh(new THREE.BoxGeometry(torsoW * 0.26, u(0.07), torsoD * 0.86), darkMat);
    pad.position.set(side * (torsoW * 0.46), torsoH * 0.94, 0);
    torso.add(pad);
    detailMeshes.push(pad);
  }

  /* ---------- 颈 + 头 + 头盔（近景经得起看，远景靠盔形撑剪影） ---------- */
  const neckH = u(0.07);
  const neck = new THREE.Mesh(new THREE.BoxGeometry(u(0.10), neckH, u(0.10)), skinMat);
  neck.position.y = torsoH + neckH * 0.5;
  torso.add(neck);

  const head = new THREE.Group(); // 头部独立成组，便于做扫视
  head.name = ENEMY_RIG_MAP.head;
  head.position.y = torsoH + neckH + headR;
  torso.add(head);

  const headW = headR * 1.70;
  const headH2 = headR * 2.0;
  const headD = headR * 1.78;
  const skull = new THREE.Mesh(new THREE.BoxGeometry(headW, headH2, headD), skinMat);
  head.add(skull);

  // 面部：下半张脸是面罩，上半张被护目镜压住 —— 特警/步兵就是这个观感。
  // 不再画"两只卡通大眼睛"：远看是两条反光带，近看才分得清轮廓。
  const faceZ = -headD / 2 - u(0.004);
  const mask = new THREE.Mesh(new THREE.BoxGeometry(headW * 0.86, headH2 * 0.34, u(0.035)), darkMat);
  mask.position.set(0, -headH2 * 0.20, faceZ);
  head.add(mask);
  detailMeshes.push(mask);

  const goggle = new THREE.Mesh(new THREE.BoxGeometry(headW * 0.94, headH2 * 0.20, u(0.03)), lensMat);
  goggle.position.set(0, headH2 * 0.10, faceZ - u(0.012));
  head.add(goggle);
  detailMeshes.push(goggle);

  // 通讯耳罩
  for (const side of [-1, 1]) {
    const cup = new THREE.Mesh(new THREE.BoxGeometry(u(0.035), headH2 * 0.40, headD * 0.52), darkMat);
    cup.position.set(side * (headW * 0.5 + u(0.008)), -headH2 * 0.04, 0);
    head.add(cup);
    detailMeshes.push(cup);
  }

  // 头盔：**方块盔**（不是裹住整颗头的球）。半球会把脸埋进去，近看只剩一颗黑疙瘩。
  const helmet = new THREE.Mesh(new THREE.BoxGeometry(headW * 1.18, headH2 * 0.52, headD * 1.16), helmetMat);
  helmet.position.y = headH2 * 0.26;
  head.add(helmet);
  const brim = new THREE.Mesh(new THREE.BoxGeometry(headW * 1.16, u(0.022), headD * 0.30), helmetMat);
  brim.position.set(0, headH2 * 0.06, -headD * 0.56);
  head.add(brim);
  detailMeshes.push(brim);
  // 夜视支架：额前那个小方块，是"现代步兵"最强的识别点
  const nvgMount = new THREE.Mesh(new THREE.BoxGeometry(u(0.05), u(0.045), u(0.05)), darkMat);
  nvgMount.position.set(0, headH2 * 0.18, -headD * 0.60);
  head.add(nvgMount);
  detailMeshes.push(nvgMount);
  // 盔带：绕盔一周的深色带子，把"方块盔"从"一个盒子"变成"戴上去的装备"
  const helmetBand = new THREE.Mesh(new THREE.BoxGeometry(headW * 1.20, u(0.030), headD * 1.18), darkMat);
  helmetBand.position.y = headH2 * 0.08;
  head.add(helmetBand);
  detailMeshes.push(helmetBand);
  // 下颌带：从耳罩垂到下巴，近看才有的细节，远看是一条竖线
  for (const side of [-1, 1]) {
    const chinStrap = new THREE.Mesh(new THREE.BoxGeometry(u(0.016), headH2 * 0.44, u(0.016)), darkMat);
    chinStrap.position.set(side * headW * 0.34, -headH2 * 0.42, -headD * 0.18);
    head.add(chinStrap);
    detailMeshes.push(chinStrap);
  }

  /* ---------- 背包（模型面朝 -Z，背包在 +Z 侧） ---------- */
  const pack = new THREE.Mesh(
    new THREE.BoxGeometry(torsoW * 0.62, torsoH * 0.54, u(0.17)),
    packMat,
  );
  pack.position.set(0, torsoH * 0.60, torsoD * 0.66);
  torso.add(pack);
  const packTop = new THREE.Mesh(new THREE.BoxGeometry(torsoW * 0.42, u(0.08), u(0.12)), darkMat);
  packTop.position.set(0, torsoH * 0.88, torsoD * 0.64);
  torso.add(packTop);
  detailMeshes.push(packTop);
  // 电台天线：细长一条，对剪影贡献极大（远处一眼能看出"背了电台的人"）
  const antenna = new THREE.Mesh(new THREE.BoxGeometry(u(0.018), u(0.34), u(0.018)), darkMat);
  antenna.position.set(torsoW * 0.24, torsoH * 0.98, torsoD * 0.70);
  torso.add(antenna);
  detailMeshes.push(antenna);

  /* ---------- 手臂：肩 → 上臂 → 肘 → 前臂 → 手 ---------- */
  const arms = [];
  const upperH = torsoH * 0.42;
  const foreH = torsoH * 0.38;
  for (const side of [-1, 1]) {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * (torsoW * 0.5 + u(0.02)), torsoH * 0.86, 0);

    const upper = new THREE.Mesh(new THREE.BoxGeometry(u(0.105), upperH, u(0.115)), bodyMat);
    upper.position.y = -upperH / 2;
    shoulder.add(upper);

    const elbow = new THREE.Group();
    elbow.position.y = -upperH;
    const fore = new THREE.Mesh(new THREE.BoxGeometry(u(0.095), foreH, u(0.105)), bodyMat);
    fore.position.y = -foreH / 2;
    elbow.add(fore);
    const hand = new THREE.Mesh(new THREE.BoxGeometry(u(0.09), u(0.09), u(0.10)), darkMat);
    hand.position.y = -foreH - u(0.035);
    elbow.add(hand);

    shoulder.add(elbow);
    torso.add(shoulder);
    arms.push({ shoulder, elbow });
  }

  /* ---------- 武器与枪口火光 ---------- */
  const gun = new THREE.Mesh(
    new THREE.BoxGeometry(u(0.075), u(0.10), u(VIEW3D.enemy.gunLength)),
    gunMat,
  );
  gun.name = ENEMY_RIG_MAP.gun;
  gun.position.set(u(0.09), torsoH * 0.50, -u(VIEW3D.enemy.gunLength) * 0.42);
  torso.add(gun);
  const gunMag = new THREE.Mesh(new THREE.BoxGeometry(u(0.055), u(0.14), u(0.07)), darkMat);
  gunMag.position.set(u(0.09), torsoH * 0.38, -u(0.10));
  torso.add(gunMag);

  // B 档：枪口焰改 Sprite（真实火焰贴图 + Additive；纯色几何球只会在夜色里显成一个黄块）
  const flashTex = getMuzzleFlashTexture();
  const flashSize = u(VIEW3D.fx.muzzleFlashScale);
  const flash = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: flashTex,
      color: new THREE.Color(VIEW3D.fx.muzzleFlashColor),
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  // 原 Icosahedron 半径 u(0.34)*0.5 → 直径 u(0.34)；Sprite 是 1×1 面片，scale 取直径等效
  flash.scale.set(flashSize, flashSize, 1);
  flash.position.set(u(0.09), torsoH * 0.50, -u(VIEW3D.enemy.gunLength) * 0.95);
  flash.visible = false;
  torso.add(flash);

  group.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  // D-性能：同父+同材质的 detail 先合并，LOD 整体开关与动画跟随都不变，draw 大减。
  // 必须在 mergeRigidParts 之前：合并后的 mesh 已经在新 detailMeshes 里，会被正确 keep。
  const detailMerged = opts && opts.noMerge
    ? 0
    : mergeDetailMeshes(group, detailMeshes);
  // P1-2：关节组内的静态小件按材质合并（?glb=0 路径；GLB 接管后整组隐藏也省内存）。
  // keep 里必须含 detailMeshes（逐帧 visible）与 flash（枪口火光），否则 P0-3 LOD 会失效。
  // noMerge 只给单测 A/B 用，默认路径永远合并。
  const mergedAway = opts && opts.noMerge
    ? 0
    : mergeRigidParts(group, [...detailMeshes, flash, gun]);

  group.userData = {
    mats,
    flash,
    gun,
    head,
    detailMeshes,
    mergedAway,
    detailMerged, // D-性能：本次合并掉的 detail mesh 数（探针/护栏读真值）
    baseTint: new THREE.Color(tint),
    // 动画用的可动部件（渲染层按 walkPhase / wantsMove 驱动）
    parts: { torso, head, legs, arms, torsoBaseY: legH },
  };
  return group;
}

/* ---------- Q1-mech：Sculta 离线硬表面零件（arm_shell / joint_housing / grapple_claw） ----------
 * 三份 GLB 由 Sculta 离线生成（assets-src/sculta/*.sculta 为参数化源，运行时绝不加载）。这里只取
 * GLB 几何、不用其材质：顶点色分区写入后并入吊臂既有 bodyMat/pistonMat，合批后每臂仍是 1 mesh。
 * 构建保持同步：进图前 await preloadCraneParts() 预热（deploy 与探针都走它）→ 命中 GLB 分支；
 * 任一文件缺失/弱网失败（loadGLB 返回 null）→ cranePartGeo=null → buildCraneBossModel 走程序化回退。
 */
let cranePartGeo = null;
let cranePartPromise = null;

/** 取 gltf 场景里第一个 mesh 的几何（三个零件都是单 mesh 单 primitive，Y-up 已烘进顶点，无需 applyMatrix4） */
function craneFirstGeometry(gltf) {
  let geo = null;
  if (gltf && gltf.scene && typeof gltf.scene.traverse === 'function') {
    gltf.scene.traverse((o) => {
      if (!geo && o.isMesh && o.geometry && o.geometry.attributes && o.geometry.attributes.position) geo = o.geometry;
    });
  }
  return geo;
}

/**
 * 并行预热 3 个 Sculta 零件并缓存原始几何模板（幂等：重复调用复用同一 Promise）。
 * 存入模板后由 buildCraneBossModel 每次 clone 再变形/写色，绝不污染模板。
 * @returns {Promise<boolean>} 三份几何齐全为 true；任一失败为 false（调用方回落程序化分支）
 */
export function preloadCraneParts() {
  if (cranePartPromise) return cranePartPromise;
  cranePartPromise = (async () => {
    try {
      const gltfs = await Promise.all(CRANE_MODEL.sculta.files.map((rel) => loadGLB(rel)));
      const geos = gltfs.map(craneFirstGeometry);
      if (geos.length === 3 && geos.every(Boolean)) {
        cranePartGeo = { shell: geos[0].clone(), joint: geos[1].clone(), claw: geos[2].clone() };
        return true;
      }
    } catch (e) {
      // loadGLB 永不 reject；这里只兜非预期异常 —— 失败即回退程序化分支，不影响可玩性
    }
    cranePartGeo = null;
    return false;
  })();
  return cranePartPromise;
}

/** Sculta 零件模板是否已就绪（单测 / 诊断用；探针以 assetStatus 与模型 userData 双重证明） */
export function cranePartsReady() {
  return !!cranePartGeo;
}

/**
 * Q1 B2：吊臂机械 Boss 模型（全硬边几何，按「关节组 × 材质」合并，整模型 8 mesh ≤ drawBudget 10）。
 * Q1-mech：双臂换用 Sculta 硬表面零件（arm_shell 箱型臂壳 / joint_housing 螺栓法兰关节座 /
 *          grapple_claw 内勾爪），缺失时回退原程序化折臂（userData.craneModelSource 记录来源）。
 *
 * 表驱动入口：config.BOSSES.yard.modelKind = 'crane' → renderer 选择本工厂（不写 map.id / boss.id 硬编码）。
 * 造型：总高 2.25m / 肩宽 1.25m；粗液压腿柱 ×2 + 宽肩装甲块 + 前倾胸甲斜板 + 背部配重箱与卷扬机圆鼓
 *       + 肩后两条吊臂（短粗方臂 + 前伸斜臂 + 细钢缆 + C 形抓具）+ 横长红光灯带 + 面罩斜板 + 顶部警示灯。
 * 材质：橙黑工业涂装（CRANE_MODEL.orange / dark，Standard metalness 0.45 / roughness 0.55）；
 *       红灯带 emissive 用危险色 #E2574C。
 * 节点：root / torso / head / armL / armR / legs / gun 均按 ENEMY_RIG_MAP 或固定语义命名，
 *       动作驱动（落箱抬臂 / 横扫扭转 / 受击 / 倒地 / 换弹侧倾）只改这些节点的 rotation。
 *
 * @returns {THREE.Group} 吊臂模型（userData.parts 暴露可动节点，userData.mats 供受击闪红）
 */
export function buildCraneBossModel() {
  const C = CRANE_MODEL;
  // 分色走顶点色合批（bodyMat 单材质），只有银色金属件 pistonMat 与头舱灯带 lampMat 另分组
  // —— 保证「机械结构分色 + 多材质 groups」的同时 draw 相对 HEAD 不上升。
  const bodyMat = lowPolyMat('#ffffff', { vertexColors: true, standard: true, roughness: C.roughness, metalness: C.metalness });
  const pistonMat = lowPolyMat(C.pistonRod, { standard: true, roughness: C.pistonRoughness, metalness: C.pistonMetalness });
  // 头舱红灯带唯一材质白名单：MeshBasicMaterial + toneMapped=false，ACES 后保留纯红 #FF1414
  const lampMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(C.light), toneMapped: false });
  lampMat.userData.headLamp = true;
  lampMat.userData.whiteListReason = '头舱红灯带：Basic+toneMapped:false 防 ACES 压成橙/粉色（唯一白名单）';
  const mats = [bodyMat, pistonMat, lampMat];
  for (const m of mats) if (m.emissive) m.userData.baseEmissive = m.emissive.clone();
  // 颜色别名（配置单源，几何用顶点色落到 bodyMat；grilleMat 指银色金属活塞组）
  const orangeMat = C.orange, darkMat = C.dark, ironMat = C.iron,
    grilleMat = C.grille, cylMat = C.cylinder, cableMat = C.cable,
    bootMat = C.boot, bootTrimMat = C.bootTrim;
  const tint = (geo, color) => {
    const c = new THREE.Color(color);
    const n = geo.attributes.position.count;
    const arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i += 1) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
    geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    return geo;
  };

  const box = (w, h, d, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => {
    const g = new THREE.BoxGeometry(u(w), u(h), u(d));
    if (rx || ry || rz) g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)));
    g.translate(u(x), u(y), u(z));
    return g;
  };
  const cyl = (r0, r1, h, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, seg = 8) => {
    const g = new THREE.CylinderGeometry(u(r0), u(r1), u(h), seg);
    if (rx || ry || rz) g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)));
    g.translate(u(x), u(y), u(z));
    return g;
  };
  /** 方管沿 p0→p1 定向（米坐标） */
  const beam = (w, h, p0, p1) => {
    const a = new THREE.Vector3(u(p0[0]), u(p0[1]), u(p0[2]));
    const b = new THREE.Vector3(u(p1[0]), u(p1[1]), u(p1[2]));
    const d = b.clone().sub(a);
    const len = d.length();
    const g = new THREE.BoxGeometry(u(w), u(h), len);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), d.clone().normalize()));
    const mid = a.add(b).multiplyScalar(0.5);
    g.translate(mid.x, mid.y, mid.z);
    return g;
  };
  /** 圆管沿 p0→p1 定向（液压缸 / 钢缆） */
  const tube = (r, p0, p1, seg = 8) => {
    const a = new THREE.Vector3(u(p0[0]), u(p0[1]), u(p0[2]));
    const b = new THREE.Vector3(u(p1[0]), u(p1[1]), u(p1[2]));
    const d = b.clone().sub(a);
    const g = new THREE.CylinderGeometry(u(r), u(r), d.length(), seg);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize()));
    const mid = a.add(b).multiplyScalar(0.5);
    g.translate(mid.x, mid.y, mid.z);
    return g;
  };
  const ball = (r, x, y, z) => {
    const g = new THREE.SphereGeometry(u(r), 6, 5);
    g.translate(u(x), u(y), u(z));
    return g;
  };
  /** 按材质分批合并成 1 个 mesh（每材质仅 1 个 geometry group，draw 不随结构件数上升） */
  const multiMesh = (parts, name) => {
    const matList = [];
    for (const p of parts) if (!matList.includes(p.mat)) matList.push(p.mat);
    const batchGeos = matList.map((mat) => {
      const geos = parts.filter((p) => p.mat === mat).map((p) => p.geo);
      const g = mergeGeometries(geos, false);
      for (const x of geos) x.dispose();
      return g;
    });
    const g = mergeGeometries(batchGeos, true);
    for (const x of batchGeos) x.dispose();
    const m = new THREE.Mesh(g, matList.length === 1 ? matList[0] : matList);
    m.name = name;
    m.castShadow = true;
    m.receiveShadow = true;
    return m;
  };
  const P = (geo, color) => (color === C.pistonRod
    // 银色活塞杆走独立 pistonMat（无 vertexColors）；仍写入顶点色 → 与 bodyMat 合批后整臂不丢 color 属性
    // （mergeGeometries 只有「全部输入都有 color」才产出 color；缺一个就会让整臂顶点色被丢弃、橙甲变默认色）
    ? { geo: tint(geo, color), mat: pistonMat }
    : { geo: tint(geo, color), mat: bodyMat });
  const merged = (geos, color, name) => multiMesh(geos.map((geo) => (color === lampMat ? { geo, mat: lampMat } : P(geo, color))), name);

  const group = new THREE.Group();
  group.name = ENEMY_RIG_MAP.root;
  group.rotation.order = 'YXZ';

  /* ---------- 双腿：大腿 0.24 / 小腿 0.22 + 橙色护膝 + 铰链轴 + 工业靴（每腿 1 mesh） ---------- */
  const legH = C.legH;
  const L = C.legs;
  const legs = [];
  for (const side of [-1, 1]) {
    const hip = new THREE.Group();
    hip.position.set(u(side * C.stance / 2), u(legH), 0);
    const hipAxleLen = L.thighW + C.axle.extraLen;
    hip.add(multiMesh([
      P(box(L.thighW, 0.48, L.thighW, 0, -0.26, 0), darkMat), // 加粗大腿
      P(box(L.knee[0], L.knee[1], L.knee[2], 0, -0.52, -0.145), orangeMat), // 橙色护膝
      P(box(L.shinW, 0.40, L.shinW, 0, -0.74, 0), darkMat), // 加粗小腿
      P(cyl(C.axle.hipR, C.axle.hipR, hipAxleLen, 0, 0, 0, 0, 0, Math.PI / 2, 8), ironMat), // 髋关节轴
      P(cyl(C.axle.capR, C.axle.capR, 0.025, side * hipAxleLen / 2, 0, 0, 0, 0, Math.PI / 2, 8), grilleMat),
      P(cyl(C.axle.elbowR, C.axle.elbowR, L.shinW + C.axle.extraLen, 0, -0.52, 0, 0, 0, Math.PI / 2, 8), ironMat), // 膝轴
      P(cyl(0.022, 0.022, 0.38, side * 0.13, -0.75, -0.07, 0.06, 0, 0, 6), cylMat), // 外侧液压细杆
      P(box(L.boot[0], L.boot[1], L.boot[2], 0, -0.98, -0.05), bootMat), // 宽工业靴
      P(box(L.boot[0] + 0.01, 0.022, L.boot[2] + 0.01, 0, -1.039, -0.05), bootTrimMat), // 靴底薄边
    ], 'crane-leg'));
    group.add(hip);
    legs.push({ hip, knee: null });
  }

  /* ---------- 躯干：深铁灰正面装甲 ≥55% + 浅铁灰散热槽 + 竖向骨架 + 橙色仅肩甲外侧 ---------- */
  const torso = new THREE.Group();
  torso.name = ENEMY_RIG_MAP.torso;
  torso.position.y = u(legH);
  group.add(torso);
  const torsoParts = [
    P(box(0.88, 0.62, 0.12, 0, 0.48, -0.26), darkMat), // 正面主装甲板（深铁灰）
    P(box(0.70, 0.26, 0.36, 0, 0.16, -0.02), darkMat), // 下腹装甲
    P(box(0.07, 0.64, 0.14, 0.46, 0.48, -0.20), ironMat), // 左竖向骨架条
    P(box(0.07, 0.64, 0.14, -0.46, 0.48, -0.20), ironMat), // 右竖向骨架条
    P(box(0.52, 0.18, 0.36, 0, 0.06, 0), darkMat), // 髋连接块
    P(box(0.92, 0.05, 0.46, 0, 0.34, 0), ironMat), // 腰带
    P(box(0.34, 0.28, 0.40, 0.46, 0.98, 0, 0, 0, -0.3142), orangeMat), // 右肩甲外侧橙（顶 2.17 > 头舱 2.13，嵌入式）
    P(box(0.34, 0.28, 0.40, -0.46, 0.98, 0, 0, 0, 0.3142), orangeMat), // 左肩甲外侧橙
    P(box(0.34, 0.03, 0.42, 0.46, 1.13, 0, 0, 0, -0.3142), orangeMat), // 右肩甲顶面橙（Q1-polish：顶面/外侧面均橙）
    P(box(0.34, 0.03, 0.42, -0.46, 1.13, 0, 0, 0, 0.3142), orangeMat), // 左肩甲顶面橙
    // Q1-polish：躯干正面左右两条竖向橙装饰条（宽 0.055m，贴在前装甲板两侧）
    P(box(0.055, 0.56, 0.02, 0.385, 0.48, -0.33), orangeMat),
    P(box(0.055, 0.56, 0.02, -0.385, 0.48, -0.33), orangeMat),
    P(box(0.22, 0.22, 0.28, C.shoulderWidth * 0.40, 0.66, 0.06), ironMat), // 肩座
    P(box(0.22, 0.22, 0.28, -C.shoulderWidth * 0.40, 0.66, 0.06), ironMat),
    P(cyl(C.axle.shoulderR, C.axle.shoulderR, 0.32, C.shoulderWidth * 0.40, 0.66, 0.06, 0, 0, Math.PI / 2, 8), ironMat), // 肩轴
    P(cyl(C.axle.shoulderR, C.axle.shoulderR, 0.32, -C.shoulderWidth * 0.40, 0.66, 0.06, 0, 0, Math.PI / 2, 8), ironMat),
    P(cyl(0.058, 0.058, 0.03, C.shoulderWidth * 0.40 + 0.17, 0.66, 0.06, 0, 0, Math.PI / 2, 8), grilleMat), // 银色轴帽
    P(cyl(0.058, 0.058, 0.03, -C.shoulderWidth * 0.40 - 0.17, 0.66, 0.06, 0, 0, Math.PI / 2, 8), grilleMat),
    P(box(0.60, 0.44, 0.28, 0, 0.54, 0.34), darkMat), // 背部配重箱
    P(cyl(0.16, 0.16, 0.56, 0, 0.74, 0.34, 0, 0, Math.PI / 2, 10), ironMat), // 卷扬机圆鼓
  ];
  for (const y of [0.30, 0.39, 0.48]) torsoParts.push(P(box(0.52, 0.025, 0.03, 0, y, -0.328), grilleMat)); // 3 条浅铁散热槽
  torso.add(multiMesh(torsoParts, 'crane-torso-armor'));

  /* ---------- 嵌入式头舱：0.36×0.26×0.32 深铁舱 + 正面 0.30×0.055 纯红灯带 + 短天线（总高严格 2.25m） ---------- */
  const head = new THREE.Group();
  head.name = ENEMY_RIG_MAP.head;
  head.position.y = u(C.torsoToHead);
  torso.add(head);
  const cab = C.cabin;
  const cabParts = [
    P(box(cab.w, cab.h, cab.d, 0, 0, 0), ironMat), // 嵌入式头舱（顶 2.13 < 肩甲 2.17）
    P(box(cab.w + 0.04, 0.028, cab.d + 0.04, 0, cab.h / 2 + 0.014, 0), darkMat), // 深铁护框
    P(box(0.03, cab.h, cab.d + 0.02, cab.w / 2 + 0.015, 0, 0), darkMat),
    P(box(0.03, cab.h, cab.d + 0.02, -cab.w / 2 - 0.015, 0, 0), darkMat),
    P(box(0.05, 0.022, 0.05, 0, cab.h / 2 + 0.011, 0.02), ironMat), // 天线座
    P(cyl(cab.antennaR, cab.antennaR, cab.antennaH, 0, cab.h / 2 + cab.antennaH / 2, 0.02, 0, 0, 0, 6), ironMat),
  ];
  const cabinMesh = multiMesh(cabParts, 'crane-head-cabin');
  head.add(cabinMesh);
  const lp = C.lamp;
  const lampZ = -cab.d / 2 - lp.protrude + 0.02; // 前半凸出头舱正面 0.015m
  const lampMesh = merged([
    box(lp.w, lp.h, 0.04, 0, lp.y, lampZ),
  ], lampMat, 'crane-head-light');
  lampMesh.userData.headLamp = true;
  head.add(lampMesh);

  /* ---------- 肩后双吊臂：Q1-mech 换装 Sculta 硬表面零件（箱型臂壳/螺栓法兰关节座/内勾爪）+ 液压缸 + 钢缆（每臂 1 mesh） ---------- */
  const SC = C.sculta;
  const glbParts = cranePartGeo; // { shell, joint, claw } | null
  const craneModelSource = glbParts ? 'sculta' : 'fallback';
  const U4 = new THREE.Matrix4().makeScale(u(1), u(1), u(1));
  const colOrange = new THREE.Color(C.orange);
  const colDark = new THREE.Color(C.dark);
  const colGrille = new THREE.Color(C.grille);
  const keep = (geo) => ({ geo, mat: bodyMat }); // 分区顶点色已写好，不再 tint 覆盖
  /** 按顶点写色（回调返回 THREE.Color），不动位置 */
  const paint = (geo, fn) => {
    const pos = geo.attributes.position;
    const arr = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i += 1) {
      const c = fn(pos.getX(i), pos.getY(i), pos.getZ(i));
      arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    return geo;
  };
  // GLB 只有 POSITION/NORMAL（无 uv）：补零 uv，与程序化 box/cyl/tube 的属性集合对齐，合并后 uv 不丢
  const withUv = (g) => {
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    return g;
  };
  /** Sculta arm_shell 实例：套箍环/梁身按几何分色 → 归零 min.y → 缩放到长度/截面 → 旋到 dir → 平移到 start（米）→ 整体 ×u
   *  collar 缺省用 SC.shellCollar（根部+前端两段端箍都算套箍）；传 {lo:-1,hi} 可只认前端套箍（根部并入梁身色） */
  const shellGeo = (tmpl, dirV, start, len, xz, bodyCol, collarCol, collar = SC.shellCollar) => {
    // 臂壳是 union+smooth 后焊死的单壳体：套箍环与梁身共用环线顶点（长侧面从 y=0.032 直连到 0.45/0.688，中间无环可插值），
    // 逐顶点涂色只会得到整片渐变。先转成非索引逐面分色：三段顶点全落在端箍环带内 → 套箍色；其余（梁身面/跨界面）→ 梁身色。
    const g = tmpl.index ? tmpl.toNonIndexed() : tmpl.clone();
    g.computeBoundingBox();
    const bb = g.boundingBox;
    const minY = bb.min.y;
    const L0 = Math.max(1e-6, bb.max.y - bb.min.y);
    const CL = collar;
    const pos = g.attributes.position;
    const colArr = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i += 3) {
      let allLo = true; let allHi = true;
      for (let k = 0; k < 3; k += 1) {
        const y = pos.getY(i + k);
        if (y > CL.lo) allLo = false;
        if (y < CL.hi) allHi = false;
      }
      const c = allLo || allHi ? collarCol : bodyCol;
      for (let k = 0; k < 3; k += 1) {
        colArr[(i + k) * 3] = c.r; colArr[(i + k) * 3 + 1] = c.g; colArr[(i + k) * 3 + 2] = c.b;
      }
    }
    g.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
    // 组合矩阵：先平移到 min.y=0 → 缩放(sy, xz) → 旋转到 dir → 平移到 start（米）→ ×u
    const M = new THREE.Matrix4().makeTranslation(0, -minY, 0);
    M.premultiply(new THREE.Matrix4().makeScale(xz, len / L0, xz));
    M.premultiply(new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dirV)));
    M.premultiply(new THREE.Matrix4().makeTranslation(start[0], start[1], start[2]));
    M.premultiply(U4);
    g.applyMatrix4(M);
    return withUv(g);
  };
  /** Sculta joint_housing 实例：局部 +Y（螺栓毂端）指向 dirV；法兰/毂侧深铁，毂顶+螺栓浅铁灰 */
  const jointGeo = (tmpl, dirV, center) => {
    const g = tmpl.clone();
    paint(g, (x, y) => (y > SC.jointHubY ? colGrille : colDark));
    const M = new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dirV));
    M.premultiply(new THREE.Matrix4().makeTranslation(center[0], center[1], center[2]));
    M.premultiply(U4);
    g.applyMatrix4(M);
    return withUv(g);
  };
  /** Sculta grapple_claw 实例：基向量矩阵——局部 +X（内勾方向）指向圆心 (-cs,0,-sn)，+Y 朝上，Z=cross(X,Y) */
  const clawGeo = (tmpl, mount, phi, s, color) => {
    const cs = Math.cos(phi); const sn = Math.sin(phi);
    const xA = new THREE.Vector3(-cs, 0, -sn);
    const yA = new THREE.Vector3(0, 1, 0);
    const zA = new THREE.Vector3().crossVectors(xA, yA);
    const g = tmpl.clone();
    tint(g, color);
    const M = new THREE.Matrix4().makeBasis(xA, yA, zA).multiply(new THREE.Matrix4().makeScale(s, s, s));
    M.premultiply(new THREE.Matrix4().makeTranslation(mount[0], mount[1], mount[2]));
    M.premultiply(U4);
    g.applyMatrix4(M);
    return withUv(g);
  };
  /** 两个几何的顶点-顶点最小距离（场景单位；三爪不互穿自检） */
  const minVtxDist = (ga, gb) => {
    const pa = ga.attributes.position; const pb = gb.attributes.position;
    let m2 = Infinity;
    for (let i = 0; i < pa.count; i += 1) {
      const ax = pa.getX(i); const ay = pa.getY(i); const az = pa.getZ(i);
      for (let j = 0; j < pb.count; j += 1) {
        const dx = ax - pb.getX(j); const dy = ay - pb.getY(j); const dz = az - pb.getZ(j);
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < m2) m2 = d2;
      }
    }
    return Math.sqrt(m2);
  };
  /** 实测一段臂壳几何在 pinAxis 方向上的半宽（米，只取沿 dirV fromAlong..toAlong 段的顶点）→ 法兰背面贴臂微调依据 */
  const shellHalfAlong = (geo, startPt, dirV, pinV, fromAlong, toAlong) => {
    const pos = geo.attributes.position;
    const sx = u(startPt[0]); const sy = u(startPt[1]); const sz = u(startPt[2]);
    const f0 = fromAlong * u(1); const f1 = toAlong * u(1);
    let m = 0;
    for (let i = 0; i < pos.count; i += 1) {
      const vx = pos.getX(i) - sx; const vy = pos.getY(i) - sy; const vz = pos.getZ(i) - sz;
      const along = vx * dirV.x + vy * dirV.y + vz * dirV.z;
      if (along < f0 - 1e-6 || along > f1 + 1e-6) continue;
      const p = Math.abs(vx * pinV.x + vy * pinV.y + vz * pinV.z);
      if (p > m) m = p;
    }
    return m / u(1);
  };

  const makeArm = (side) => {
    const arm = new THREE.Group();
    arm.name = side < 0 ? 'crane-arm-l' : 'crane-arm-r';
    arm.position.set(u(side * 0.50), u(0.66), u(0.08));
    // 向外斜展 V 字（正面投影两臂占比 ≥15%）：横向分量加大、Z 前伸收敛，不增加 mesh
    const d1 = new THREE.Vector3(side * 0.86, 0.32, -0.52).normalize();
    const d2 = new THREE.Vector3(side * 0.42, -0.38, -0.78).normalize();
    const p0 = [0, 0, 0];
    const p1 = [d1.x * 0.72, d1.y * 0.72, d1.z * 0.72];
    const p2 = [p1[0] + d2.x * 0.55, p1[1] + d2.y * 0.55, p1[2] + d2.z * 0.55];
    const K = C.claw;
    const H = C.hydraulic;
    const parts = [];
    let clawGap = null;
    if (glbParts) {
      // 1) 两段箱型臂壳：主臂（橙梁身 + 根部箍环与前端台阶段 0.45→0.728 深铁套箍，长 mainLen 前收避开肘部）；
      //    前臂（深铁梁身 + 仅前端 0.687 以远橙套箍，根部箍环并入深铁梁身）。
      //    橙占比调色板：正面橙色像素占比门上限 28%；整段前端台阶段都涂橙/前臂根箍也涂橙会把占比顶过上限
      //    （实测 27.45%→收窄后见探针日志），故主臂前箍从几何台阶 0.45 起整段深铁、前臂只留最前端橙环压回余量。
      const mainShell = shellGeo(glbParts.shell, d1, p0, SC.mainLen, SC.mainXZ, colOrange, colDark, { lo: SC.shellCollar.lo, hi: SC.mainCollarHi });
      const foreStart = [p1[0] + d2.x * SC.foreStart, p1[1] + d2.y * SC.foreStart, p1[2] + d2.z * SC.foreStart];
      const foreShell = shellGeo(glbParts.shell, d2, foreStart, 0.55 - SC.foreStart, SC.foreXZ, colDark, colOrange, { lo: -1, hi: SC.shellCollar.hi });
      parts.push(keep(mainShell), keep(foreShell));
      // 2) 关节座：肘部两侧成对法兰（±pinAxis）+ 肩部外侧 1 个；法兰背面按实测臂壳半宽贴合（不悬空也不深埋）
      const pinRaw = new THREE.Vector3().crossVectors(d1, d2).normalize();
      const pinAxis = pinRaw.dot(new THREE.Vector3(side, 0.25, 0.3)) >= 0 ? pinRaw : pinRaw.clone().negate();
      const elbowHalf = Math.max(
        shellHalfAlong(mainShell, p0, d1, pinAxis, SC.mainLen - 0.20, SC.mainLen + 0.001),
        shellHalfAlong(foreShell, foreStart, d2, pinAxis, 0, 0.20),
      );
      const elbowDist = elbowHalf + SC.jointHalf - SC.jointPad;
      const elP = [p1[0] + pinAxis.x * elbowDist, p1[1] + pinAxis.y * elbowDist, p1[2] + pinAxis.z * elbowDist];
      const elN = [p1[0] - pinAxis.x * elbowDist, p1[1] - pinAxis.y * elbowDist, p1[2] - pinAxis.z * elbowDist];
      parts.push(keep(jointGeo(glbParts.joint, pinAxis, elP))); // +pinAxis 侧（外）
      parts.push(keep(jointGeo(glbParts.joint, pinAxis.clone().negate(), elN))); // -pinAxis 侧（内）
      // 肘销轴：沿 pinAxis 贯穿两侧中心孔（端面从毂外端面内缩 pinRecess）
      const pinHalf = elbowDist + SC.jointHubH - SC.pinRecess;      parts.push(P(tube(SC.pinR, [p1[0] - pinAxis.x * pinHalf, p1[1] - pinAxis.y * pinHalf, p1[2] - pinAxis.z * pinHalf],
        [p1[0] + pinAxis.x * pinHalf, p1[1] + pinAxis.y * pinHalf, p1[2] + pinAxis.z * pinHalf], 8), grilleMat));
      const shHalf = shellHalfAlong(mainShell, p0, d1, pinAxis, 0, 0.20);
      const shDist = shHalf + SC.jointHalf - SC.jointPad;
      const shBase = [d1.x * SC.shoulderSlide, d1.y * SC.shoulderSlide, d1.z * SC.shoulderSlide];
      parts.push(keep(jointGeo(glbParts.joint, pinAxis, [shBase[0] + pinAxis.x * shDist, shBase[1] + pinAxis.y * shDist, shBase[2] + pinAxis.z * shDist])));
    } else {
      // 回退程序化折臂（与 Q1-polish 相同的方块骨架 + 橙甲贴片 + X 向肘轴）
      const off = (p, dx) => [p[0] + side * dx, p[1], p[2]];
      const topPlate = (w, h, a, b, dy) => { const g = beam(w, h, a, b); g.translate(0, u(dy), 0); return g; };
      parts.push(
        P(beam(0.24, 0.24, p0, p1), darkMat), // 主斜臂深铁骨架
        P(beam(0.07, 0.22, off(p0, 0.13), off(p1, 0.13)), orangeMat), // 主臂外侧橙色装甲板
        P(topPlate(0.26, 0.075, p0, p1, 0.118), orangeMat), // 主臂顶面橙色装甲带
        P(beam(0.20, 0.20, p1, p2), darkMat), // 前臂深铁
        P(beam(0.06, 0.18, off(p1, 0.11), off(p2, 0.11)), orangeMat), // 前臂外侧橙色装甲板
        P(topPlate(0.22, 0.065, p1, p2, 0.098), orangeMat), // 前臂顶面橙色装甲带
        // 肘关节轴 + 银色轴帽
        P(cyl(C.axle.elbowR, C.axle.elbowR, 0.20, p1[0], p1[1], p1[2], 0, 0, Math.PI / 2, 8), ironMat),
        P(cyl(0.048, 0.048, 0.02, p1[0] - 0.11, p1[1], p1[2], 0, 0, Math.PI / 2, 8), grilleMat),
        P(cyl(0.048, 0.048, 0.02, p1[0] + 0.11, p1[1], p1[2], 0, 0, Math.PI / 2, 8), grilleMat),
      );
    }
    // 液压缸（两分支共用）：只贴主臂段下内侧（肩根 → d1 62% 处，约 0.42m），不再跨肘成 0.9m 黑细针；加粗 + 两端连接耳板
    const a = [p0[0] + side * H.root.side, p0[1] - H.root.drop, p0[2] - H.root.back];
    const b = [p1[0] * H.tip.at, p1[1] * H.tip.at - H.tip.drop, p1[2] * H.tip.at - H.tip.back];
    const at = (t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
    const rTube = Math.max(H.tubeR, 0.036);
    const rRod = Math.max(H.rodR, 0.022);
    const rHinge = Math.max(H.hingeR, 0.042);
    parts.push(P(tube(rTube, a, at(H.tubeFrac)), cylMat));
    parts.push(P(tube(rRod, at(H.tubeFrac - 0.10), b), C.pistonRod)); // 液压活塞银杆 #A9B2B8（pistonMat）
    parts.push(P(ball(rHinge, a[0], a[1], a[2]), ironMat));
    parts.push(P(ball(rHinge, b[0], b[1], b[2]), ironMat));
    const earTo = (pt) => {
      const t = pt[0] * d1.x + pt[1] * d1.y + pt[2] * d1.z; // 投影到主臂轴线
      const onAx = [d1.x * t, d1.y * t, d1.z * t];
      const dv = new THREE.Vector3(onAx[0] - pt[0], onAx[1] - pt[1], onAx[2] - pt[2]);
      if (dv.lengthSq() < 1e-8) return null;
      dv.normalize().multiplyScalar(0.07);
      return beam(H.ear[0], H.ear[1], pt, [pt[0] + dv.x, pt[1] + dv.y, pt[2] + dv.z]);
    };
    for (const pt of [a, b]) { const e = earTo(pt); if (e) parts.push(P(e, ironMat)); }
    // 钢缆 + 吊钩座 + 卸扣环
    const gz = p2[1] - K.cableLen;
    parts.push(P(tube(K.cableR, p2, [p2[0], gz, p2[2]], 6), cableMat));
    parts.push(P(box(K.seat[0], K.seat[1], K.seat[2], p2[0], gz - K.seat[1] / 2, p2[2]), ironMat));
    parts.push(P(cyl(0.028, 0.028, 0.05, p2[0], gz + 0.015, p2[2], 0, 0, 0, 6), grilleMat));
    if (glbParts) {
      // 爪盘：圆盘贴钩座底，覆盖 3 个耳座安装点（Sculta 弯钩内勾段长 0.076*scale，安装半径必须大于它才不互穿）
      const plateY = gz - K.seat[1] - SC.clawPlate.h / 2 + 0.02; // 盘顶嵌入钩座底 2cm
      parts.push(P(cyl(SC.clawPlate.r, SC.clawPlate.r, SC.clawPlate.h, p2[0], plateY, p2[2], 0, 0, 0, 12), ironMat));
      const mountY = plateY - SC.clawPlate.h / 2 + 0.005 - SC.clawEmbed; // 耳座原点再下嵌 clawEmbed 进爪盘
      const clawGeos = [];
      for (let k = 0; k < 3; k += 1) {
        const phi = k * (Math.PI * 2 / 3);
        const cs = Math.cos(phi); const sn = Math.sin(phi);
        const mount = [p2[0] + cs * SC.clawMountR, mountY, p2[2] + sn * SC.clawMountR];
        const g = clawGeo(glbParts.claw, mount, phi, SC.clawScale, C.iron);
        clawGeos.push(g);
        parts.push(keep(g));
      }
      clawGap = Math.min(
        minVtxDist(clawGeos[0], clawGeos[1]),
        minVtxDist(clawGeos[1], clawGeos[2]),
        minVtxDist(clawGeos[2], clawGeos[0]),
      ) / u(1);
    } else {
      // 回退程序化方块三爪
      const upRad = Math.sin(K.upperDeg * Math.PI / 180);
      const upY = -Math.cos(K.upperDeg * Math.PI / 180);
      const loA = (K.upperDeg - K.lowerAngleDeg) * Math.PI / 180; // 向内下回勾
      const loRad = Math.sin(loA);
      const loY = -Math.cos(loA);
      for (let k = 0; k < 3; k += 1) {
        const phi = k * (Math.PI * 2 / 3);
        const cs = Math.cos(phi); const sn = Math.sin(phi);
        const s0 = [p2[0] + cs * K.startR, gz - K.seat[1] / 2 + 0.01, p2[2] + sn * K.startR];
        const s1 = [s0[0] + cs * upRad * K.upperLen, s0[1] + upY * K.upperLen, s0[2] + sn * upRad * K.upperLen];
        const s2 = [s1[0] + cs * loRad * K.lowerLen, s1[1] + loY * K.lowerLen, s1[2] + sn * loRad * K.lowerLen];
        parts.push(P(beam(K.tube, K.tube, s0, s1), ironMat));
        parts.push(P(beam(K.tube, K.tube, s1, s2), ironMat));
      }
    }
    const armMesh = multiMesh(parts, side < 0 ? 'crane-arm-l-mesh' : 'crane-arm-r-mesh');
    arm.add(armMesh);
    torso.add(arm);
    arm.userData.craneArmInfo = {
      hydLen: Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]),
      clawGap,
    };
    return arm;
  };
  const armL = makeArm(-1);
  const armR = makeArm(1);
  armL.rotation.x = C.armBase;
  armR.rotation.x = C.armBase;

  /* ---------- 机载机枪：crane 确实会用枪射击（actBoss 末尾统一 updateFiring + BOSSES.yard.weapon）→
   * 不删枪，改为深铁色 #23272A 挂在左肩外侧/身后（不横伸在胸口正前方），保留 gun 节点供换弹侧倾复用 ---------- */
  const GM = C.gunMount;
  const gun = merged([
    box(0.10, 0.12, 0.56, GM.x, GM.y, GM.z),
    cyl(0.030, 0.030, 0.26, GM.x, GM.y, GM.z + 0.40, Math.PI / 2),
  ], C.gun, ENEMY_RIG_MAP.gun);
  gun.userData.tint = C.gun;
  torso.add(gun);

  /* 枪口焰 Sprite（沿用既有敌人枪焰贴图与尺寸；位置跟随移到左肩后外侧的机枪枪口） */
  const flashSize = u(VIEW3D.fx.muzzleFlashScale);
  const flash = new THREE.Sprite(new THREE.SpriteMaterial({
    map: getMuzzleFlashTexture(),
    color: new THREE.Color(VIEW3D.fx.muzzleFlashColor),
    transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  flash.scale.set(flashSize, flashSize, 1);
  flash.position.set(u(GM.x), u(GM.y), u(GM.z + 0.55));
  flash.visible = false;
  torso.add(flash);

  group.userData = {
    mats, flash, gun, head, kind: 'crane',
    cabinMesh, lampMesh, lampMat,
    // Q1-mech：'sculta' = 双臂 Sculta 零件组装；'fallback' = GLB 缺失时的程序化折臂
    craneModelSource,
    craneInfo: {
      source: craneModelSource,
      hydLen: armL.userData.craneArmInfo.hydLen,
      hydLenR: armR.userData.craneArmInfo.hydLen,
      clawGap: armL.userData.craneArmInfo.clawGap,
      clawGapR: armR.userData.craneArmInfo.clawGap,
    },
    detailMeshes: [],
    baseTint: new THREE.Color(C.orange),
    parts: {
      torso, head, legs, arms: [], armL, armR, gun,
      torsoBaseY: u(legH),
      upperChest: torso.getObjectByName('crane-torso-armor'),
    },
  };
  return group;
}
/**
 * 构建本地 AI 队友模型（复用敌人建模，改军服为绿色 + 绿色自发光，战场上可被一眼区分）。
 * @param {string} [color] 干员主色（来自 ally.color），缺省回落到 PALETTE3D.green
 * @returns {THREE.Group} 队友模型
 */
export function buildAllyModel(color) {
  return buildEnemyModel('patrol', {
    tint: color || PALETTE3D.green,
    emissive: '#0e3b2c',
    emissiveIntensity: VIEW3D.enemyEmissiveIntensity * 1.15,
  });
}

/* ======================= 局外：干员展示台模型 ======================= */

/**
 * 干员军服基色（按编制分工）。
 *
 * 展示台**不能**直接拿「干员主色」当军服色：主色是 UI 强调色（亮红 / 亮青 / 亮绿 / 亮橙），
 * 铺满全身就是一颗发光糖果（实测截图里那名"薄荷绿士兵"）。军服走统一的战术基色，
 * 干员主色只出现在胸章 / 肩章 / 盔带三个小件上 —— 远看是"一个兵"，近看才认得出是谁。
 */
export const OP_UNIFORM = {
  ASSAULT: '#4E523F', // 突击：橄榄绿
  RECON: '#3F4A47',   // 侦察：冷灰绿
  SUPPORT: '#544B3A', // 支援：沙棕
  CONTROL: '#463F39', // 控场：炭褐
};

/** 展示台通用装备色（比军服更深，负责"战术"质感与轮廓分层） */
const SHOWCASE_GEAR = {
  dark: '#1E2426',   // 板甲 / 靴 / 手套 / 头盔 / 枪身
  mid: '#2B3331',    // 背包 / 护膝 / 弹匣袋
  olive: '#39402F',  // 副色装备（枪套 / 侧袋）
  skin: '#9C7A57',   // 皮肤（比 PALETTE3D.hand 深一档：后者在棚拍灯下会白到发光）
  lens: '#5E7E86',   // 护目镜片
  trouser: '#3D4438', // 裤子（比军服深一档，与上衣拉开一个层次）
};

/**
 * 构建局外「装备配置」屏的干员展示模型。
 *
 * 为什么不复用 `buildEnemyModel`：那套模型是给 **10~40 米外的剪影识别** 设计的 ——
 * 头盔是一个半径 8.8 单位的二十面体球，把整颗头裹在里面，而脸板只有 6.0×5.5，
 * 于是深色球面从脸里穿出来，近看是"脸里长了两块黑疙瘩"；头宽 / 肩宽 = 0.53，
 * 比真人（≈0.34）胖一圈。远看没问题，摆到 226px 的展示台上就成了一颗大头棉花糖。
 * 展示台是**近景正面**，必须另建一套：真实比例（≈7.2 头身）、方块盔（不再是球）、
 * 护目镜 + 面罩（近景"有脸"，远景依然是清晰剪影）、低据枪姿态。
 *
 * 坐标系约定（与全项目一致）：模型面朝 **-Z**，+Z 是背后（背包侧），+Y 向上，1 单位 = 1/20 米。
 * 全部尺寸以**米**书写再走 `u()`，方便与 config 里的 VIEW3D 对照。
 *
 * @param {object} op 干员档案（operators.js）
 * @param {object} [opts]
 * @param {boolean} [opts.rifle=true] 是否持枪（单测/纯人形检查时可关）
 * @returns {THREE.Group} 展示用模型（调用方负责 dispose）
 */
export function buildOperatorShowcase(op, opts = {}) {
  const accent = (op && op.color) || '#E2574C';
  const uniform = OP_UNIFORM[(op && op.role)] || OP_UNIFORM.ASSAULT;

  const group = new THREE.Group();
  const matUniform = lowPolyMat(uniform);
  // 裤子比上衣深一档：全身只有一个亮度层会糊成一块布，分层才看得出"装备穿在人身上"
  const matTrouser = lowPolyMat(SHOWCASE_GEAR.trouser);
  const matDark = lowPolyMat(SHOWCASE_GEAR.dark);
  const matMid = lowPolyMat(SHOWCASE_GEAR.mid);
  const matOlive = lowPolyMat(SHOWCASE_GEAR.olive);
  const matSkin = lowPolyMat(SHOWCASE_GEAR.skin);
  const matLens = lowPolyMat(SHOWCASE_GEAR.lens);
  const matAccent = lowPolyMat(accent);
  const allMats = [matUniform, matTrouser, matDark, matMid, matOlive, matSkin, matLens, matAccent];
  // 展示台不吃自发光：棚拍灯已经够亮，任何 emissive 都会把方块冲成贴纸
  for (const m of allMats) {
    if (m.emissive) m.emissive.setRGB(0, 0, 0);
    m.emissiveIntensity = 0;
  }

  /** 放一个方块（尺寸/位置都以米给，y 是**中心**） */
  const box = (w, h, d, mat, x, y, z, parent) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(u(w), u(h), u(d)), mat);
    mesh.position.set(u(x), u(y), u(z));
    (parent || group).add(mesh);
    mesh.castShadow = true;
    return mesh;
  };
  /** 在两点之间放一根"骨头"（用于手臂：起止点确定，方向由几何自动求） */
  const UP = new THREE.Vector3(0, 1, 0);
  const bone = (a, b, w, d, mat, parent) => {
    const dir = new THREE.Vector3().subVectors(b, a);
    const len = dir.length();
    if (len < 1e-4) return null;
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(u(w), len, u(d)), mat);
    mesh.position.copy(a).addScaledVector(dir, 0.5);
    mesh.quaternion.setFromUnitVectors(UP, dir.clone().normalize());
    (parent || group).add(mesh);
    mesh.castShadow = true;
    return mesh;
  };

  /* ---------------- 腿 / 靴 ---------------- */
  for (const side of [-1, 1]) {
    const x = side * 0.105;
    box(0.18, 0.13, 0.31, matDark, x, 0.065, -0.02);      // 靴
    box(0.185, 0.035, 0.32, matMid, x, 0.018, -0.02);     // 靴底（比靴身亮一档，脚底不会糊成一块）
    box(0.17, 0.34, 0.185, matTrouser, x, 0.30, 0);       // 小腿
    box(0.19, 0.055, 0.205, matTrouser, x, 0.155, 0);     // 裤脚压在靴筒上（不压就是"裤管悬空"）
    box(0.19, 0.115, 0.20, matMid, x, 0.50, -0.01);       // 护膝
    box(0.195, 0.44, 0.215, matTrouser, x, 0.72, 0);      // 大腿
    box(0.10, 0.13, 0.03, matTrouser, x, 0.70, -0.125);   // 大腿侧袋（打破裤腿的大色块）
  }
  // 右腿枪套（"腿上挂件"是这类硬核射击的标志性记忆点，也是左右不对称的识别特征）
  box(0.09, 0.16, 0.105, matOlive, 0.168, 0.70, -0.02);
  box(0.048, 0.08, 0.05, matDark, 0.168, 0.80, -0.03);

  /* ---------------- 髋 / 腰带 ---------------- */
  box(0.35, 0.15, 0.225, matUniform, 0, 0.985, 0);
  box(0.365, 0.062, 0.24, matDark, 0, 1.055, 0);
  box(0.072, 0.09, 0.05, matMid, -0.135, 1.05, -0.118);   // 腰包
  box(0.072, 0.09, 0.05, matMid, 0.135, 1.05, -0.118);

  /* ---------------- 躯干 + 战术背心 ---------------- */
  box(0.35, 0.16, 0.225, matUniform, 0, 1.115, 0);        // 腰腹
  box(0.42, 0.36, 0.245, matUniform, 0, 1.33, 0);         // 胸
  box(0.36, 0.32, 0.066, matDark, 0, 1.335, -0.142);      // 前板
  box(0.36, 0.28, 0.066, matDark, 0, 1.325, 0.142);       // 背板
  box(0.44, 0.16, 0.26, matMid, 0, 1.135, 0);             // 腰封（把胸腹束成一体）
  for (const side of [-1, 1]) {
    box(0.09, 0.06, 0.22, matDark, side * 0.135, 1.505, 0);            // 肩带
    box(0.105, 0.065, 0.235, matMid, side * 0.225, 1.485, 0);          // 肩垫（盖住手臂接缝）
  }
  // 前板上的三个弹匣袋（近景细节担当）
  for (const dx of [-0.095, 0, 0.095]) {
    box(0.08, 0.10, 0.045, matMid, dx, 1.255, -0.195);
    box(0.08, 0.02, 0.048, matDark, dx, 1.312, -0.196);
  }
  // 干员主色 ①：胸章（前板左上角，军衔/呼号牌的位置）
  box(0.07, 0.024, 0.008, matAccent, -0.11, 1.425, -0.178);
  // 干员主色 ②：右肩章
  box(0.055, 0.016, 0.14, matAccent, 0.225, 1.519, 0);

  /* ---------------- 背包（+Z 侧）：等级决定体积 ---------------- */
  // W3：换背包实时反映在模型上。none 只留贴身小包；lv1/lv2/lv3 逐级加大。
  const packLevel = opts.backpack === 'bp_lv3' ? 3 : (opts.backpack === 'bp_lv2' ? 2 : (opts.backpack === 'bp_lv1' ? 1 : 0));
  const packH = 0.16 + packLevel * 0.035;
  const packD = 0.06 + packLevel * 0.022;
  box(0.27, packH, packD, matMid, 0, 1.335, 0.135 + packD / 2);
  box(0.21, 0.045, packD + 0.005, matDark, 0, 1.335 + packH / 2, 0.135 + packD / 2);
  if (packLevel >= 2) {
    box(0.045, 0.10, 0.06, matDark, 0.105, 1.395, 0.145 + packD);   // 侧挂电台（中大型背包才有）
  }
  if (packLevel >= 3) {
    box(0.06, 0.14, 0.05, matOlive, -0.11, 1.39, 0.145 + packD);    // 远征包侧袋
  }

  /* ---------------- 颈 + 头 ---------------- */
  box(0.105, 0.075, 0.105, matSkin, 0, 1.545, 0);
  box(0.13, 0.085, 0.13, matDark, 0, 1.53, 0);            // 护颈（遮住颈根，避免"头浮在肩上"）
  box(0.155, 0.22, 0.19, matSkin, 0, 1.68, 0);            // 颅
  box(0.157, 0.11, 0.192, matDark, 0, 1.598, 0);          // 面罩（下半脸）
  box(0.161, 0.054, 0.028, matDark, 0, 1.706, -0.098);    // 护目镜框
  for (const side of [-1, 1]) {
    box(0.058, 0.038, 0.014, matLens, side * 0.038, 1.706, -0.112); // 镜片
    box(0.032, 0.066, 0.072, matDark, side * 0.088, 1.69, 0);       // 耳罩
  }
  // 头盔：壳 + 顶 + 帽檐 + 夜视支架（四个方块拼一个"现代战术盔"，绝不用球体 —— 球体近看会从脸里穿出来）
  // W3：opts.helmet === 'none' 时不戴盔，露出头发块；有盔时按等级加面罩护板。
  const hasHelmet = opts.helmet !== 'none';
  if (hasHelmet) {
    box(0.187, 0.088, 0.216, matDark, 0, 1.792, 0);
    box(0.134, 0.032, 0.17, matDark, 0, 1.85, 0);
    box(0.192, 0.024, 0.064, matDark, 0, 1.756, -0.127);
    box(0.052, 0.036, 0.042, matMid, 0, 1.806, -0.119);
    if (opts.helmet === 'helmet_lv3') {
      box(0.16, 0.07, 0.03, matMid, 0, 1.60, -0.116);   // 三级盔面罩护板
    }
    // 干员主色 ③：盔带（颈部以上唯一的高饱和色块 = 一眼认人）
    box(0.192, 0.014, 0.22, matAccent, 0, 1.833, 0);
  } else {
    box(0.16, 0.06, 0.19, matDark, 0, 1.79, 0);         // 不戴盔：一顶低矮的软帽/头发
  }

  /* ---------------- 手臂（低据枪：手掌落在枪上，不是垂在身侧） ---------------- */
  // 先摆枪，再由枪上的握点反推手腕位置 —— 顺序反了就会出现"手握空气"。
  const rifle = new THREE.Group();
  const RIFLE_AT = { x: 0.03, y: 1.235, z: -0.235 };
  const RIFLE_ROT = { x: 0.16, y: 0.34, z: 0.04 };
  rifle.position.set(u(RIFLE_AT.x), u(RIFLE_AT.y), u(RIFLE_AT.z));
  rifle.rotation.set(RIFLE_ROT.x, RIFLE_ROT.y, RIFLE_ROT.z);
  if (opts.rifle !== false) {
    group.add(rifle);
    box(0.055, 0.09, 0.40, matDark, 0, 0, 0, rifle);            // 机匣
    box(0.05, 0.062, 0.20, matMid, 0, 0.004, -0.26, rifle);     // 护木
    box(0.028, 0.028, 0.26, matDark, 0, 0.014, -0.33, rifle);   // 枪管
    box(0.042, 0.042, 0.05, matDark, 0, 0.014, -0.47, rifle);   // 制退器
    box(0.045, 0.075, 0.17, matMid, 0, -0.004, 0.275, rifle);   // 枪托
    box(0.04, 0.10, 0.055, matDark, 0, -0.085, 0.075, rifle);   // 握把
    box(0.036, 0.13, 0.072, matDark, 0, -0.10, -0.03, rifle);   // 弹匣
    box(0.04, 0.042, 0.115, matDark, 0, 0.072, -0.03, rifle);   // 瞄具
  }
  group.updateMatrixWorld(true);
  // 握点（枪的局部坐标 → 世界坐标；group 还在原点，所以世界系 = 模型系）
  const toWorld = (x, y, z) => rifle.localToWorld(new THREE.Vector3(u(x), u(y), u(z)));
  const gripP = toWorld(0, -0.085, 0.075);      // 右手：握把
  const guardP = toWorld(0, -0.005, -0.26);     // 左手：护木

  for (const side of [-1, 1]) {
    const shoulder = new THREE.Vector3(u(side * 0.245), u(1.465), 0);
    const wrist = side > 0 ? gripP : guardP;
    const mid = new THREE.Vector3().addVectors(shoulder, wrist).multiplyScalar(0.5);
    // 肘：推到肩腕连线之外、略偏后下方，形成自然弯曲（不是直棍）
    const elbow = mid.clone().add(new THREE.Vector3(u(side * 0.095), u(-0.085), u(0.075)));
    bone(shoulder, elbow, 0.105, 0.115, matUniform);
    bone(elbow, wrist, 0.092, 0.10, matUniform);
    // 手套：套在腕上并略微超过握点，形成"抓着"的体积
    const hand = new THREE.Mesh(new THREE.BoxGeometry(u(0.082), u(0.075), u(0.10)), matDark);
    hand.position.copy(wrist).addScaledVector(new THREE.Vector3().subVectors(wrist, elbow).normalize(), u(0.03));
    hand.quaternion.setFromUnitVectors(UP, new THREE.Vector3().subVectors(wrist, elbow).normalize());
    hand.castShadow = true;
    group.add(hand);
  }

  group.userData = {
    mats: allMats,
    accentColor: accent,
    uniformColor: uniform,
    // 供探针/调试读：这套模型不用 renderer3d 的 parts 动画（静态展示）
    staticShowcase: true,
  };
  return group;
}

/* ============================ 武器视图模型 ============================ */


/**
 * 构建武器视图模型（挂在相机下，故不投影、不参与世界光照阴影）。
 * @param {string} weaponId 武器 id（rifle / smg / pistol）
 * @param {string[]} [mods] 已装配附件 id 列表（P6 改枪台）；只影响外形，数值在 cmd 层结算
 * @returns {THREE.Group} 视图模型
 */
export function buildViewmodel(weaponId, mods = []) {
  const p = VM_PARAMS[weaponId] || VM_PARAMS.pistol;
  const has = (id) => mods.indexOf(id) >= 0;
  const group = new THREE.Group();
  // 枪模改用 Lambert（无镜面高光）：防止细长的准星/枪管/制退器在专属光源下打出纯白过曝竖条。
  const bodyMat = lowPolyMat(PALETTE3D.vmBody, { map: getMetalTexture() });
  const darkMat = lowPolyMat(PALETTE3D.vmDark);

  const add = (dims, pos, mat) => {
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(u(dims[0]), u(dims[1]), u(dims[2])),
      mat,
    );
    mesh.position.set(u(pos[0]), u(pos[1]), u(pos[2]));
    group.add(mesh);
    return mesh;
  };

  const recvMesh = add(p.receiver, p.receiverAt, bodyMat);
  recvMesh.userData.role = 'body';
  // Q1 A2：弹匣拆成独立节点 'vm-mag'（组原点=弹匣基准中心，子几何居中），其余部件不拆。
  // 默认局部位姿与旧 add(p.mag, p.magAt) 完全一致（组 position=magAt，子块在原点）。
  const magRest = new THREE.Vector3(u(p.magAt[0]), u(p.magAt[1]), u(p.magAt[2]));
  const magNode = new THREE.Group();
  magNode.name = 'vm-mag';
  magNode.position.copy(magRest);
  group.add(magNode);
  const addMag = (dims, pos, mat) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(u(dims[0]), u(dims[1]), u(dims[2])), mat);
    mesh.position.set(u(pos[0]), u(pos[1]), u(pos[2]));
    magNode.add(mesh);
    return mesh;
  };
  // 弹匣 / 枪托：装了「替换型」附件就不再画基础件，否则会出现三个弹匣叠一起的怪形
  if (!has('drum') && !has('dualmag')) addMag(p.mag, [0, 0, 0], darkMat).userData.role = 'body';
  if (!has('skeleton')) add(p.stock, p.stockAt, bodyMat).userData.role = 'body';
  const gripMesh = add(p.grip, p.gripAt, darkMat);
  gripMesh.userData.role = 'body';
  // Q1-fix-2：标记握把 mesh，供 buildViewmodelHands 射线实测握把截面
  gripMesh.name = 'vm-grip';
  add(p.sight, p.sightAt, darkMat).userData.role = 'body';

  // ---- 枪管：长度是配件外形的第一真值 ----
  // 解析逻辑在 vmparams.resolvedBarrel（3D 枪模与 2D 线稿共用同一份），这里只建几何。
  // 长/短/重型枪管改的是枪管实长，枪口位置必须跟着走：枪口焰、曳光弹起点、
  // 玩家枪口世界坐标全部读 muzzleZ，长度变了它不动 → 火焰会从枪管中段冒出来。
  // ⚠ role='base'：这些是"基础枪自带"的几何，换 GLB 外壳后和模型自带的枪管/导轨
  //   完全重复，留着就是两把枪叠在一起（实测高低错位）。装配配件（消音器/瞄具等）
  //   不打这个 role，换壳后仍要显示 —— 玩家花钱装的配件不能凭空消失。
  const bar = resolvedBarrel(p, has);
  const barrelLen = bar.len;
  const barrelW = bar.w;
  const barrelDelta = bar.delta; // 前端净前伸量（>0 为加长）
  const barrelFrontZ = bar.frontZ;
  add([barrelW, barrelW, barrelLen],
    [p.barrelAt[0], p.barrelAt[1], p.barrelAt[2] - barrelDelta / 2], darkMat).userData.role = 'base';
  if (has('heavybarrel')) {
    // 重型枪管：两圈散热环，与普通枪管一眼可分
    for (const dz of [0.09, 0.17]) {
      add([barrelW * 1.4, barrelW * 1.4, 0.02],
        [p.barrelAt[0], p.barrelAt[1], barrelFrontZ + dz], darkMat).userData.role = 'base';
    }
  }

  // 战术细节：顶部导轨（Picatinny）+ 前握把/枪口制退器（仅长枪），贴近现代突击步枪轮廓
  add([p.receiver[0] * 0.95, 0.035, p.receiver[2] * 0.72],
    [p.receiverAt[0], p.receiverAt[1] + p.receiver[1] / 2 + 0.018, p.receiverAt[2]], darkMat).userData.role = 'base';

  // ---- P6 改枪台：装了什么，枪上就要看得见 ----
  // muzzleZ 是"枪口最前端"的唯一真值 —— 枪口焰跟着它走，装消音器后整枪变长、闪光随之前移。
  const muzzleBaseZ = bar.muzzleZ; // 装置安装基座（配件几何挂这里）
  const muzzleZ = bar.tipZ; // 最前端：枪口焰 / 曳光弹起点用它
  const hasGripMod = has('vgrip') || has('agrip') || has('bipod');
  const hasMuzzleMod = has('suppressor') || has('compensator') || has('flash') || has('choke');
  if (weaponId !== 'pistol') {
    // 默认前握把（装了战术握把/脚架就换成下面那根，不重复叠两根）
    if (!hasGripMod) {
      add([0.05, 0.12, 0.05], [0, p.barrelAt[1] - 0.065, p.barrelAt[2] + p.barrel[2] * 0.32], darkMat).userData.role = 'base';
    }
    if (!hasMuzzleMod) {
      add([p.barrel[0] * 1.4, p.barrel[0] * 1.4, 0.09], [p.muzzleAt[0], p.muzzleAt[1], muzzleBaseZ], darkMat).userData.role = 'base';
    }
  }

  if (has('suppressor')) {
    // 消音器：细长圆柱，明显长过制退器 —— "装没装"第一眼就能看出来
    const len = 0.26;
    const can = new THREE.Mesh(
      new THREE.CylinderGeometry(u(barrelW * 0.95), u(barrelW * 0.95), u(len), 10),
      darkMat,
    );
    can.rotation.x = Math.PI / 2;
    can.position.set(u(p.muzzleAt[0]), u(p.muzzleAt[1]), u(muzzleBaseZ - len / 2 + 0.03));
    group.add(can);
  } else if (has('compensator')) {
    // 补偿器：一段略粗的方形气室
    add([barrelW * 1.55, barrelW * 1.55, 0.13],
      [p.muzzleAt[0], p.muzzleAt[1], muzzleBaseZ - 0.03], darkMat);
  } else if (has('flash')) {
    // 消焰器：短粗一圈
    add([barrelW * 1.5, barrelW * 1.5, 0.075],
      [p.muzzleAt[0], p.muzzleAt[1], muzzleBaseZ - 0.01], darkMat);
  } else if (has('choke')) {
    // 收束器：枪口一段收窄的锥形套筒 + 尾部卡箍环（霰弹枪专属，与制退器形状明显不同）
    const len = 0.12;
    const choke = new THREE.Mesh(
      new THREE.CylinderGeometry(u(barrelW * 0.62), u(barrelW * 0.50), u(len), 12),
      darkMat,
    );
    choke.rotation.x = Math.PI / 2;
    choke.position.set(u(p.muzzleAt[0]), u(p.muzzleAt[1]), u(muzzleBaseZ - len / 2 + 0.02));
    group.add(choke);
    add([barrelW * 1.32, barrelW * 1.32, 0.024],
      [p.muzzleAt[0], p.muzzleAt[1], muzzleBaseZ + 0.012], bodyMat);
  }

  if (has('acog')) {
    // 4x 光学镜：长镜筒 + 前后镜片 + 顶部调焦旋钮（体积最大，一眼看出是"大倍镜"）
    const bh = 0.075;
    const oy = p.sightAt[1] + bh / 2 + 0.010;
    const cz = p.sightAt[2] - 0.02;
    add([0.056, bh, 0.20], [0, oy, cz], darkMat);
    // 镜片用深蓝灰（不是高饱和蓝）：这块是场景里唯一的自发光面，太亮会像贴了两颗蓝球
    const lensMat = new THREE.MeshBasicMaterial({ color: 0x1b3a4d, transparent: true, opacity: 0.92 });
    for (const dz of [-0.104, 0.098]) {
      const lens = new THREE.Mesh(
        new THREE.CylinderGeometry(u(0.031), u(0.031), u(0.008), 12), lensMat,
      );
      lens.rotation.x = Math.PI / 2;
      lens.position.set(u(0), u(oy), u(cz + dz));
      group.add(lens);
    }
    add([0.026, 0.020, 0.026], [0, oy + bh / 2 + 0.010, cz], darkMat);
    add([0.040, 0.024, 0.030], [0, oy - bh / 2 - 0.010, cz - 0.055], darkMat); // 前支座
  } else if (has('scope2x')) {
    // 2x 镜：圆形镜筒 + 两道镜环，比 4x 短一截
    const bh = 0.056;
    const oy = p.sightAt[1] + bh / 2 + 0.008;
    const cz = p.sightAt[2] - 0.02;
    const tube = new THREE.Mesh(
      new THREE.CylinderGeometry(u(0.027), u(0.027), u(0.15), 12), darkMat,
    );
    tube.rotation.x = Math.PI / 2;
    tube.position.set(u(0), u(oy), u(cz));
    group.add(tube);
    for (const dz of [-0.075, 0.075]) {
      add([0.036, 0.036, 0.014], [0, oy, cz + dz], darkMat);
    }
    const front = new THREE.Mesh(
      new THREE.CylinderGeometry(u(0.024), u(0.024), u(0.006), 12),
      new THREE.MeshBasicMaterial({ color: 0x1b3a4d, transparent: true, opacity: 0.9 }),
    );
    front.rotation.x = Math.PI / 2;
    front.position.set(u(0), u(oy), u(cz - 0.080));
    group.add(front);
  } else if (has('reddot') || has('holo')) {
    // 光电瞄具：方形镜体 + 一颗自发光红点（开镜时视线正对它）
    const big = has('holo');
    const bw = big ? 0.052 : 0.042;
    const bh = big ? 0.062 : 0.048;
    const bd = big ? 0.075 : 0.085;
    const oy = p.sightAt[1] + bh / 2 + 0.006;
    add([bw, bh, bd], [0, oy, p.sightAt[2] - 0.01], darkMat);
    const dot = new THREE.Mesh(
      new THREE.BoxGeometry(u(0.014), u(0.014), u(0.004)),
      new THREE.MeshBasicMaterial({ color: 0xff3b30 }),
    );
    dot.position.set(u(0), u(oy), u(p.sightAt[2] - 0.052));
    group.add(dot);
  }

  if (has('drum')) {
    // 弹鼓：横置扁圆柱（侧视是圆盘）+ 上方一小段供弹塔，与长条弹匣一眼区分
    const r = Math.max(p.mag[1] * 0.50, 0.095);
    const drum = new THREE.Mesh(
      new THREE.CylinderGeometry(u(r), u(r), u(p.mag[0] * 1.5), 16), darkMat,
    );
    drum.rotation.z = Math.PI / 2; // 轴向 X：圆盘面朝侧面，玩家看得见是"鼓"
    drum.position.set(0, -u(p.mag[1] * 0.05), 0);
    drum.userData.role = 'body';
    magNode.add(drum);
    addMag([p.mag[0] * 0.9, 0.06, p.mag[2] * 0.9], [0, p.mag[1] * 0.42, 0], darkMat).userData.role = 'body';
  } else if (has('dualmag')) {
    // 双联弹匣：两支并排弹匣 + 中间卡箍（基础弹匣已跳过，不会叠成三支）
    for (const dx of [-1, 1]) {
      addMag([p.mag[0] * 0.62, p.mag[1] * 1.02, p.mag[2] * 0.92],
        [dx * p.mag[0] * 0.56, 0, 0], darkMat).userData.role = 'body';
    }
    addMag([p.mag[0] * 1.86, 0.024, p.mag[2] * 0.62],
      [0, -p.mag[1] * 0.16, 0], bodyMat).userData.role = 'body';
  } else if (has('extmag')) {
    // 扩容弹匣：底部延伸段（容量数值在 cmd 层，这里给可读的外形差）
    addMag([p.mag[0] * 0.96, 0.10, p.mag[2] * 0.96],
      [0, -p.mag[1] / 2 - 0.05, 0], darkMat).userData.role = 'body';
  } else if (has('fastmag')) {
    // 快拆弹匣：井口一圈亮色卡扣
    addMag([p.mag[0] * 1.14, 0.028, p.mag[2] * 1.14],
      [0, p.mag[1] / 2 + 0.014, 0], bodyMat).userData.role = 'body';
  }

  if (has('bipod')) {
    // 折叠脚架：护木下的铰接座 + 两根外撇撑杆，轮廓与任何握把都不同
    const bz = p.barrelAt[2] + p.barrel[2] * 0.20;
    const by = p.barrelAt[1] - 0.050;
    add([0.052, 0.026, 0.05], [0, by, bz], darkMat);
    for (const sx of [-1, 1]) {
      const leg = add([0.016, 0.17, 0.016], [sx * 0.055, by - 0.078, bz + 0.012], darkMat);
      leg.rotation.z = sx * 0.30; // 外撇
      leg.rotation.x = 0.12; // 略前倾
    }
  } else if (has('vgrip')) {
    add([0.048, 0.13, 0.05], [0, p.barrelAt[1] - 0.10, p.barrelAt[2] + p.barrel[2] * 0.34], darkMat);
  } else if (has('agrip')) {
    const ag = add([0.046, 0.115, 0.05],
      [0, p.barrelAt[1] - 0.095, p.barrelAt[2] + p.barrel[2] * 0.26], darkMat);
    ag.rotation.x = -0.38; // 斜握把：前倾，与垂直握把一眼可分
  }

  if (has('skeleton')) {
    // 骨架枪托：上下两根细杆 + 尾部托板 + 前接件，中间镂空（基础实心托已跳过，不叠影）
    const sz = p.stockAt[2];
    const sl = p.stock[2];
    add([p.stock[0] * 0.52, 0.022, sl], [0, p.stockAt[1] + p.stock[1] * 0.38, sz], darkMat);
    add([p.stock[0] * 0.42, 0.020, sl * 0.84],
      [0, p.stockAt[1] - p.stock[1] * 0.40, sz - sl * 0.02], darkMat);
    add([p.stock[0] * 0.94, p.stock[1] * 0.92, 0.028],
      [0, p.stockAt[1], sz + sl / 2 - 0.014], bodyMat);
    add([p.stock[0] * 0.72, p.stock[1] * 0.78, 0.026],
      [0, p.stockAt[1], sz - sl / 2 + 0.013], darkMat);
  } else if (has('tacticalstock')) {
    // 战术枪托：贴腮板
    add([p.stock[0] * 1.02, 0.032, p.stock[2] * 0.8],
      [0, p.stockAt[1] + p.stock[1] / 2 + 0.014, p.stockAt[2]], bodyMat);
  } else if (has('heavystock')) {
    // 重型枪托：尾部配重块
    add([p.stock[0] * 1.25, p.stock[1] * 0.9, 0.10],
      [0, p.stockAt[1], p.stockAt[2] + p.stock[2] / 2 + 0.045], bodyMat);
  }

  // Q1 A1：双手挂在枪组下（后坐 / 摆动 / ADS / 奔跑倾斜全由枪组带动，手自动跟随）。
  // 必须在本处调用：此时枪口焰 Sprite 尚未加入，Box3 实测到的就是纯枪体包围盒。
  const hands = buildViewmodelHands(group, weaponId);

  // B 档：枪口焰改 Sprite（贴图加色混合）；原 Icosahedron 半径 u(0.34)*0.42 → 直径需再 ×2
  const flashTex = getMuzzleFlashTexture();
  const flashBase = u(VIEW3D.fx.muzzleFlashScale) * 0.42 * 2;
  const flash = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: flashTex,
      color: new THREE.Color(VIEW3D.fx.muzzleFlashColor),
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  flash.scale.set(flashBase, flashBase, 1);
  flash.position.set(u(p.muzzleAt[0]), u(p.muzzleAt[1]), u(muzzleZ));
  flash.visible = false;
  // Sprite 不在下面的 isMesh 遍历里：layer 1（viewmodel 专属光层）/ 不裁剪 / renderOrder 必须手动补齐，
  // 否则会落到 layer 0 被世界光/深度顺序影响。
  flash.layers.set(1);
  flash.frustumCulled = false;
  flash.renderOrder = 10;
  flash.userData.baseScale = flashBase; // renderer 开火随机缩放用（基准 × 0.6~1.2）
  group.add(flash);

  // 视图模型就在相机跟前，投影只会糊住画面；同时关闭视锥裁剪避免出现/消失抖动。
  // 归入 layer 1：世界灯（layer 0）不再直接照亮枪模，避免玩家靠近室内点光时枪面被过曝成白色；
  // renderer3d 会在相机上启用 layer 1 并挂专属光源，保证枪模在任何灯位下都均匀受光。
  group.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = false;
      o.receiveShadow = false;
      o.frustumCulled = false;
      o.renderOrder = 10;
      o.layers.set(1);
    }
  });

  group.userData = {
    flash, muzzle: flash.position.clone(), mats: [bodyMat, darkMat],
    mag: magNode, magRest, hands,
  };
  return group;
}

/**
 * Q1-fix-2：第一人称双手模型（右手贴握把右侧 / 左手托护木下表面）。
 *
 * 铁律：左右手是 gunGroup 的子节点（parent 链包含视模根），不许挂相机或场景根 ——
 * 这样后坐力、摆动、ADS、奔跑倾斜全由枪组驱动，手不需要另写同步。
 * 【射线实测截面定位】：只对枪体网格（排除 vm-mag 与手模自身）打射线，
 * 得到护木下表面 / 左右侧面与握把上下沿 / 左右侧面，禁止再用 magBox.max.y 当左手高度。
 * 每只手把手套件与袖口件按 vertexColors 合并成 1 个 mesh（双手共 2 个 mesh，≤10 预算），
 * 左手挂成独立 Group（vm-hand-l），换弹时按 leftHandWeight 在护木点与弹匣位置之间插值。
 *
 * @param {THREE.Group} gunGroup buildViewmodel 的枪组（此刻只含枪体几何）
 * @param {string} weaponId 武器 id（per-weapon 微调从 VM_HANDS.perWeaponOffset 读取）
 * @returns {{left: THREE.Group, right: THREE.Group, gripPoint: THREE.Vector3, forePoint: THREE.Vector3, gunBox: THREE.Box3, magBox: THREE.Box3, measure: object}}
 */
export function buildViewmodelHands(gunGroup, weaponId = 'rifle') {
  const H = VM_HANDS;
  const A = H.arm;
  // 手套与袖口粗糙度不同 → 两个材质挂在同一 mesh 的 geometry groups 上，mesh 数不变（每手仍 1 mesh）。
  // 基色是近景枪灯过曝补偿：顶点色仍严格保留 VM_HANDS 配色真值，只把渲染亮度压回战术手套/暗布料观感
  // （手套掌面朝下受光弱，袖管受侧光强，故袖管基色再压一档以实测满足「袖子比手套暗」）
  const gloveMat = lowPolyMat('#B4B4B4', {
    vertexColors: true, standard: true, roughness: H.gloveRoughness, metalness: 0, flat: H.flatShading,
  });
  const sleeveMat = lowPolyMat('#A8A8A8', {
    vertexColors: true, standard: true, roughness: H.sleeveRoughness, metalness: 0, flat: H.flatShading,
  });
  gunGroup.updateMatrixWorld(true);
  // 全部包围盒与射线在【枪组局部坐标】里算：沿父链累乘局部 matrix，完全不经过相机/世界矩阵，
  // 消除枪组挂在相机下带旋转/缩放时的浮点漂移（重合面命中翻转会让握把截面随姿态跳变）。
  const localMatrix = (mesh, stopAt = gunGroup) => {
    const chain = [];
    let n = mesh;
    while (n && n !== stopAt) { chain.push(n); n = n.parent; }
    const m = new THREE.Matrix4();
    for (let i = chain.length - 1; i >= 0; i -= 1) m.multiply(chain[i].matrix);
    return m;
  };
  const localBox = (root, visibleOnly = false) => {
    const box = new THREE.Box3();
    root.traverse((o) => {
      if (!o.isMesh) return;
      if (visibleOnly) {
        let n = o;
        while (n && n !== root) { if (!n.visible) return; n = n.parent; }
      }
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      // 统一换算到 gunGroup 局部（即使 root 是 vm-mag / vm-grip 等子组）
      const m = localMatrix(o);
      box.union(o.geometry.boundingBox.clone().applyMatrix4(m));
    });
    return box;
  };
  // 只按【可见枪体】取包围盒：GLB 换壳后程序化长枪管已隐藏，若仍计入会把 foreZ 推到 GLB 枪壳之外
  const gunBox = localBox(gunGroup, true);
  const size = gunBox.getSize(new THREE.Vector3());
  const mag = gunGroup.getObjectByName('vm-mag');
  if (!mag) throw new Error('buildViewmodelHands: vm-mag required');
  const magBox = localBox(mag);
  const magCx = (magBox.min.x + magBox.max.x) / 2 / U;
  const magMaxY = magBox.max.y / U;
  const magMaxZ = magBox.max.z / U;
  const gunTopY = gunBox.max.y / U;
  const gunMinZ = gunBox.min.z / U;

  // 只测【可见枪体网格】：排除 vm-mag、手模与隐藏的程序化枪身（GLB 换壳后重测即测真实可见枪）
  const bodyMeshes = [];
  gunGroup.traverse((o) => {
    if (!o.isMesh || !o.visible) return;
    let n = o;
    while (n && n !== gunGroup) {
      if (n === mag || !n.visible || n.name === 'vm-hand-l' || n.name === 'vm-hand-r') return;
      n = n.parent;
    }
    bodyMeshes.push(o);
  });
  // 局部空间代理网格：矩阵固定为枪组局部父链矩阵，射线在同一局部坐标系打，姿态无关
  const bodyLocal = bodyMeshes.map((m) => {
    const p = new THREE.Mesh(m.geometry, m.material);
    p.matrixAutoUpdate = false;
    p.matrix.copy(localMatrix(m));
    p.matrixWorld.copy(p.matrix);
    return p;
  });
  /** 沿指定方向打射线，返回按距离排序的命中点（米，枪组局部；姿态无关） */
  const cast = (origin, dir) => {
    const ray = new THREE.Raycaster(
      new THREE.Vector3(u(origin[0]), u(origin[1]), u(origin[2])),
      new THREE.Vector3(dir[0], dir[1], dir[2]).normalize(),
    );
    return ray.intersectObjects(bodyLocal, false).map((h) => h.point.clone().divideScalar(U));
  };

  // ---- 护木截面：向下取上表面、向上取下表面（单面剔除需双向打），水平取左右侧面。
  // GLB 枪壳有镂空/斜面，在 foreZ ±0.08 内扫描最近一组四面齐全的截面（步长 0.01m）。
  const perW = H.perWeaponOffset[weaponId] || {};
  const foreZDelta = perW.foreZDelta || 0;
  const foreDy = perW.foreDy || 0; // Q1-polish：逐武器掌心参考点 fore 垂直偏移（|dy|≤0.02m，marksman 左 centerIn 修复）
  const gripOffset = perW.gripOffset || [0, 0, 0];
  const gunBottomY = gunBox.min.y / U;
  const foreZ0 = gunMinZ + (size.z / U) * H.fore.zFromFront + foreZDelta;
  let foreSec = null;
  for (let dz = 0; dz <= 0.08 && !foreSec; dz += 0.01) {
    for (const z of (dz === 0 ? [foreZ0] : [foreZ0 - dz, foreZ0 + dz])) {
      const dn = cast([magCx, gunTopY + 0.05, z], [0, -1, 0]);
      const up = cast([magCx, gunBottomY - 0.10, z], [0, 1, 0]);
      if (!dn.length || !up.length) continue;
      const top = dn[0].y; const bot = up[0].y;
      if (top - bot < 0.015) continue;
      const sy = bot + Math.min(0.02, (top - bot) * 0.35);
      const l = cast([magCx - 0.3, sy, z], [1, 0, 0]);
      const r = cast([magCx + 0.3, sy, z], [-1, 0, 0]);
      if (!l.length || !r.length || r[0].x - l[0].x < 0.01) continue;
      foreSec = { foreZ: z, handguardTopY: top, handguardBottomY: bot, leftSideX: l[0].x, rightSideX: r[0].x };
      break;
    }
  }
  if (!foreSec) throw new Error(`buildViewmodelHands: foreZ=${foreZ0.toFixed(3)} 扫描无完整截面 meshes=${bodyMeshes.length}`);
  const { foreZ, handguardTopY, handguardBottomY, leftSideX, rightSideX } = foreSec;
  const foreAdj = [0, foreDy, 0]; // 所有微调只作用于射线 origin / 掌心参考点，事后不再平移手模

  // ---- 握把截面：z 按弹匣后沿 +0.022，若与握把 mesh 中心 z 偏差 >0.02 则改用握把中心 ----
  // per-weapon gripOffset 作用于射线 origin（x/y/z），随后按该枪实测截面重新定位贴合
  const gripMesh = gunGroup.getObjectByName('vm-grip');
  if (!gripMesh) throw new Error('buildViewmodelHands: vm-grip required');
  const gripBox = localBox(gripMesh);
  const gripCenterZ = (gripBox.min.z + gripBox.max.z) / 2 / U;
  const magRearZ = magMaxZ + H.grip.zFromMagRear;
  const gripZ0 = Math.abs(magRearZ - gripCenterZ) > H.grip.gripCenterTol ? gripCenterZ : magRearZ;
  // 握把起点 = 护木 / 机匣下沿与弹匣顶之间的握把顶（握把 Box3 顶，与机匣下沿误差 ≤0.004m）
  const y_gripTop = Math.min(gripBox.max.y / U, magMaxY + 0.005);
  const [gx, gy, gz] = gripOffset;
  let gripSec = null;
  for (let dz = 0; dz <= H.grip.scanZ && !gripSec; dz += 0.01) {
    for (const z0 of (dz === 0 ? [gripZ0] : [gripZ0 - dz, gripZ0 + dz])) {
      const z = z0 + gz;
      const up = cast([magCx + gx, gunBottomY - 0.10, z], [0, 1, 0]);
      if (!up.length) continue;
      const bot = up[0].y;
      // 握把必须有真实竖直跨度（下沿低于握把起点 ≥1cm）：滤掉打在扳机护圈/枪托上的倒置截面
      if (bot >= y_gripTop - 0.01) continue;
      const ym = (y_gripTop + bot) / 2; const sy = ym + gy;
      const l = cast([magCx + gx - 0.3, sy, z], [1, 0, 0]);
      const r = cast([magCx + gx + 0.3, sy, z], [-1, 0, 0]);
      if (!l.length || !r.length || r[0].x - l[0].x < 0.01) continue;
      // 截面接受判据保持原样（中位单点 l/r）；接受后再把侧向宽度按握把高度多点采样加宽到最宽
      // （GLB 握把常为锥形/圆角，只按中位宽度贴手会让拇指/四指根段被真实外壳吞进去）
      let lx = l[0].x; let rx = r[0].x;
      for (const f of (H.grip.sideSampleY || [])) {
        const yy = Math.max(bot + 0.002, Math.min(y_gripTop - 0.002, bot + (y_gripTop - bot) * f + gy));
        const l2 = cast([magCx + gx - 0.3, yy, z], [1, 0, 0]);
        const r2 = cast([magCx + gx + 0.3, yy, z], [-1, 0, 0]);
        if (l2.length) lx = Math.min(lx, l2[0].x);
        if (r2.length) rx = Math.max(rx, r2[0].x);
      }
      // 握把前缘：只在握把局部 z 邻域内实测（更远处会打到护木/弹匣前缘）
      const front = cast([magCx + gx, sy, z - 0.085], [0, 0, 1])
        .filter((p) => p.z >= z - 0.065 && p.z <= z + 0.005);
      const gripFrontZ = front.length ? front[0].z : gripBox.min.z / U;
      gripSec = { gripZ: z, y_gripBottom: bot, gripLeftX: lx, gripRightX: rx, gripFrontZ };
      break;
    }
  }
  if (!gripSec) throw new Error(`buildViewmodelHands: gripZ=${(gripZ0 + gz).toFixed(3)} 扫描无完整截面 meshes=${bodyMeshes.length}`);
  const { gripZ, y_gripBottom, gripLeftX, gripRightX, gripFrontZ } = gripSec;
  const yMid = (y_gripTop + y_gripBottom) / 2;
  const topHit = cast([magCx, gunTopY + 0.05, gripZ], [0, -1, 0]);
  const receiverTopY = topHit.length ? topHit[0].y : handguardTopY;
  const gripAdj = [0, 0, 0];

  const forePoint = new THREE.Vector3(
    u((leftSideX + rightSideX) / 2 + H.fore.xNudge),
    u(handguardBottomY - H.fore.palmAboveBottom + foreDy),
    u(foreZ),
  );
  const gripPoint = new THREE.Vector3(
    u(gripRightX + H.grip.palmSideOffset),
    u(yMid),
    u(gripZ),
  );
  const measure = {
    foreZ, handguardTopY, handguardBottomY, leftSideX, rightSideX,
    gripZ, magRearZ, y_gripTop, y_gripBottom, gripLeftX, gripRightX, gripFrontZ,
    receiverTopY, gripOffset: gripOffset.slice(), foreZDelta, foreDy,
    foreAdj, gripAdj,
  };

  /** 涂顶点色（合并后走单材质 vertexColors） */
  const tint = (geo, color) => {
    const c = new THREE.Color(color);
    const n = geo.attributes.position.count;
    const arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i += 1) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
    geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    return geo;
  };
  const boxGeo = (w, h, d, x, y, z, rz = 0) => {
    const g = new THREE.BoxGeometry(u(w), u(h), u(d));
    if (rz) g.applyMatrix4(new THREE.Matrix4().makeRotationZ(rz));
    g.translate(u(x), u(y), u(z));
    return g;
  };
  /** 沿任意方向放置渐细圆柱段（base 为起点，米坐标）；gradient 给布料按「垂直于手臂轴且朝上」高度调光 */
  const UP_GUN = new THREE.Vector3(0, 1, 0);
  const cone = (r0, r1, len, base, dir, q, color = H.sleeve, gradient = false) => {
    const g = new THREE.CylinderGeometry(u(r1), u(r0), u(len), A.radialSeg, 1);
    {
      const c = new THREE.Color(color);
      const pos = g.attributes.position;
      const arr = new Float32Array(pos.count * 3);
      let uL = null;
      if (gradient) {
        const upPerp = UP_GUN.clone().addScaledVector(dir, -UP_GUN.dot(dir));
        if (upPerp.lengthSq() < 1e-8) upPerp.set(0, 0, 1);
        upPerp.normalize();
        uL = upPerp.applyQuaternion(q.clone().invert());
      }
      const lo = A.lumaBottom != null ? A.lumaBottom : 0.86;
      const hi = A.lumaTop != null ? A.lumaTop : 1.16;
      for (let i = 0; i < pos.count; i += 1) {
        let f = 1;
        if (gradient) {
          const x = pos.getX(i); const y = pos.getY(i); const z = pos.getZ(i);
          const rLocal = r0 + (r1 - r0) * (y / u(len) + 0.5);
          let h = 0;
          if (rLocal > 1e-6) {
            h = (x * uL.x + z * uL.z) / u(rLocal);
            h = Math.max(-1, Math.min(1, h));
          }
          // 朝上一面最亮 1.16×、朝下一面 0.86×：color × (0.86 + 0.30*(h+1)/2)
          f = lo + (hi - lo) * (h + 1) / 2;
        }
        arr[i * 3] = c.r * f; arr[i * 3 + 1] = c.g * f; arr[i * 3 + 2] = c.b * f;
      }
      g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    }
    g.applyQuaternion(q);
    g.translate(u(base.x + dir.x * len / 2), u(base.y + dir.y * len / 2), u(base.z + dir.z * len / 2));
    return g;
  };

  const build = (isRight) => {
    const spec = isRight ? H.right : H.left;
    const origin = isRight ? gripPoint : forePoint;
    const dir = new THREE.Vector3(spec.elbowOffset[0], spec.elbowOffset[1], spec.elbowOffset[2]).normalize();
    const upperDir = new THREE.Vector3(spec.upperDir[0], spec.upperDir[1], spec.upperDir[2]).normalize();
    const qFore = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    const qUpper = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), upperDir);
    const gloveGeos = [];
    const sleeveGeos = [];
    // 四指几何统一排在手套组最前，并暴露 fingerVertexCount / ranges 供分级穿模硬门精确取顶点
    // mergeGeometries 会把 BoxGeometry 转 non-indexed（24→36 顶点），顶点区间必须按合并后计数
    const vcount = (geo) => (geo.index ? geo.index.count : geo.attributes.position.count);
    let fingerVerts = 0;
    let gloveVerts = 0;
    const ranges = {};
    const stripRanges = []; // 每根指条（含指节盖）在手套组内的连续顶点区间，供指形连续门按真实几何量包围盒
    const addFinger = (geo) => {
      const n = vcount(geo);
      fingerVerts += n; gloveVerts += n; gloveGeos.push(geo);
    };
    const addGlove = (key, geo) => {
      const n = vcount(geo);
      ranges[key] = { start: gloveVerts, count: n };
      gloveVerts += n; gloveGeos.push(geo);
    };

    if (isRight) {
      // Q1-polish 右手：4 根独立指条从握把右前侧绕到左侧（y 向并排，指缝 ≤1.5mm），
      // 每根远端（靠握把左侧端）带 knuckle 指节盖；指条根部与掌心主块前端相交连成一体。
      const G = H.grip;
      const FS = G.fingerStrip;
      const xr = -H.grip.palmSideOffset; // 握把右侧面相对手掌原点
      const xl = gripLeftX - (gripRightX + H.grip.palmSideOffset);
      const zf = gripFrontZ - gripZ; // 射线实测握把前缘
      const yt = y_gripTop - yMid;
      const palmW = G.palmD * 0.40; // 0.0264m
      const gripW = gripRightX - gripLeftX;
      // 指条 x 跨度：右端起于掌心主块前端（xr+xRightPad），左端落在 C 门内（gripLeftX−0.012 内 cMargin）
      const stripLen = gripW + G.palmSideOffset + FS.xRightPad - FS.cMargin;
      const stripRight = xr + FS.xRightPad;
      const stripCx = stripRight - stripLen / 2;
      const stripLeft = stripRight - stripLen;
      const stripCz = zf - FS.thickZ / 2; // 贴在握把前表面之外，不穿入握把本体
      for (let k = 0; k < 4; k += 1) {
        const fy = (1.5 - k) * FS.spacing;
        const start = gloveVerts;
        addFinger(tint(boxGeo(stripLen, FS.heightY, FS.thickZ, stripCx, fy, stripCz), H.glove));
        // 远端指节盖（靠握把左侧端，略大 0.6/0.8mm 包住指条端面避免共面闪烁）
        addFinger(tint(boxGeo(FS.knuckleLen, FS.heightY + 0.0006, FS.thickZ + 0.0008,
          stripLeft + FS.knuckleLen / 2, fy, stripCz), H.knuckle));
        // 近节根段：贴握把右侧面把指条与掌心主块前端直接相交连成一体（x 在握把右面之外，不穿握把）
        const palmZMin = 0.004 - G.palmD / 2;
        const rz0 = Math.min(palmZMin, zf) - 0.002;
        const rz1 = Math.max(palmZMin + 0.004, zf + 0.003);
        addFinger(tint(boxGeo(0.018, FS.heightY, rz1 - rz0, xr + 0.009, fy, (rz0 + rz1) / 2), H.glove));
        stripRanges.push({ start, count: gloveVerts - start });
      }
      addGlove('palmMain', tint(boxGeo(palmW, G.palmH, G.palmD, xr + palmW / 2, 0, 0.004), H.glove));
      // 掌心内侧阴影面用 knuckle 色
      addGlove('palmShadow', tint(boxGeo(0.004, G.palmH * 0.88, G.palmD * 0.85, xr - 0.001, 0, 0.004), H.knuckle));
      addGlove('thumb', tint(boxGeo(spec.thumb[0], spec.thumb[1], spec.thumb[2],
        xl + G.thumbX, yt + G.thumbY, 0.006, spec.thumbTilt), H.glove));
    } else {
      // Q1-polish 左手：手背整板（连接四指根部，x 内侧面贴 leftSideX−0.002）+
      // 4 根紧密并排长指条（z 向 0.0165/间距 0.0175，绕 z 微内倾 0.13rad 扣合护木侧面）+
      // 指顶端外侧 knuckle 暗条；拇指放大为 0.042×0.022×0.020 单块斜压护木左侧上沿并与手背板相交。
      const L = H.fore;
      const BP = L.backPlate;
      const F = L.finger;
      const palmW = (rightSideX - leftSideX) + 0.002;
      const leftRel = leftSideX - (forePoint.x / U);
      const topRel = handguardTopY - (forePoint.y / U);
      const bottomRel = handguardBottomY - (forePoint.y / U);
      const plateCx = leftRel - BP.innerGap - BP.thick / 2;
      const plateY0 = BP.yMin;
      const plateY1 = BP.yMax; // 板顶止于 +0.026（forePoint 起算），只连接四指根部、不遮住上半段指条
      const fingerY0 = bottomRel - F.bottomBelowHandguardBottom;
      const fingerYc = fingerY0 + F.heightY / 2;
      const fx = leftRel - F.gapX - F.thickX / 2;
      for (let k = 0; k < 4; k += 1) {
        const z = (k - 1.5) * F.spacing;
        const start = gloveVerts;
        addFinger(tint(boxGeo(F.thickX, F.heightY, F.widthZ, fx, fingerYc, z, -F.tilt), H.glove));
        // 指顶端外侧 knuckle 暗条（高 0.008m，随指条同倾角贴合）
        const ox = -F.thickX / 2 - F.knuckleThick / 2 + 0.0015;
        const oy = F.heightY / 2 - F.knuckleH / 2;
        const cr = Math.cos(-F.tilt); const sr = Math.sin(-F.tilt);
        const kx = fx + ox * cr - oy * sr;
        const ky = fingerYc + ox * sr + oy * cr;
        addFinger(tint(boxGeo(F.knuckleThick, F.knuckleH, F.widthZ + 0.0004, kx, ky, z, -F.tilt), H.knuckle));
        stripRanges.push({ start, count: gloveVerts - start });
      }
      addGlove('backPlate', tint(boxGeo(BP.thick, plateY1 - plateY0, BP.zLen,
        plateCx, (plateY0 + plateY1) / 2, 0), H.glove));
      addGlove('palmMain', tint(boxGeo(palmW, L.palmH, L.palmD, 0, 0, 0), H.glove));
      // 掌心贴合面（较窄，保证四角落在护木底面投影内，不悬空）
      addGlove('palmShadow', tint(boxGeo(palmW * 0.60, 0.004, L.palmD * 0.60, 0, L.palmH / 2 - 0.0015, 0), H.knuckle));
      addGlove('thumb', tint(boxGeo(spec.thumb[0], spec.thumb[1], spec.thumb[2],
        leftRel - 0.016, topRel + 0.006, 0, -spec.thumbTilt), H.glove));
    }

    // 斜伸手臂（不再竖直下垂）：
    // 腕箍 → 前臂袖管（两段渐细，中段窄绑带）→ 肘关节球 → 上臂袖管（独立 upperDir）→ 袖口折边
    // Q1-polish：各段 CylinderGeometry 顶点色按「垂直于手臂轴且朝上」高度 h∈[-1,1] 调制
    // color × (0.86 + 0.30*(h+1)/2)：朝上 1.16× / 朝下 0.86×，配 flatShading 形成受光棱线。
    const wristPt = dir.clone().multiplyScalar(A.wristInset || 0);
    const foreMain = spec.forearmLen - (A.wristInset || 0) - A.bandLen;
    const seg1 = foreMain * 0.36;
    const seg2 = foreMain * 0.64;
    sleeveGeos.push(cone(A.wristR + 0.002, A.wristR + 0.002, A.bandLen, wristPt, dir, qFore, H.band, true));
    sleeveGeos.push(cone(A.wristR, A.midR, seg1, wristPt.clone().addScaledVector(dir, A.bandLen), dir, qFore, H.sleeve, true));
    sleeveGeos.push(cone(A.midR + A.midBandOut, A.midR + A.midBandOut, A.midBandLen,
      dir.clone().multiplyScalar((A.wristInset || 0) + A.bandLen + seg1 - A.midBandLen / 2), dir, qFore, H.band, true));
    sleeveGeos.push(cone(A.midR, A.elbowR, seg2,
      dir.clone().multiplyScalar((A.wristInset || 0) + A.bandLen + seg1), dir, qFore, H.sleeve, true));
    const elbowPt = dir.clone().multiplyScalar(spec.forearmLen);
    const joint = new THREE.SphereGeometry(u(A.jointR), A.radialSeg, 8);
    joint.translate(u(elbowPt.x), u(elbowPt.y), u(elbowPt.z));
    sleeveGeos.push(tint(joint, H.sleeve));
    const upperLen = spec.upperLen - A.cuffLen;
    sleeveGeos.push(cone(A.elbowR, A.upperR, upperLen, elbowPt, upperDir, qUpper, H.sleeve, true));
    sleeveGeos.push(cone(A.upperR + A.cuffOut, A.upperR + A.cuffOut, A.cuffLen,
      elbowPt.clone().addScaledVector(upperDir, upperLen), upperDir, qUpper, H.cuff, true));

    const gloveGeo = mergeGeometries(gloveGeos);
    const sleeveGeo = mergeGeometries(sleeveGeos);
    for (const g of gloveGeos) g.dispose();
    for (const g of sleeveGeos) g.dispose();
    const merged = mergeGeometries([gloveGeo, sleeveGeo], true);
    gloveGeo.dispose(); sleeveGeo.dispose();
    const mesh = new THREE.Mesh(merged, [gloveMat, sleeveMat]);
    mesh.name = isRight ? 'vm-hand-r-mesh' : 'vm-hand-l-mesh';
    mesh.userData.role = 'vm-hand';
    mesh.userData.fingerVertexCount = fingerVerts;
    mesh.userData.gloveVertexCount = gloveVerts;
    mesh.userData.fingerStripCount = stripRanges.length;
    mesh.userData.ranges = { finger: { start: 0, count: fingerVerts }, fingerStrips: stripRanges, ...ranges };
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.frustumCulled = false;

    const grp = new THREE.Group();
    grp.name = isRight ? 'vm-hand-r' : 'vm-hand-l';
    grp.position.copy(origin);
    if (spec.palmOffset) grp.position.add(new THREE.Vector3(u(spec.palmOffset[0]), u(spec.palmOffset[1]), u(spec.palmOffset[2])));
    grp.add(mesh);
    // 供可见性探针定位手掌中心、手臂采样点与方向角（均为枪组局部米坐标）
    const palmCenter = isRight
      ? new THREE.Vector3(u(-H.grip.palmSideOffset / 2), 0, 0)
      : new THREE.Vector3(0, -u(H.fore.palmH / 4), 0);
    const sleeveSample = dir.clone().multiplyScalar(0.08); // 手腕沿 dir 0.05~0.11m 中段
    // 手套采样点取掌心背面（朝相机可见面）中心，避免落在包围盒内部采到背景/枪身
    const gloveSample = isRight
      ? new THREE.Vector3(u(-H.grip.palmSideOffset + H.grip.palmD * 0.40), 0, u(0.004))
      : new THREE.Vector3(0, -u(H.fore.palmH / 2), 0);
    const armEnd = elbowPt.clone().addScaledVector(upperDir, spec.upperLen);
    const sleeveSide = new THREE.Vector3(dir.y, -dir.x, 0).normalize(); // 袖管截面横向采样轴
    // userData 中的位置用枪组场景单位（与 palmCenter / grp.position 一致）
    grp.userData = {
      palmCenter, dir, elbow: elbowPt.clone().multiplyScalar(U), upperDir,
      armEnd: armEnd.clone().multiplyScalar(U),
      armLen: spec.forearmLen + spec.upperLen, elbowOffset: spec.elbowOffset.slice(),
      sleeveSample: sleeveSample.clone().multiplyScalar(U),
      gloveSample: gloveSample.clone().multiplyScalar(U),
      sleeveSide,
    };
    return grp;
  };

  const right = build(true);
  const left = build(false);
  gunGroup.add(right, left);
  return { left, right, gripPoint, forePoint, gunBox, magBox, measure };
}
/** 视图模型参数表（供 renderer3d 做开火/换弹表现时读取） */
export { VM_PARAMS };

/**
 * 武器 id → GLB 外壳。缺哪个就保持纯程序化，不会出现"半把枪"。
 * `lmg` 没有对应模型，映射到外观最接近的 AK 型（弹匣/护木形态同族），
 * 比"随机套一把冲锋枪"更不容易出戏。
 */
/**
 * 枪模的亮度衰减。枪离相机最近、且有一盏贴着相机的枪口灯，按 0.78 压一点就够，
 * 压太狠会让枪在阴影里变成黑块（第一人称武器辨识度是玩法资产）。
 */
const VM_GLB_GAIN = 0.78;

/**
 * 武器 id → GLB 枪身路径。
 * W1 起局外改枪台的 3D 预览也读这张表 —— 局内外共用同一份"这把枪长什么样"的真值，
 * 避免出现"改枪台看着是 M4、进局内变成另一把"的错位。
 */
export const VM_GLB = {
  rifle: 'models/poly-pizza/weapon-rifle-assault.glb',
  carbine: 'models/poly-pizza/weapon-carbine-assault-b.glb',
  smg: 'models/poly-pizza/weapon-smg.glb',
  pdw: 'models/poly-pizza/weapon-pdw-bullpup.glb',
  pistol: 'models/poly-pizza/weapon-pistol.glb',
  shotgun: 'models/poly-pizza/weapon-shotgun.glb',
  dmr: 'models/poly-pizza/weapon-dmr-sniper.glb',
  battle: 'models/poly-pizza/weapon-battle-ak47.glb',
  lmg: 'models/poly-pizza/weapon-battle-ak47.glb',
  // 第八轮新增：复用语义最接近的枪壳（与 lmg 复用 ak47 同一做法），
  // 视觉差异由各自 VM_PARAMS 的枪管/弹匣尺寸表达，不引入新素材。
  marksman: 'models/poly-pizza/weapon-dmr-sniper.glb',
  vector9: 'models/poly-pizza/weapon-smg.glb',
};

/**
 * 给第一人称枪模套一层 GLB 外壳（异步、可失败、只换枪身）。
 *
 * 为什么不整枪替换：P14 的契约是「vmparams 是枪模尺寸唯一真值」——
 * `resolvedBarrel().tipZ` 同时驱动枪口焰位置、曳光弹起点、玩家枪口世界坐标。
 * 整枪换成外部模型，这三个点会集体失准（火焰从枪管中段冒出来）。
 * 只换枪身的话，枪管仍然按 vmparams 长出来、配件照旧挂在它上面，
 * 「装了什么看得见」这条玩法反馈不会丢；外部模型只负责把方块枪身换成有轮廓的枪。
 *
 * @param {THREE.Group} group buildViewmodel 的产物
 * @param {string} weaponId 武器 id
 * @returns {void}
 */
export function upgradeViewmodel(group, weaponId) {
  const rel = VM_GLB[weaponId];
  if (!rel || !group || group.userData.glbShell) return;
  loadGLB(rel).then((gltf) => {
    if (!gltf || group.userData.glbShell) return;
    const body = [];
    const toHide = [];
    group.traverse((o) => {
      if (!o.isMesh) return;
      const role = o.userData.role;
      if (role === 'body') body.push(o);
      // body（枪身 5 块）+ base（基础枪管/导轨/前握把/制退器）都要隐藏：
      // GLB 是完整的枪，自带这些东西；留着程序化版本就是两把枪错位叠在一起。
      // ⚠ target 包围盒只能用 body 算：base 里的枪管会把 Z 拉长，按它缩放 GLB 会缩成一条缝。
      if (role === 'body' || role === 'base') toHide.push(o);
    });
    if (!body.length) return;

    // 目标区域 = 现有枪身块的包围盒（receiver / mag / stock / grip / sight）
    // 注意：必须用**组内局部坐标**，不能用 expandByObject —— 那个算的是世界包围盒，
    // 而枪模挂在相机下，相机的 yaw 会把"枪的长轴"从局部 Z 转到世界 X，
    // 于是缩放会按枪的厚度去算，结果整把枪缩成一小块。实测踩过这个坑。
    const target = new THREE.Box3();
    const one = new THREE.Box3();
    for (const m of body) {
      if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
      m.updateMatrix();
      one.copy(m.geometry.boundingBox).applyMatrix4(m.matrix);
      target.union(one);
    }
    const tSize = target.getSize(new THREE.Vector3());
    const tCenter = target.getCenter(new THREE.Vector3());

    // ⚠ 必须 clone：loadGLB 缓存的是同一个 gltf.scene 实例，下面是一个会改
    // rotation/scale/position 的原地换壳。不 clone 的话，同一把枪换两次配件
    // （或 lmg/battle 共用 ak47.glb）变换会累加，外壳越放越大、越偏越远 ——
    // 表现就是\"接缝错位\"甚至整把枪飞出画面。角色模型用的是 SkeletonUtils.clone，
    // 枪模没有骨骼，普通 deep clone 足够。
    const root = gltf.scene.clone(true);
    // 与场景统一：GLTF 的 Standard 材质换 Lambert（见 glbLambert 注释）。
    // 这里**必须保留贴图**：Poly Pizza 的枪靠 albedo 贴图分件（机匣/护木/枪托不同色），
    // 只留固有色会把整把枪渲染成一块纯色，枪的层次全丢 —— 上一版就是这么翻车的。
    root.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = false;
      o.receiveShadow = false;
      const srcMat = Array.isArray(o.material) ? o.material[0] : o.material;
      if (!srcMat) return;
      o.material = glbLambert(srcMat, { gain: VM_GLB_GAIN });
    });

    // 主轴修正：Kenney / Poly Pizza 的枪都是 X 轴为长轴，要转到相机前向轴 Z。
    // ⚠ 方向必须是 +90°（不是 -90°）：程序化枪口朝 -Z（相机前向，见 vmparams.js），
    //   转 -90° 会把 GLB 的枪口送到 +Z（朝玩家屏幕右下），看起来就是整把枪反着拿。
    //   实测 9 把枪全中，翻 180° 后枪口才与程序化枪管同向（.screenshots/vmcheck-grid*.png）。
    let bb = new THREE.Box3().setFromObject(root);
    let size = bb.getSize(new THREE.Vector3());
    if (size.x > size.z) {
      root.rotation.y = Math.PI / 2;
      root.updateMatrixWorld(true);
      bb = new THREE.Box3().setFromObject(root);
      size = bb.getSize(new THREE.Vector3());
    }
    // 按「枪身长度」等比缩放，而不是按最长轴：枪身区域的 Z 向长度才是可比量
    const s = (tSize.z || 1) / (size.z || 1);
    root.scale.multiplyScalar(s);
    root.updateMatrixWorld(true);

    // 对齐到枪身区域中心（上下左右前后都用包围盒中心，不手调魔数）
    bb = new THREE.Box3().setFromObject(root);
    const c = bb.getCenter(new THREE.Vector3());
    root.position.add(new THREE.Vector3(tCenter.x - c.x, tCenter.y - c.y, tCenter.z - c.z));

    group.add(root);
    // 枪身的 body + base 块隐藏而非删除：模型加载失败时它们还在（upgradeViewmodel 会提前 return，
    // 一个都不会隐藏），切枪/换配件重建也会重新显示。装配配件（瞄具/消音器/弹鼓等，无 role）
    // 保持可见 —— 玩家花钱装的配件不能因为套了外壳就消失。
    for (const m of toHide) m.visible = false;
    // Q1-fix-2：GLB 枪壳接管后，按【真实可见枪体】重跑射线截面定位并重建双手
    // （先移旧手避免其撑大 gunBox；程序化枪身已隐藏，射线只打 GLB 枪壳与可见配件；失败则回滚旧手）
    const oldHands = {
      left: group.getObjectByName('vm-hand-l'), right: group.getObjectByName('vm-hand-r'),
      data: group.userData.hands,
    };
    if (oldHands.left) group.remove(oldHands.left);
    if (oldHands.right) group.remove(oldHands.right);
    try {
      const hands = buildViewmodelHands(group, weaponId);
      hands.left.traverse((o) => { if (o.isMesh) { o.layers.set(1); o.renderOrder = 10; o.frustumCulled = false; } });
      hands.right.traverse((o) => { if (o.isMesh) { o.layers.set(1); o.renderOrder = 10; o.frustumCulled = false; } });
      group.userData.hands = hands;
    } catch (err) {
      console.warn('[搜打撤] GLB 枪壳射线定位失败，保留程序化定位手模:', err && err.message);
      if (oldHands.left) group.add(oldHands.left);
      if (oldHands.right) group.add(oldHands.right);
      group.userData.hands = oldHands.data;
    }
    group.userData.glbShell = root;
  });
}

/**
 * 武器 id → 展示名（HUD 用）。
 * @param {string} weaponId 武器 id
 * @returns {string} 名称
 */
export function weaponLabel(weaponId) {
  return WEAPONS[weaponId] ? WEAPONS[weaponId].name : '徒手';
}

/* ============================ 世界掉落物品 ============================ */

/**
 * 构建一个"掉落/战利品"实体模型（独立小 Group，放在容器顶部或地面上）。
 * 按物品 id 选择造型与贴图：武器=枪形、医疗=白底红十字、弹药=弹盒、护甲=装甲板、其余=小木箱。
 * 若传入 rarity（非 common），则按稀有度给模型叠加同色自发光辉光 + 悬浮稀有度宝珠，
 * 让高价值战利品在地图远处也能一眼辨识（与 UI 物资分级配色保持一致）。
 * @param {string} itemId 物品定义 id
 * @param {string} [rarity='common'] 稀有度（common/rare/epic/legendary）
 * @returns {THREE.Group} 物品模型（userData.spin 标记是否需要自转）
 */
export function buildItemModel(itemId, rarity = 'common') {
  const g = new THREE.Group();
  const T = THREE;

  // 稀有度辉光配置：普通不发光；稀有/史诗/传说逐级增强。
  const tier = (RARITY[rarity] && rarity !== 'common') ? RARITY[rarity] : null;
  const tint = tier ? tier.color : null;
  const glowStrong = rarity === 'legendary' || rarity === 'epic';
  const emissiveBody = tier ? (glowStrong ? 0.5 : 0.28) : 0;

  // 带稀有度辉光的材质构造器：普通时直接用原色，稀有以上叠加同色自发光。
  const rareMat = (baseColor, opts = {}) => {
    if (!tint) return lowPolyMat(baseColor, opts);
    return lowPolyMat(baseColor, Object.assign({}, opts, {
      emissive: tint,
      emissiveIntensity: emissiveBody,
    }));
  };

  const box = (w, h, d, mat, x = 0, y = 0, z = 0) => {
    const m = new T.Mesh(new T.BoxGeometry(u(w), u(h), u(d)), mat);
    m.position.set(u(x), u(y), u(z));
    m.castShadow = true;
    g.add(m);
    return m;
  };

  if (WEAPONS[itemId]) {
    // 武器：枪身 + 弹匣，缓慢自转以便辨识
    box(0.5, 0.14, 1.5, rareMat(PALETTE3D.vmBody, { phong: true, map: getMetalTexture() }), 0, 0.12, 0);
    box(0.12, 0.22, 0.34, rareMat(PALETTE3D.vmDark), 0, -0.12, -0.42);
    g.userData.spin = true;
  } else if (itemId === 'medkit' || itemId === 'bandage') {
    box(0.52, 0.36, 0.42, rareMat(PALETTE3D.medkit, { map: getMedkitTexture() }));
  } else if (itemId === 'ammo556' || itemId === 'ammo9mm') {
    box(0.52, 0.36, 0.42, rareMat(PALETTE3D.ammoBox, { map: getAmmoTexture() }));
  } else if (ARMORS[itemId]) {
    box(0.54, 0.54, 0.2, rareMat(PALETTE3D.armorPlate, { map: getArmorTexture() }));
  } else {
    box(0.5, 0.38, 0.42, rareMat(PALETTE3D.crate, { map: getWoodTexture() }));
  }

  // 稀有度标识：悬浮发光宝珠（远处可辨），传说级再叠一圈底座光环。
  if (tint) {
    const orbMat = lowPolyMat(tint, { emissive: tint, emissiveIntensity: glowStrong ? 0.95 : 0.6 });
    const orb = new T.Mesh(new T.SphereGeometry(u(0.12), 12, 12), orbMat);
    orb.position.set(0, u(0.62), 0);
    g.add(orb);
    g.userData.spin = true; // 宝珠随组自转，进入视野更醒目
    g.userData.rarityOrb = orb;
    if (rarity === 'legendary') {
      // 传说级：地面光环 + 更亮宝珠，强化"必抢"观感。
      const ringMat = lowPolyMat(tint, {
        emissive: tint, emissiveIntensity: 0.8, transparent: true, opacity: 0.7,
      });
      const ring = new T.Mesh(new T.TorusGeometry(u(0.42), u(0.04), 8, 24), ringMat);
      ring.rotation.x = Math.PI / 2;
      ring.position.y = u(0.04);
      g.add(ring);
      g.userData.rarityRing = ring;
    }
  }

  g.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });
  return g;
}
