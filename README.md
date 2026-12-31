<p align="center">
  <img src="assets/readme/hero.svg" width="100%" alt="CityBrain Twin，广州珠江两岸的地上地下一体数字孪生">
</p>

在浏览器里飞越珠江新城，沿猎德街边漫步，再切开校园路面，查看六类合成管线如何交错。

![Three.js r187](https://img.shields.io/badge/Three.js-r187-126861) ![Vue 3](https://img.shields.io/badge/Vue-3-126861) ![Node.js 20.19+](https://img.shields.io/badge/Node.js-20.19%2B-126861) [![代码许可 MIT](https://img.shields.io/badge/License-MIT-164562)](LICENSE)

## 珠江两岸 · 实机画廊

[![日间程序云层下，广州塔与东西塔隔江相望，海心桥、海心沙风帆和猎德大桥沿江展开](docs/showcase/skyline-hero.jpg)](docs/showcase/skyline-hero.jpg)

| 二沙岛滨江公园 · 沿花境步行 | 猎德西浦大街 · 蓝调时刻的合成街景 |
| --- | --- |
| [![红花羊蹄甲与椰树下的第三人称漫步](docs/showcase/ersha-park.jpg)](docs/showcase/ersha-park.jpg) | [![灯串亮起，主角跑过粤式铺面](docs/showcase/street-commerce.jpg)](docs/showcase/street-commerce.jpg) |

[![广州塔与猎德大桥亮灯，模拟烟花映入珠江](docs/showcase/night-fireworks.jpg)](docs/showcase/night-fireworks.jpg)

| 珠江新城 · 150 m 控高分析 | 中山大学南校园 · 路面开挖与合成管线横断面 |
| --- | --- |
| [![蓝色控高面以上的建筑体量标红](docs/showcase/planning-analysis.jpg)](docs/showcase/planning-analysis.jpg) | [![开挖断面显示管径、埋深及管线之间的净距](docs/showcase/underground-pipes.jpg)](docs/showcase/underground-pipes.jpg) |

## 快速启动

使用 Node.js 20.19 以上的 20.x 或 22.12 及以上版本，浏览器需支持 WebGL 2。运行数据随仓库提供，安装依赖后可离线构建和浏览。

```bash
git clone https://github.com/QZYWQ/citybrain-twin.git
cd citybrain-twin
npm --prefix app ci --ignore-scripts && npm --prefix app run build
./start.sh
```

Windows 可解压 ZIP 后在项目根目录依次执行两条 npm 命令，再用 `node server/index.mjs` 启动。使用 Docker 时，在项目根目录执行 `docker compose up --build` 即可。

| 本地入口 | 可以做什么 |
| --- | --- |
| [六幕导览](http://127.0.0.1:8080/?tour=1) | 164 秒走完地上与地下。可跳章、暂停，按 Esc 返回驾驶舱 |
| [自由漫游](http://127.0.0.1:8080/) | 默认不加载猎德街段。调整时间与天气，按 H 隐藏界面 |
| [猎德街段](http://127.0.0.1:8080/?nextStreet=1) | 启动时加载街道铺装、店铺和街边设施 |

## 从城市到管线

<img src="assets/readme/tour.svg" width="100%" alt="六幕起点依次为天际线 00:00、烟火街 00:16、规划分析 00:58、室内监控 01:24、夜景烟花 01:56、地下管网 02:18">

- **沿江漫游**　用卷帘对比珠江昼夜或猎德街景，跟随角色从步行切换到跑步。
- **规划分析**　框选街区查看统计，调整控高面定位超限体量，设置观察点辨认可见区与遮挡区。
- **楼内与街头**　逐层拆看中文堂 F1–F8，进入大堂与办公层。四路监控墙由同一场景实时渲染，均为**模拟 · 非实拍**。
- **地下管网**　选择管段模拟爆管，追踪需关闭的阀门和受影响建筑。拖出基坑或画一条断面线，按真实比例比较埋深和净距。

## 数据与许可

项目原创代码采用 [MIT](LICENSE)。地下管网、传感器点位和商业示范街为合成数据，车辆、行人和监控画面为模拟。建筑高度含模型估算值，场景仅供展示与分析演练。

地表使用 [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright) 与 Overture Maps（ODbL 1.0）、Copernicus DEM 与 Sentinel-2、ESA WorldCover 与 CNBH-10 m（CC BY 4.0）。主角采用 Microsoft Rocketbox（MIT）和 Quaternius UAL1 Standard（CC0 1.0）。近景人车与材质来自 Quaternius 和 Poly Haven（CC0 1.0）。改编公交为 [Bus by Poly by Google, via Poly Pizza](https://poly.pizza/m/4CPpvEmrMoF)（CC BY 3.0）。

完整来源、改动及第三方许可见[数据与资产署名](data/SOURCES.md)。
