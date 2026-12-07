// 从 EDA 导出这块板的真 3D 文件（STEP），落到产物目录。
//
// 依据（实测拿到的 get3DFile 源码）：
//   async get3DFile(name, type="step", include=["Component Model"], modelMode="Outfit", autoGen=true)
// 默认 **只导出元件模型**，铜/丝印/过孔都要显式加进 include：
//   "Component Model" | "Via" | "Silkscreen" | "Track" | "Wire In Signal Layer"
// 返回浏览器 File；落盘必须走 eda.sys_FileSystem.saveFileToFileSystem，
// 而它只允许写 Documents 目录下（pipeline3 L185 记过这个坑）。
const OUT = __CLI__.args.outDir;
const BASE = __CLI__.args.baseName || 'Board';

const fs = eda.sys_FileSystem;
if (!fs || typeof fs.saveFileToFileSystem !== 'function') {
  return { ok: false, why: 'eda.sys_FileSystem 不可用' };
}

const INCLUDE = ['Component Model', 'Via', 'Silkscreen', 'Track'];
const out = { tries: [], saved: [] };

// 依次试几种格式：step 是 EDA 默认、obj/gltf 未必支持，但试一下能省掉后面转格式
for (const type of ['step', 'obj', 'gltf', 'glb']) {
  const name = `${BASE}.${type}`;
  try {
    const f = await eda.pcb_ManufactureData.get3DFile(BASE, type, INCLUDE);
    if (!f) {
      out.tries.push({ type, got: 'null' });
      continue;
    }
    const size = f.size ?? (f.blobData ? f.blobData.size : null);
    out.tries.push({ type, name: f.name, size, mime: f.type });
    if (!size) continue;

    const ok = !!(await fs.saveFileToFileSystem(OUT + '\\' + name, f, name));
    if (ok) out.saved.push({ name, size });
  } catch (e) {
    out.tries.push({ type, err: String(e && e.message) });
  }
}

// 顺便看看有没有单颗器件的 3D 模型可拿（用来在浏览器里分别显示每颗元件）
try {
  const lib = eda.lib_3DModel;
  out.hasLib3DModel = !!lib;
  if (lib && typeof lib.search === 'function') {
    const r = await lib.search({});
    out.libSearchCount = Array.isArray(r) ? r.length : (r && r.total) ?? null;
  }
} catch (e) {
  out.lib3DErr = String(e && e.message);
}

return out;
