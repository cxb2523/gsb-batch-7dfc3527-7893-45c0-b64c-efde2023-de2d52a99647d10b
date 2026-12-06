# 最小姿态验收模型 `minimal_two_bone`

含两根骨骼与一段 1 秒循环动画的最小 YSM/Bedrock 模型，是姿态状态修复的**可手动加载**验收夹具。
自动化验收（`../accept_pose_state.mjs` 与 `../test_pose_acceptance.py`）在临时目录构造同规格模型；
本目录提供一份落盘的相同规格副本，便于人工或外部脚本直接加载：

```bash
# 启动预览台并预加载本夹具
python -m ysm_engine.viewer tests/fixtures/minimal_two_bone --no-browser
# 然后在浏览器中：骨骼调节 → 选择 BoneA → 把 RX 拖到 45° → 播放/拖动时间轴
```

## 规格（与验收断言中的数值一致）

| 骨骼 | 静态旋转 (Bedrock °) | 动画 `loop_swing`（1.0s, loop） |
| --- | --- | --- |
| `BoneA` | `[0, 0, 0]` | RX 关键帧 `0.0: 0` → `0.5: 30` → `1.0: 0`（线性插值） |
| `BoneB` | `[0, 0, 12]` | RZ 增量关键帧 `0.0: 0` → `0.5: -24` → `1.0: 0`（最终 RZ = 12 + 轨道值） |

另有一段 2s 的 `idle` 动画（BoneA RX 0→10→0；BoneB RZ 增量 0→-6→0）用于验证切换动画时覆盖集合保留。

## 人工验收路径（对应 A1–A4）

1. 选中 `BoneA`，把 RX 滑块拖到 `45°`：树中出现金色锁定点与「📌 手动覆盖中」徽标。
2. 播放 `loop_swing` 或拖动时间轴：`BoneA` 始终保持 45°（画面与侧栏一致），`BoneB` 随动画摆动。
3. 点击「✕ 清除覆盖」：`BoneA` 立即回到当前时间的动画姿态（如 t=0.5s 时 RX=30°）。
4. 切换到 `idle` 或拖动时间轴：`BoneA` 的覆盖仍在；导入另一个含同名 `BoneA/BoneB` 的 `.zip`/`.bbmodel`
   后，覆盖集合为空、时间归零、旧 GPU 缓冲/纹理被释放、画面只剩新模型骨骼。

动画求值语义与 `ysm_engine/renderer.py` 一致：`loop` 取模、关键帧区间线性插值、缺失轨道回落骨骼静态旋转。
