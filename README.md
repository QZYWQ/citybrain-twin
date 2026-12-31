<p align="center">
  <img src="assets/readme/hero.svg" width="100%" alt="CityBrain Twin — 广州珠江两岸地上地下一体数字孪生：天际线、烟花倒影与地下六类管网剖面">
</p>

<p align="center">
  在浏览器里飞越珠江新城，走入蓝调时刻的猎德烟火街，再切开校园路面查看六类合成市政管网如何交错。
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Three.js-r187-0E7490?style=flat-square" alt="Three.js r187">
  <img src="https://img.shields.io/badge/Vue-3-0F766E?style=flat-square" alt="Vue 3">
  <img src="https://img.shields.io/badge/WebGL2-60_FPS-BE185D?style=flat-square" alt="WebGL2 60 FPS">
  <img src="https://img.shields.io/badge/Node.js-20.19%2B-1D4ED8?style=flat-square" alt="Node.js 20.19+">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-334155?style=flat-square" alt="代码许可 MIT"></a>
</p>

<p align="center">
  <a href="#实机特色动效影院">实机特色动效</a> ·
  <a href="#164-秒六幕沉浸动线">六幕动线</a> ·
  <a href="#地上地下一体技术架构">技术架构</a> ·
  <a href="#快速启动">快速启动</a> ·
  <a href="#数据与第三方许可">数据与许可</a>
</p>

<p align="center">
  <img src="docs/showcase/reel-hero.gif" width="100%" alt="CityBrain Twin 旗舰混剪实机演示：串联珠江天际线、猎德烟火街、规划控高、室内拆解、夜景烟花与地下管网开挖">
</p>

<p align="center">
  <a href="https://github.com/QZYWQ/citybrain-twin/releases/tag/v1.0.0-showcase"><strong>▶ 观看完整 1080p 高清演示视频（GitHub Release · v1.0.0-showcase）</strong></a>
</p>

<p align="center">
  <img src="assets/readme/metrics-strip.svg" width="100%" alt="工程规模与实时性能：21,525 栋 3D Tiles 建筑、112,797 棵实例化植被、33,306 段合成管网、60 FPS WebGL2 实测、0 外部数据库">
</p>

---

## 实机特色动效影院

### 珠江昼夜卷帘 · 烟花与实时江面镜面反射

<p align="center">
  <img src="docs/showcase/gif-night-fireworks.gif" width="100%" alt="珠江昼夜卷帘与节庆烟花实机录屏：广州塔、东西塔、海心沙风帆与猎德大桥亮灯，20 组节庆烟花实时映入珠江镜面水体">
</p>

拖动昼夜卷帘即可在昼间程序云层与珠江夜景之间平滑过渡；广州塔灯光秀、猎德大桥贝壳主塔与多色节庆烟花同步映射至实时镜面水体。

### 四大核心交互场景实录

| 猎德烟火街 · 蓝调落花与 UAL1 走跑 | 二沙岛滨江 · 风动花境与程序云层 |
| --- | --- |
| <img src="docs/showcase/gif-street-hero.gif" width="100%" alt="猎德西浦大街蓝调时刻：暖色灯串亮起、落花飘落，UAL1 骨骼角色沿粤式骑楼街景自由走跑"> | <img src="docs/showcase/gif-park-atmosphere.gif" width="100%" alt="二沙岛滨江公园：红花羊蹄甲与大王椰子随风摆动，昼间程序云层与远景天际线平滑联动"> |
| 暖色灯串、落花粒子与粤式铺面同屏呈现，第三人称主角支持步行与跑步无缝切换。 | 112,797 棵实例化植被随风摆动，叠加基于物理的昼间大气散射与动态程序云层。 |

| 规划控高可视域 · 中文堂 F1–F8 拆解与模拟监控 | 地下管网 · DN200 爆管关阀与 36×24 m 开挖断面 |
| --- | --- |
| <img src="docs/showcase/gif-planning-indoor.gif" width="100%" alt="珠江新城 150 m 控高分析、三维可视域辨识与中文堂 F1–F8 逐层拆解及四路实时模拟监控墙"> | <img src="docs/showcase/gif-underground-pipes.gif" width="100%" alt="中山大学南校园 DN200 爆管拓扑追踪、需关闭阀门定位与 36×24 m 路面开挖六类管网横断面"> |
| 拖动 150 m 控高面标红超限体量、计算三维可视域，逐层拆看中文堂 F1–F8 与四路同景模拟监控墙（模拟 · 非实拍）。 | 选中 DN200 管段模拟爆管并追踪上游关阀范围，拉出 36×24 m 基坑断面按实尺读出埋深与净距。 |

<details>
<summary><strong>展开查看 6 张高清静态实机截图对照</strong></summary>

<br>

| 珠江新城昼间天际线与程序云层 | 珠江夜景灯光秀与烟花倒影 |
| --- | --- |
| [![日间程序云层下，广州塔与东西塔隔江相望，海心桥、海心沙风帆和猎德大桥沿江展开](docs/showcase/skyline-hero.jpg)](docs/showcase/skyline-hero.jpg) | [![广州塔与猎德大桥亮灯，模拟烟花映入珠江](docs/showcase/night-fireworks.jpg)](docs/showcase/night-fireworks.jpg) |

| 二沙岛滨江公园 · 沿花境步行 | 猎德西浦大街 · 蓝调时刻合成街景 |
| --- | --- |
| [![红花羊蹄甲与椰树下的第三人称漫步](docs/showcase/ersha-park.jpg)](docs/showcase/ersha-park.jpg) | [![灯串亮起，主角跑过粤式铺面](docs/showcase/street-commerce.jpg)](docs/showcase/street-commerce.jpg) |

| 珠江新城 · 150 m 控高分析 | 中山大学南校园 · 路面开挖与合成管线横断面 |
| --- | --- |
| [![蓝色控高面以上的建筑体量标红](docs/showcase/planning-analysis.jpg)](docs/showcase/planning-analysis.jpg) | [![开挖断面显示管径、埋深及管线之间的净距](docs/showcase/underground-pipes.jpg)](docs/showcase/underground-pipes.jpg) |

</details>

---

## 164 秒六幕沉浸动线

<p align="center">
  <img src="assets/readme/tour.svg" width="100%" alt="164 秒六幕沉浸演示动线：00:00 天际线、00:16 烟火街、00:58 规划分析、01:24 室内监控、01:56 夜景烟花、02:18 地下管网">
</p>

- **沿江漫游**：在昼夜卷帘下飞越珠江新城与二沙岛，切入猎德西浦大街跟随主角走跑切换。
- **规划分析**：框选街区查看体量统计，调节 150 m 控高面高亮超限建筑，设定观察点实时计算三维可视域。
- **楼内与街头**：逐层拆解中文堂 F1–F8 查看大堂与办公空间；四路监控墙由同一三维场景实时渲染，均为**模拟 · 非实拍**。
- **地下管网**：点选管段触发 DN200 爆管仿真并标出必关阀门与受影响建筑；拉出基坑或画断面线对比六类管线埋深与净距。

---

## 地上地下一体技术架构

<p align="center">
  <img src="assets/readme/architecture.svg" width="100%" alt="CityBrain Twin 地上地下一体技术架构：开放地理数据层、WebGL2 实时渲染引擎与规划拆解开挖交互层">
</p>

- **全量离线静态驱动**：21,525 栋 3D Tiles 建筑、112,797 棵植被分布与 33,306 段合成管网均随仓库提供，无需外部数据库或在线瓦片即可本地 60 FPS 运行。
- **物理大气与镜面水体**：结合 Takram 预计算大气散射、昼间程序云层与实时珠江镜面反射，平滑串联日照、蓝调与夜景烟花。
- **游戏级人车与剖面交互**：集成 Rocketbox / Quaternius UAL1 骨骼状态机，并在同一场景坐标系内贯通地表规划分析、楼层剖切与地下管网拓扑开挖。

---

## 快速启动

环境要求：Node.js `20.19+`（20.x）或 `22.12+`，浏览器需支持 **WebGL 2**。运行数据随仓库分发，安装依赖后可离线构建和浏览。

```bash
git clone https://github.com/QZYWQ/citybrain-twin.git
cd citybrain-twin
npm --prefix app ci --ignore-scripts && npm --prefix app run build
./start.sh
```

Windows 解压 ZIP 后在项目根目录依次执行上述两条 `npm` 命令，再用 `node server/index.mjs` 启动；使用 Docker 时，在根目录执行 `docker compose up --build` 即可。

| 本地入口 | 体验内容 |
| --- | --- |
| [六幕导览](http://127.0.0.1:8080/?tour=1) | 164 秒完整走完地上与地下；支持跳章、暂停，按 `Esc` 返回驾驶舱 |
| [自由漫游](http://127.0.0.1:8080/) | 默认不加载猎德街段；自由调节时间、天气与卷帘，按 `H` 隐藏界面 |
| [猎德街段](http://127.0.0.1:8080/?nextStreet=1) | 启动时直接加载猎德商业示范街铺装、骑楼铺面与街边设施 |

---

## 数据与第三方许可

- **原创代码许可**：本项目原创代码采用 [MIT](LICENSE)。
- **模拟与展示声明**：地下管网、传感器点位与商业示范街为**合成数据**，车辆、行人与监控画面均为**实时模拟 · 非实拍**；建筑高度含模型估算值，场景仅供展示与分析演练，请勿用于工程施工或调度。
- **地理与三维资产署名**：
  - 地表与建筑：[© OpenStreetMap contributors](https://www.openstreetmap.org/copyright) 与 Overture Maps（ODbL 1.0）；Copernicus DEM 与 Sentinel-2；ESA WorldCover 10 m 与 CNBH-10 m（CC BY 4.0）。
  - 人物与材质：主角采用 Microsoft Rocketbox（MIT）和 Quaternius UAL1 Standard（CC0 1.0）；近景人车与材质来自 Quaternius 与 Poly Haven（CC0 1.0）；改编公交为 [Bus by Poly by Google, via Poly Pizza](https://poly.pizza/m/4CPpvEmrMoF)（CC BY 3.0）；大气预计算资源来自 Takram `three-atmosphere`（MIT）。
- 完整来源、裁剪改造记录及第三方许可正文见 [数据与资产署名](data/SOURCES.md)。
