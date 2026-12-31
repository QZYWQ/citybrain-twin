# 漫游主角

[protagonist-game-v1.glb](protagonist-game-v1.glb) 将两套独立许可的内容打包在一起。[清单](MANIFEST.json) 记录输入指纹、模型处理和动作映射。

- 网格来自 [Microsoft Rocketbox](https://github.com/microsoft/Microsoft-Rocketbox) 的 `Adults/Female_Adult_17`，© 2020 Microsoft，适用 [MIT](LICENSE.txt)。改动包括细分、减面、骨架轴向、鞋部权重与材质。
- 动作来自 [Quaternius Universal Animation Library 1 Standard](https://quaternius.itch.io/universal-animation-library)，适用 [CC0 1.0](../people/LICENSE.txt)。将 Idle_Loop、Walk_Loop、Jog_Fwd_Loop 重定向为待机、步行、跑步。

[重定向脚本](../../scripts/blender/retarget_ual1_protagonist.py) 需要另备清单所列的中间网格与 UAL1 动作源文件。运行应用直接使用打包模型。
