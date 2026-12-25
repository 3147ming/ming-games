/**
 * 3D 场景基础设施：渲染器 / 场景 / 相机 / 光照 / 雾 / 天空 / resize
 *
 * 模块边界：本文件是全项目少数几个允许 `import THREE` 的模块之一。
 * 坐标契约：逻辑 (x, y) → 场景 (x, height, y)，即 XZ 平面为地面、Y 轴向上。
 */

import * as THREE from '../vendor/three.module.js';
import { VIEW3D, PALETTE3D, GRADE3D, LIGHT_ZONES, WORLD_W, WORLD_H, DEFAULT_LOOK } from './config.js';
import { clampGrade, defaultGrade, smoothZoneMix, lookForMap, accentSites } from './grade3d.js';

/**
 * 检测 WebGL 是否可用。
 * 无 WebGL 时（浏览器禁用 / 老旧设备 / Node 无头环境）返回 false，
 * 调用方据此降级为 no-op 渲染器，保证游戏逻辑循环仍可运行。
 * @returns {boolean} 是否可用
 */
export function isWebGLAvailable() {
  try {
    if (typeof document === 'undefined' || typeof document.createElement !== 'function') return false;
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2') || probe.getContext('webgl');
    if (!gl) return false;
    const lose = gl.getExtension('WEBGL_lose_context');
    if (lose) lose.loseContext();
    return true;
  } catch {
    return false;
  }
}

/**
 * 创建 3D 场景。WebGL 不可用时返回 null（调用方必须处理该分支）。
 * @param {HTMLCanvasElement} canvas 画布
 * @param {object} [device] 设备分级（detectDeviceTier 返回值），low 档走手机降档画质
 * @returns {object|null} 场景句柄
 */
export function createScene3D(canvas, device) {
  const quality = (device && device.quality) || 'high';
  const lowQ = quality === 'low';
  const midQ = quality === 'mid';
  const highQ = !lowQ && !midQ;
  // 无障碍：系统要求减少动态效果时，纯装饰性的动态（空气尘埃）直接关掉
  const reduced = !!(device && device.reducedMotion);
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
  } catch (err) {
    console.warn('[搜打撤] WebGL 渲染器创建失败，已降级为无渲染模式：', err);
    return null;
  }
  if (!renderer) return null;

  // 像素比上限会随自适应降级下调，统一经 applyViewport 应用，避免各处逻辑不一致
  // 手机降档：像素比直接压到 1（高分屏 devicePixelRatio 常为 2~3，最划算的省电/提帧手段）
  // 中端档（P1-9）：给到 1.25，配合空气尘埃换一点画面清晰度，仍不碰阴影/后处理。
  let pixelRatioCap = lowQ ? 1 : (midQ ? 1.25 : VIEW3D.maxPixelRatio);
  // 缓冲分辨率缩放（P1-9 超省档）：<1 时按更小的缓冲渲染、再由 CSS 拉伸回满屏。
  // 这是最后一根杠杆 —— 像素比已经压到 1 之后，只剩它能继续换帧率。
  let bufferScale = 1;

  /** 按当前像素比上限应用视口尺寸 */
  function applyViewport() {
    const dpr = Math.min(pixelRatioCap, window.devicePixelRatio || 1) * bufferScale;
    renderer.setPixelRatio(dpr);
    // updateStyle=false：CSS 尺寸由 #game-canvas{position:absolute;inset:0} 决定，
    // 缓冲变小只是变糊，不会让画布缩水。
    renderer.setSize(Math.max(1, window.innerWidth), Math.max(1, window.innerHeight), false);
  }
  applyViewport();

  // 中端档保留阴影？——不保留。移动端 fill rate 是最紧的资源，阴影贴图 2048 的开销
  // 与"能看见尘埃"完全不是一个量级，宁可把预算留给清晰度。
  renderer.shadowMap.enabled = highQ;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  if ('outputColorSpace' in renderer) renderer.outputColorSpace = THREE.SRGBColorSpace;
  // 色调映射：把 HDR 光照压回显示器能表现的范围内，高光不再糊成死白，
  // 整体对比与色彩层次立刻上一个台阶（这一步的观感收益最大）。
  if ('toneMapping' in renderer) {
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    // P3：曝光改由 GRADE3D 供给初值，运行时可经 handle.setGrade() 调整。
    renderer.toneMappingExposure = GRADE3D.exposure;
  }

  const scene = new THREE.Scene();

  /* ---------------- 天空与程序化环境贴图 ---------------- */

  /**
   * 生成一张竖直渐变的等距柱状投影（equirect）贴图。
   * 既当天空背景，也用来烘环境反射 —— 零外部资源，纯 Canvas 绘制。
   * palette 缺省取 DEFAULT_LOOK：v2 起天空三段色由 MAP_LOOK 表驱动，这里只换色不换实现。
   * @param {object} [palette] { skyTop, skyMid, skyBottom }
   * @returns {THREE.CanvasTexture} 天空贴图
   */
  function makeSkyTexture(palette) {
    const pal = palette || DEFAULT_LOOK;
    const c = document.createElement('canvas');
    c.width = 16;
    c.height = 256;
    const ctx = c.getContext('2d');
    const g = ctx.createLinearGradient(0, 0, 0, c.height);
    g.addColorStop(0, pal.skyTop || VIEW3D.skyTop);
    g.addColorStop(0.55, pal.skyMid || VIEW3D.skyMid);
    g.addColorStop(1, pal.skyBottom || VIEW3D.skyBottom);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, c.width, c.height);
    const tex = new THREE.CanvasTexture(c);
    tex.mapping = THREE.EquirectangularReflectionMapping;
    if ('colorSpace' in tex) tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  let skyTex = makeSkyTexture(DEFAULT_LOOK);
  scene.background = skyTex;
  // 手机降档：缩短视距 + 加密雾，既保帧率又避免远处被裁出后露出空洞边界
  // （必须在 scene.fog 之前声明：fog 与 camera 都要用它们）
  // 中端档不缩视距：地图以室内为主，裁剪开销本来就低，先保清晰度。
  const far = lowQ ? 1150 : VIEW3D.far;
  const fogDensity = VIEW3D.fogDensityPerMeter * (lowQ ? 1.9 : 1) / VIEW3D.metersToUnits;
  // 设计文档的雾密度以"米"为单位，这里换算到场景单位
  scene.fog = new THREE.FogExp2(PALETTE3D.fog, fogDensity);

  // 用天空烘一张 PMREM 环境贴图：Standard 材质因此获得天光反射，
  // 金属 / 湿润表面不会是死黑一片，整体质感提升明显。
  // 手机降档：环境贴图分辨率调低（只影响一次性的生成耗时，运行时零成本）
  let envRT = null;
  try {
    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();
    if (lowQ && 'envMapSize' in VIEW3D) pmrem.envMapSize = Math.min(pmrem.envMapSize || 128, 64);
    envRT = pmrem.fromEquirectangular(skyTex);
    scene.environment = envRT.texture;
    pmrem.dispose();
  } catch (err) {
    console.warn('[搜打撤] 环境贴图生成失败，已跳过（不影响玩法）：', err);
  }

  const camera = new THREE.PerspectiveCamera(
    VIEW3D.fov,
    Math.max(0.1, window.innerWidth / Math.max(1, window.innerHeight)),
    VIEW3D.near,
    far,
  );
  // YXZ：先 yaw 后 pitch，符合 FPS 相机直觉（避免绕 Z 轴 roll）
  camera.rotation.order = 'YXZ';
  // W8：这里只是"建场景瞬间"的占位。renderer3d 每帧用 cam.position.set(player.x,...) 覆盖，
  // 太阳 target 也由 focusShadow 每帧跟随玩家（见 renderer3d.js:1083）。所以大图不需要传尺寸进来，
  // 用旧图 WORLD_W/H 占位无害——玩家出生点由 map.playerSpawn 决定，第一帧就纠正到位。
  camera.position.set(WORLD_W / 2, VIEW3D.eyeStand, WORLD_H / 2);

  // #P0-2 玩家头灯：跟随相机向前打出 15m 锥形光，暗处探路。
  // 作为相机子节点，天然随视角转动；target 也挂相机下，保证 SpotLight 朝向 -Z（视线方向）。
  // decay=0 让光强在 15m 内恒定（便于校准），到 distance 处平滑收边。
  const hl = VIEW3D.headlight;
  const headlight = new THREE.SpotLight(
    new THREE.Color(hl.color),
    hl.intensity,
    hl.distance * VIEW3D.metersToUnits,
    hl.angle,
    hl.penumbra,
    hl.decay,
  );
  headlight.position.set(0, 0, 0);
  headlight.target.position.set(0, 0, -1);
  camera.add(headlight);
  camera.add(headlight.target);

  /* ---------------- 光照 ---------------- */

  const hemi = new THREE.HemisphereLight(
    new THREE.Color(PALETTE3D.hemiSky),
    new THREE.Color(PALETTE3D.hemiGround),
    VIEW3D.hemiIntensity,
  );
  hemi.position.set(0, 200, 0);
  scene.add(hemi);

  const ambient = new THREE.AmbientLight(
    new THREE.Color(PALETTE3D.ambient),
    VIEW3D.ambientIntensity,
  );
  scene.add(ambient);

  const sun = new THREE.DirectionalLight(
    new THREE.Color(PALETTE3D.dirLight),
    VIEW3D.dirIntensity,
  );
  sun.castShadow = highQ;
  sun.shadow.mapSize.set(VIEW3D.shadowMapSize, VIEW3D.shadowMapSize);
  sun.shadow.bias = VIEW3D.shadowBias;
  sun.shadow.normalBias = 0.02;
  const shadowR = VIEW3D.shadowRadius * VIEW3D.metersToUnits;
  const cam = sun.shadow.camera;
  cam.left = -shadowR;
  cam.right = shadowR;
  cam.top = shadowR;
  cam.bottom = -shadowR;
  cam.near = VIEW3D.shadowNear;
  cam.far = VIEW3D.shadowFar;
  cam.updateProjectionMatrix();
  const target = new THREE.Object3D();
  target.position.set(WORLD_W / 2, 0, WORLD_H / 2);
  scene.add(target);
  sun.target = target;
  scene.add(sun);

  function placeSun(fx, fz) {
    const o = VIEW3D.dirLightOffset;
    sun.position.set(fx + o.x, o.y, fz + o.z);
    target.position.set(fx, 0, fz);
  }
  placeSun(WORLD_W / 2, WORLD_H / 2);

  /* ---------------- V3 每图反向色温补光 ----------------
   * 只补色温对照，不加阴影：castShadow=false 不占阴影预算，也不改主光/雾/地面乘色的 v2 结论。
   * 颜色与强度来自 MAP_LOOK.fillColor / fillIntensity，方向在 applyMapLook 里按主光方向算（90°~135°）。
   */
  const fillTarget = new THREE.Object3D();
  fillTarget.name = 'mapFillTarget';
  scene.add(fillTarget);
  const fill = new THREE.DirectionalLight(new THREE.Color('#ffffff'), 0);
  fill.name = 'mapFill';
  fill.castShadow = false;
  fill.target = fillTarget;
  scene.add(fill);

  /* ---------------- 空气尘埃（体积感） ---------------- */

  /**
   * 在相机周围铺一层缓慢漂浮的尘埃。
   * 关键是"跟着相机走的局部体积"：粒子始终分布在相机附近的一个盒子里，
   * 并对超出半径的分量做环绕折返，这样任何位置都能看到浮尘，又不需要铺满全图。
   */
  let dust = null;
  // 手机低档 / 减少动态效果：关闭空气尘埃（纯装饰，零收益但每帧要更新一批顶点）
  // 中端档：保留但只给 60% 数量，兼顾体积感与填充率。
  const dustBase = reduced ? 0 : Math.max(0, VIEW3D.dustCount | 0);
  const dustN = lowQ ? 0 : (midQ ? Math.round(dustBase * 0.6) : dustBase);
  if (dustN > 0) {
    const R = VIEW3D.dustRadius * VIEW3D.metersToUnits;
    const pos = new Float32Array(dustN * 3);
    for (let i = 0; i < dustN; i += 1) {
      pos[i * 3] = (Math.random() - 0.5) * 2 * R;
      pos[i * 3 + 1] = Math.random() * R * 0.55;
      pos[i * 3 + 2] = (Math.random() - 0.5) * 2 * R;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    dust = new THREE.Points(geo, new THREE.PointsMaterial({
      color: new THREE.Color(PALETTE3D.dust || '#C9D6E4'),
      size: VIEW3D.dustSize * VIEW3D.metersToUnits,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
      fog: true,
    }));
    dust.frustumCulled = false;
    scene.add(dust);
  }

  /* ---------------- 自适应性能 ---------------- */

  // 只降级不升级，避免在阈值附近来回抖动。
  // 阶梯（P0-4 / P1-9 统一）：
  //   0 → 1  阴影贴图 2048 → 1024
  //   1 → 2  关闭实时阴影
  //   2 → 3  关闭全屏后处理（SSAO / 色差 / 颗粒 —— 通常比阴影还贵，所以提到降分辨率之前）
  //   3 → 4  像素比压到 minPixelRatioFallback
  //   4 → 5  缓冲分辨率 0.75×（超省档；像素比已到 1 之后唯一还能换帧率的杠杆）
  //
  // 起步档：桌面 0；中端触屏 2（阴影本就没开）；低端触屏 3（阴影 + 后处理都没开）。
  const PERF_MAX = 5;
  let perfLevel = lowQ ? 3 : (midQ ? 2 : 0);
  let acc = 0;
  let frames = 0;
  // 渲染层注册的降级钩子：后处理归渲染层所有，scene3d 只负责"什么时候该关"。
  let perfHook = null;

  /**
   * 执行某一级降级。每一步都带前置判断：能力已经不在的档位直接跳过（不刷误导性日志）。
   * @param {number} level 目标档位
   * @returns {void}
   */
  function applyPerfLevel(level) {
    perfLevel = level;
    if (level === 1) {
      sun.shadow.mapSize.set(VIEW3D.shadowMapSizeFallback, VIEW3D.shadowMapSizeFallback);
      sun.shadow.map?.dispose();
      sun.shadow.map = null;
      console.info('[搜打撤] 帧率偏低，阴影贴图降级为 1024');
    } else if (level === 2) {
      sun.castShadow = false;
      renderer.shadowMap.enabled = false;
      console.info('[搜打撤] 帧率仍偏低，已关闭实时阴影以保帧率');
    } else if (level === 3) {
      // 交给渲染层释放 RT 并停用全屏 pass（scene3d 不持有后处理资源）
      if (perfHook) console.info('[搜打撤] 帧率仍偏低，已关闭全屏后处理以保帧率');
      if (perfHook) perfHook(level);
    } else if (level === 4) {
      if (pixelRatioCap > VIEW3D.minPixelRatioFallback) {
        pixelRatioCap = VIEW3D.minPixelRatioFallback;
        applyViewport();
        console.info('[搜打撤] 帧率仍偏低，已降低渲染分辨率以保帧率');
      }
    } else if (level === 5) {
      if (bufferScale !== 0.75) {
        bufferScale = 0.75;
        applyViewport();
        console.info('[搜打撤] 帧率仍偏低，已启用 0.75× 缓冲超省档');
      }
    }
  }

  /**
   * 累积帧时间，连续低于 ~45fps 时逐级降级画质以保帧率。
   * 降级顺序遵循"先牺牲画质细节、最后才动分辨率"。
   * @param {number} dt 帧间隔秒
   * @returns {void}
   */
  function samplePerf(dt) {
    if (perfLevel >= PERF_MAX) return;
    acc += dt;
    frames += 1;
    if (frames < 90) return;
    const avg = acc / frames;
    acc = 0;
    frames = 0;
    if (avg > 0.0222) applyPerfLevel(perfLevel + 1);
  }

  /* ---------------- resize ---------------- */

  /** 让尘埃跟随相机：超出半径的分量折返到另一侧，形成无限延伸的局部体积 */
  function updateDust(cx, cz) {
    if (!dust) return;
    const R = VIEW3D.dustRadius * VIEW3D.metersToUnits;
    const arr = dust.geometry.attributes.position.array;
    for (let i = 0; i < arr.length; i += 3) {
      // 世界坐标 = 相机坐标 + 偏移，这里把偏移限制在 [-R, R] 内并做环绕
      let dx = arr[i] - cx;
      if (dx > R) arr[i] -= 2 * R;
      else if (dx < -R) arr[i] += 2 * R;
      let dz = arr[i + 2] - cz;
      if (dz > R) arr[i + 2] -= 2 * R;
      else if (dz < -R) arr[i + 2] += 2 * R;
    }
    dust.geometry.attributes.position.needsUpdate = true;
  }

  /* ---------------- P3 调色 / 光照分区 ---------------- */

  /** 当前生效的调色值（钳制后的副本，避免外部改引用把真值带跑） */
  let grade = defaultGrade();
  let zoneMix = 0;

  /**
   * 应用调色。曝光属于 renderer 层；对比 / 饱和属于后处理 uniform，
   * 由 renderer3d.setGrade() 一并灌入，这里不重复持有第二份真值。
   */
  function setGrade(next) {
    grade = clampGrade(next);
    if ('toneMappingExposure' in renderer) renderer.toneMappingExposure = grade.exposure;
    return { ...grade };
  }

  /**
   * 室内灯区混合：靠近灯具时把冷色全局填充光**小幅**压低，让暖白点光成为主光。
   * 幅度被 LIGHT_ZONES.interior 的 mul 钳在 10% 内，不动夜战可见性标定。
   * 用帧率无关指数平滑，避免走过灯区边界时亮度硬切。
   */
  function setZoneMix(target, dt = 0) {
    zoneMix = smoothZoneMix(zoneMix, target, dt);
    const z = LIGHT_ZONES.interior;
    hemi.intensity = VIEW3D.hemiIntensity * (1 - (1 - z.zoneHemiMul) * zoneMix);
    ambient.intensity = VIEW3D.ambientIntensity * (1 - (1 - z.zoneAmbientMul) * zoneMix);
    return zoneMix;
  }

  /* ---------------- C1-01 v2 每图视觉标签 ---------------- */

  /** 当前生效的地图视觉标签（只读快照用） */
  let currentLook = DEFAULT_LOOK;
  /** 当前点缀点光（scene 里 name = accentWarm / accentCool） */
  let accentLights = [];

  /** 移除上一局点缀光：换图重建，避免每局各留两盏把材质光循环撑爆 */
  function clearAccentLights() {
    for (const l of accentLights) {
      scene.remove(l);
      if (l && typeof l.dispose === 'function') l.dispose();
    }
    accentLights = [];
  }

  /**
   * 套用某张图的视觉标签（C1-01 v2）：只做配置表驱动的一次性设置，不进每帧。
   * 职责边界（只做这些，不做新后处理 / 体积光 / GI）：
   *   1) 按 MAP_LOOK 重建天空 equirect 渐变贴图（沿用 makeSkyTexture 的 canvas 实现）；
   *   2) 写 scene.fog 的 color / density；
   *   3) 写 hemi / ambient / sun 的 color 与 intensity（hemi/ambient 强度仍取 VIEW3D 全局值）；
   *   4) 建 accentWarm / accentCool 两盏 PointLight，落点取本图 POI 的两个不同点（不足两点退化为 1 盏）；
   *   5) 手机 lowQ 档只留 accentWarm（冷光跳过），数量受 LIGHT_ZONES 既有设备钳制约束；
   *   6) 未知 mapId 经 lookForMap 回落 DEFAULT_LOOK，不抛错。
   * @param {string} mapId 地图 id（unknown → DEFAULT_LOOK）
   * @param {object} [map] 地图对象（取 map.pois 放点缀灯；缺省则不放点缀灯）
   * @returns {object} 生效的视觉标签
   */
  function applyMapLook(mapId, map) {
    const look = lookForMap(mapId);
    currentLook = look;

    // 1) 天空渐变贴图：先建新图再换引用，旧图 dispose（scene.background 与 dispose 读同一引用）
    const nextSky = makeSkyTexture(look);
    const prevSky = scene.background;
    scene.background = nextSky;
    skyTex = nextSky;
    if (prevSky && prevSky !== nextSky && typeof prevSky.dispose === 'function') prevSky.dispose();

    // 2) 雾：密度与 VIEW3D.fogDensityPerMeter 同口径（每米 → 场景单位，lowQ 仍有 1.9× 加密）
    if (scene.fog) {
      scene.fog.color.set(look.fog);
      if ('density' in scene.fog) {
        scene.fog.density = (Number(look.fogDensity) || VIEW3D.fogDensityPerMeter) * (lowQ ? 1.9 : 1) / VIEW3D.metersToUnits;
      }
    }

    // 3) 全局三盏光：颜色来自本图标签，强度维持全局标定（hemi/ambient 由 setZoneMix 每帧按同一基准重写）
    hemi.color.set(look.hemiSky);
    hemi.groundColor.set(look.hemiGround);
    hemi.intensity = VIEW3D.hemiIntensity;
    ambient.color.set(look.ambient);
    ambient.intensity = VIEW3D.ambientIntensity;
    sun.color.set(look.keyColor);
    sun.intensity = Number.isFinite(Number(look.keyIntensity)) ? Number(look.keyIntensity) : VIEW3D.dirIntensity;
    zoneMix = 0;
    if ('toneMappingExposure' in renderer) renderer.toneMappingExposure = grade.exposure;

    // 4) 点缀点光：high=2（暖+冷）/ mid=1（仅暖）/ low=1（仅暖，冷光跳过）
    clearAccentLights();
    const deviceCap = LIGHT_ZONES.interior.counts[quality];
    const cap = lowQ ? 1 : Math.max(1, Math.min(2, Number.isFinite(deviceCap) ? deviceCap : 2));
    const sites = map ? accentSites(map, cap) : [];
    const colors = [look.accentWarm, look.accentCool];
    const names = ['accentWarm', 'accentCool'];
    const intensity = Number.isFinite(Number(look.accentIntensity)) ? Number(look.accentIntensity) : 7;
    const radius = (Number(look.accentRadius) || 24) * VIEW3D.metersToUnits;
    const height = (VIEW3D.wallHeight - 1.0) * VIEW3D.metersToUnits;
    for (let i = 0; i < sites.length; i += 1) {
      // lowQ：只保留 warm（i=0），冷光直接跳过；mid 的 cap=1 也自然只剩 warm
      if (lowQ && i > 0) break;
      const light = new THREE.PointLight(new THREE.Color(colors[i] || colors[0]), intensity, radius, 0);
      light.name = names[i] || 'accentWarm';
      light.castShadow = false;
      light.position.set(sites[i].x, height, sites[i].y);
      scene.add(light);
      accentLights.push(light);
    }
    // 5) V3 反向色温补光：暖主光的图补冷、冷主光的图补暖；目标点取该图第二个 POI（不足则回退第一个/图心）。
    // 方向：取主光方向的正交方向（90°），再反向压 0.35 倍主光方向 → 夹角 acos(-0.33) ≈ 109°（落在 90~135°）。
    const fillSites = map ? accentSites(map, 2) : [];
    const fillSite = fillSites[1] || fillSites[0] || (map ? { x: map.width / 2, y: map.height / 2 } : { x: 0, y: 0 });
    fillTarget.position.set(fillSite.x, 0, fillSite.y);
    const o = VIEW3D.dirLightOffset || { x: 1, y: 1, z: 0 };
    const sunDir = new THREE.Vector3(o.x, o.y, o.z).normalize();
    const ortho = new THREE.Vector3().crossVectors(sunDir, new THREE.Vector3(0, 1, 0));
    if (ortho.lengthSq() < 1e-6) ortho.set(1, 0, 0);
    ortho.normalize();
    const fillDir = ortho.clone().addScaledVector(sunDir, -0.35).normalize();
    if (look.fillFlip) fillDir.negate();
    if (Number.isFinite(Number(look.fillAngleDeg))) {
      const a = Number(look.fillAngleDeg) * Math.PI / 180;
      const fx = fillDir.x * Math.cos(a) + fillDir.z * Math.sin(a);
      const fz = -fillDir.x * Math.sin(a) + fillDir.z * Math.cos(a);
      fillDir.set(fx, fillDir.y, fz);
    }
    fill.position.copy(fillTarget.position).addScaledVector(fillDir, 20 * VIEW3D.metersToUnits);
    fill.color.set(look.fillColor || '#FFFFFF');
    const fillBase = Number.isFinite(Number(look.fillIntensity)) ? Number(look.fillIntensity) : 0;
    fill.intensity = fillBase * (lowQ ? 0.6 : 1);
    return look;
  }

  function resize() {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    // 沿用当前降级后的像素比上限，避免 resize 把已生效的降级重置回去
    applyViewport();
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }

  return {
    THREE,
    renderer,
    scene,
    camera,
    sun,
    fillLight: fill,
    fillTarget,
    hemi,
    ambient,
    headlight,
    quality,
    reducedMotion: reduced,
    resize,
    setGrade,
    setZoneMix,
    applyMapLook,
    get mapLook() {
      return currentLook;
    },
    get accentLights() {
      return accentLights.map((l) => ({ name: l.name, intensity: l.intensity, distance: l.distance, x: l.position.x, y: l.position.y, z: l.position.z }));
    },
    get grade() {
      return { ...grade };
    },
    get zoneMix() {
      return zoneMix;
    },
    get toneMappingExposure() {
      return renderer.toneMappingExposure;
    },
    /** 把阴影视锥（与平行光）聚焦到玩家周围，换取更清晰的近处阴影 */
    focusShadow(x, z) {
      placeSun(x, z);
      updateDust(x, z);
    },
    samplePerf,
    /**
     * 注册渲染层的降级钩子（P0-4）：后处理资源归渲染层所有，scene3d 只负责判断时机。
     * 若注册时已经降过级（例如初始化慢了一拍），立刻补一次，避免丢掉"关后处理"这一档。
     * @param {(level:number)=>void} fn 钩子，收到 >=3 的档位表示"该关后处理了"
     * @returns {void}
     */
    setPerfHook(fn) {
      perfHook = fn;
      if (typeof fn === 'function' && perfLevel >= 3) fn(perfLevel);
    },
    get perfLevel() {
      return perfLevel;
    },
    get bufferScale() {
      return bufferScale;
    },
    dispose() {
      clearAccentLights();
      if (dust) {
        dust.geometry.dispose();
        dust.material.dispose();
      }
      if (envRT) envRT.dispose();
      skyTex.dispose();
      renderer.dispose();
      scene.clear();
    },
  };
}
