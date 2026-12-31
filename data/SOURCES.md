# 广州场景数据与署名

根目录 MIT 许可适用于项目原创代码。下列来源保留各自的许可和署名。公开数据经过裁剪、重投影、合并、简化或三维化，建筑高度包含估算值。

## 地表与空间数据库

- `features`、`tiles`、`ground`、`traffic`、`street` 和 `veg` 中的道路、水系、地物、行政边界和建筑等使用 [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright) 及 [Overture Maps Foundation 建筑数据](https://docs.overturemaps.org/attribution/)（2026-10-21.0）。相关衍生数据库按 [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) 提供，运行数据随仓库分发。
- 建筑轮廓还包含 [Shi et al. 的东亚建筑数据](https://doi.org/10.5281/zenodo.8174931)。高度模型使用 [Wanben Wu，CNBH-10 m](https://doi.org/10.5281/zenodo.7827315)。地表分类与植被分布使用 [ESA WorldCover 10 m 2021 v200，Zanaga et al.](https://doi.org/10.5281/zenodo.7254221)。以上三项均按 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 授权。
- 地形使用 [Copernicus DEM GLO-30](https://dataspace.copernicus.eu/explore-data/data-collections/copernicus-contributing-missions/collections-description/COP-DEM)。Terrain produced using Copernicus WorldDEM-30 © DLR e.V. 2010–2014 and © Airbus Defence and Space GmbH 2014–2018 provided under COPERNICUS by the European Union and ESA, all rights reserved.
- 远景影像由 Sentinel-2 L2A（S2C_49QGF_20250324）裁剪调色。Contains modified Copernicus Sentinel data (2025). [Copernicus 使用条款](https://dataspace.copernicus.eu/terms-and-conditions)

地下管网按道路生成。传感器点位、示范街和室内场景为合成内容，读数、车流、行人、监控和天气是模拟结果。请勿用于工程施工或调度。

## 人物、车辆与材质

- [主角](protagonist/SOURCE.md) 网格采用 [Microsoft Rocketbox](https://github.com/microsoft/Microsoft-Rocketbox) 的 `Adults/Female_Adult_17`（© 2020 Microsoft，MIT，见 `protagonist/Rocketbox-LICENSE.md`）；动作采用 [Carnegie Mellon University Graphics Lab Motion Capture Database](https://mocap.cs.cmu.edu/)（`139_02.bvh` Idle / `35_01.bvh` Walk / `35_18.bvh` Run，Bruce Hahne MotionBuilder 兼容 BVH 转换版，取自镜像 [una-dinosauria/cmu-mocap](https://github.com/una-dinosauria/cmu-mocap)）。按 CMU 自定义条款，允许用于研究和商业项目并作为产品内嵌资产分发，禁止直接转售动捕数据（含转换格式）。The data used in this project was obtained from mocap.cs.cmu.edu. The database was created with funding from NSF EIA-0196217.
- [行人](people/SOURCE.md)、[轿车](vehicles/sedan/SOURCE.md) 与 [货车](vehicles/truck/SOURCE.md) 来自 Quaternius，采用 CC0 1.0。
- [Bus by Poly by Google, via Poly Pizza](vehicles/bus/SOURCE.md)，[CC BY 3.0](https://creativecommons.org/licenses/by/3.0/)。公交模型经过加长、加高、车身材质和车灯调整。测试目录中的公交及货车参考数据由各自的原始模型提取顶点并记录切分参数，沿用相应许可。
- `next-prototypes`、`sample-proof`、前端街景与植被使用项目制作的场景模型及 [Poly Haven](https://polyhaven.com/license) 树皮、铺装与建筑材质（CC0 1.0）。街景人物衍生自 [Microsoft Rocketbox](sample-proof/street/ROCKETBOX-LICENSE.md)。
- [大气预计算资源](../app/public/assets/atmosphere/LICENSE.txt) 来自 [Takram three-atmosphere](https://github.com/takram-design-engineering/three-geospatial)，© 2024 Shota Matsuda，MIT。
