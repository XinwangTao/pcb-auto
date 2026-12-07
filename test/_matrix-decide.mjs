// _matrix-decide.mjs —— fabcheck-matrix 的退出码决策表。
//
// 为什么单独成一个模块：它回答「这道矩阵该退 0 / 1 / 2」，而三个码的处置方向
// 完全相反（0 没事 / 1 发现新回归去修板子 / 2 没能测去备环境）。
// 把 2 当成 1 是最贵的错：CI 上看到红，没人分得清「代码坏了」和「这台机器没样本」。
//
// 单独成模块是为了能被 test/fabcheck-matrix-decide.mjs **直接 import 并表驱动钉住**。
// 之前试过用正则从 fabcheck-matrix.mjs 里抽函数体再 new Function，太脆
// （函数体里有嵌套大括号，非贪婪匹配会截断），第二次就崩了 —— 那种"量具依赖
// 源码文本形状"的做法本身就违反「闸门要稳」。
//
// 纯函数：不读文件、不跑子进程、不碰 ENA。

/**
 * @param {object} p
 * @param {number} p.total            分母：矩阵一共有几个板型
 * @param {number} p.notMeasured      没有产物、没量成的板型数
 * @param {number} p.envErr           fabcheck 自己返回 2 的板型数
 * @param {string[]} p.failing        判定不合格的板型名
 * @param {string[]} p.declaredNames  基线里声明的已知失败板型名
 * @returns {{code:number, why:string, undeclared:string[], stale:string[], declaredFailures:string[]}}
 */
export function decideMatrix({ total, notMeasured, envErr, failing, declaredNames }) {
  const declaredSet = new Set(declaredNames || []);
  const undeclared = (failing || []).filter((n) => !declaredSet.has(n));
  const declaredFailures = (failing || []).filter((n) => declaredSet.has(n));
  // 基线里声明过、这次却没失败 → 基线过期，要求缩小（防止免罪符化）
  const stale = [...declaredSet].filter((n) => !(failing || []).includes(n));

  // envErr 优先：fabcheck 返回 2 是「这台机器/这个调用有问题」，不是设计问题。
  if (envErr) {
    return {
      code: 2,
      why: `${envErr} 个板型的 fabcheck 返回 2（调用/环境问题，不是设计问题）`,
      undeclared, stale, declaredFailures,
    };
  }
  // 一个都没量成：全新 clone 的正常状态（.gitignore 有 /out/*），不是失败。
  if (notMeasured >= total) {
    return {
      code: 2,
      why: `${notMeasured}/${total} 个板型没有产物 —— 一个都没量成。`
        + '全新 clone 就是这个状态（.gitignore 有 /out/*），这不是失败',
      undeclared, stale, declaredFailures,
    };
  }
  // 有未声明的失败：这是**新**回归，优先级高于「部分没量成」——
  // 「找到失败」比「没测全」更可操作，也更不该被吞掉。
  if (undeclared.length) {
    return {
      code: 1,
      why: `${undeclared.length} 个板型不合格且**不在**声明的基线里`,
      undeclared, stale, declaredFailures,
    };
  }
  // 没失败但有缺口：不能声称全部通过。
  if (notMeasured > 0) {
    return {
      code: 2,
      why: `没有未声明的失败，但有 ${notMeasured}/${total} 个板型没量成 —— 不能声称全部通过`,
      undeclared, stale, declaredFailures,
    };
  }
  return { code: 0, why: '', undeclared, stale, declaredFailures };
}
