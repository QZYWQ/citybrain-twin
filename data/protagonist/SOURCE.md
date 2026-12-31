# 漫游主角

[protagonist-game-v1.glb](protagonist-game-v1.glb) 将两套独立许可的内容打包在一起。[清单](MANIFEST.json) 记录输入指纹、模型处理和动作映射。

- 网格来自 [Microsoft Rocketbox](https://github.com/microsoft/Microsoft-Rocketbox) 的 `Adults/Female_Adult_17`，© 2020 Microsoft，适用 [MIT](Rocketbox-LICENSE.md)。改动包括细分、减面、骨架轴向、鞋部权重与材质。
- 动作来自 [Carnegie Mellon University Graphics Lab Motion Capture Database](https://mocap.cs.cmu.edu/)（`139_02.bvh` 待机、`35_01.bvh` 步行、`35_18.bvh` 跑步，Bruce Hahne MotionBuilder 兼容 BVH 转换版，取自镜像 [una-dinosauria/cmu-mocap](https://github.com/una-dinosauria/cmu-mocap)）。按 CMU 自定义条款，允许用于研究与商业项目并随产品内嵌分发，禁止直接转售动捕数据（含转换格式）。The data used in this project was obtained from mocap.cs.cmu.edu. The database was created with funding from NSF EIA-0196217.

[重定向脚本](../../scripts/blender/retarget_mocap_protagonist.py) 需要另备清单所列的中间网格与 CMU BVH 源文件。运行应用直接使用打包模型。
