<div align="center">
<h1>CityBrain Twin</h1>

广州珠江两岸地上地下一体 3D 数字孪生 · 浏览器 WebGL2 实时渲染

[观看 1080p 完整宣传片 (28s)](https://github.com/QZYWQ/citybrain-twin/releases/tag/v1.0.0-showcase) · [实机动效](#实机动效) · [快速启动](#快速启动) · [数据来源与许可](#数据来源与许可)

<img src="docs/showcase/reel-hero.gif" width="100%" alt="珠江日间天际线、夜景烟花、猎德街巷、二沙岛花境和地下管网实机混剪">

*21,525 栋 3D Tiles 建筑 · 112,797 株实例化植被 · 33,306 段合成管网 · 60 FPS · 零外部数据库离线可运行*

</div>

## 实机动效

**珠江昼夜**

卷帘滑过广州塔，烟花与桥灯映入江面。

<img src="docs/showcase/gif-night-fireworks.gif" width="100%" alt="珠江昼夜卷帘切换，广州塔变色，猎德大桥旁的模拟烟花在江面形成倒影">

<table>
<tr>
<td width="50%">
<img src="docs/showcase/gif-street-hero.gif" width="100%" alt="主角沿猎德西浦大街跑过骑楼，木棉花落下，雨水打湿路面"><br>
<strong>猎德西浦大街</strong><br>
灯串亮起，沿骑楼跑进暮色里的阵雨。
</td>
<td width="50%">
<img src="docs/showcase/gif-park-atmosphere.gif" width="100%" alt="从珠江上空转入二沙岛，第三人称视角沿花境漫步"><br>
<strong>二沙岛花径</strong><br>
云掠过天际线，树影在花丛间摇动。
</td>
</tr>
<tr>
<td width="50%">
<img src="docs/showcase/gif-planning-indoor.gif" width="100%" alt="150 米控高与可视域分析、中文堂八层拆解和四路模拟监控"><br>
<strong>从街区到楼层</strong><br>
查看超高建筑，逐层拆开中文堂。
</td>
<td width="50%">
<img src="docs/showcase/gif-underground-pipes.gif" width="100%" alt="模拟 DN200 爆管关阀，开挖 36 × 24 米路面并剖切六类管线"><br>
<strong>地下管网</strong><br>
模拟关阀后，切开路面查看管线埋深。
</td>
</tr>
</table>

[下载 1080p 原片（28 秒 · 30 fps）](https://github.com/QZYWQ/citybrain-twin/releases/download/v1.0.0-showcase/citybrain-showcase-1080p.mp4)

<details><summary>展开高清静态截图（6 张）</summary>

| [![珠江日间天际线](docs/showcase/skyline-hero.jpg)](docs/showcase/skyline-hero.jpg) | [![广州塔与烟花倒影](docs/showcase/night-fireworks.jpg)](docs/showcase/night-fireworks.jpg) |
| --- | --- |
| [![猎德西浦大街](docs/showcase/street-commerce.jpg)](docs/showcase/street-commerce.jpg) | [![二沙岛花境](docs/showcase/ersha-park.jpg)](docs/showcase/ersha-park.jpg) |
| [![珠江新城控高分析](docs/showcase/planning-analysis.jpg)](docs/showcase/planning-analysis.jpg) | [![合成管网横断面](docs/showcase/underground-pipes.jpg)](docs/showcase/underground-pipes.jpg) |

</details>

## 六幕导览

[启动本地导览](http://127.0.0.1:8080/?tour=1) 后，可在底部选择幕次。全程 164 秒。

| 幕次 | 时段 | 内容 | 直达入口 |
| --- | --- | --- | --- |
| 一 | 00:00–00:16 | 飞越珠江新城，贴近江面 | [天际线](docs/showcase/gif-park-atmosphere.gif) |
| 二 | 00:16–00:58 | 猎德街景对比与雨中跑步 | [烟火街](docs/showcase/gif-street-hero.gif) |
| 三 | 00:58–01:24 | 街区框选、150 米控高与可视域 | [规划分析](docs/showcase/planning-analysis.jpg) |
| 四 | 01:24–01:56 | 中文堂 F1–F8 拆解与四路模拟监控 | [室内监控](docs/showcase/gif-planning-indoor.gif) |
| 五 | 01:56–02:18 | 昼夜卷帘与江面倒影 | [夜景烟花](docs/showcase/gif-night-fireworks.gif) |
| 六 | 02:18–02:44 | 爆管隔离、路面开挖与管线剖切 | [地下管网](docs/showcase/gif-underground-pipes.gif) |

## 快速启动

在仓库根目录任选一种方式启动，使用支持 WebGL2 的浏览器访问。

**Node.js 20.19+（20.x）或 22.12+**

```bash
npm --prefix app ci --ignore-scripts
npm --prefix app run build
node server/index.mjs
```

**Docker Compose**

```bash
docker compose up --build
```

[默认首页](http://127.0.0.1:8080/) · [全自动导览](http://127.0.0.1:8080/?tour=1) · [独立街段](http://127.0.0.1:8080/?nextStreet=1)

## 架构与技术栈

- **数据底库**　Node.js 从本地文件读取建筑、地形和合成管网，用 R-tree 查询空间范围。
- **WebGL2 渲染**　Three.js 加载 3D Tiles，实例化绘制植被，实时计算江面倒影。
- **交互分析**　Vue 3 联动地图和统计面板，支持控高、可视域、楼层拆解与管网剖切。

## 数据来源与许可

**模拟数据声明**　所有监控画面、车流、人流与地下管网均为合成模拟，非真实市政实拍。传感器、示范街和室内场景为合成内容，建筑高度含估算值，不用于施工或调度。

- **地图与建筑**　[© OpenStreetMap contributors](https://www.openstreetmap.org/copyright)、[Overture Maps Foundation](https://docs.overturemaps.org/attribution/)（ODbL 1.0），Shi 等的东亚建筑数据、Wanben Wu 的 CNBH-10 m 和 Zanaga 等的 ESA WorldCover 10 m（CC BY 4.0）。
- **地形与影像**　Copernicus DEM GLO-30 与裁剪调色后的 Sentinel-2 L2A。Contains modified Copernicus Sentinel data (2025).
- **人物与材质**　Microsoft Rocketbox（MIT）、Quaternius UAL1 Standard 动作及近景人车、Poly Haven 材质（CC0 1.0）。
- **公交与大气**　[Bus by Poly by Google, via Poly Pizza](https://poly.pizza/m/4CPpvEmrMoF)（CC BY 3.0，调整车身尺寸、材质与车灯）。Takram three-atmosphere 大气资源 © 2024 Shota Matsuda（MIT）。

原创代码采用 [MIT 许可](LICENSE)。完整署名、改造说明与第三方许可见 [数据与资产来源](data/SOURCES.md)。
