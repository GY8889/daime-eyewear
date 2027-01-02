# 戴么眼镜一期

Windows 项目目录为 `D:\桌面\眼镜一`。中文工作台支持素材、修图、校验、建模、渲染与发布。门店管理支持 SKU、发布、推广奖励和订单。顾客页面支持商品视图、试戴、五图模卡和确认购买。

## 启动

需要 Node.js 24 或更新版本。使用本地图像模型需安装 Python 3.11、NumPy、Pillow。

```powershell
Set-Location -LiteralPath 'D:\桌面\眼镜一'
npm ci
python -m pip install -r requirements.txt
npm run build
npm start
```

从 [首页](http://localhost:8787/) 进入顾客店铺、产品工作台或门店管理。初始示例提供 [总店](http://localhost:8787/shop/main)、[城南门店](http://localhost:8787/shop/branch)、[板材太阳款](http://localhost:8787/p/sun-v1) 和 [金属款](http://localhost:8787/p/metal-v1)。示例门店允许切换角色，付款显示「测试支付」。默认本地数据库为 `data/daimo.sqlite`。上传素材、订单和草稿同属 `data/`，备份时将数据库和对象目录一起迁移。开发可运行 `npm run dev`，Vite 监听 5173，后端监听 8787。

## 本地配置

将 `.env.example` 复制为 `.env` 后填入实际配置。默认使用随项目提供的轻量图像参数模型。配置 PHOTO_AI_MODEL 和 PHOTO_AI_API_KEY 后可切换为视觉服务。视觉服务失败时手动面板与本地统计校正仍可使用。

需要转换 STEP 时执行 `python -m pip install -r requirements-step.txt`，并设置 STEP_CONVERTER=1。转换得到按标准 glTF 米制的预览。工程原件、来源单位和版次保留在素材库。DWG、CDR、FBX 可归档，补交 PNG、PDF 或 GLB 后可网页查看。PDF 支持选页，glTF 主文件可与引用的 .bin 和图片同批选择。

公共部署需要由店方设置 HTTPS、正式角色和商户网关。二维码根据 PUBLIC_BASE_URL 生成。局域网验收可从手机打开同网段 Windows 主机地址，摄像头与系统分享仍取决于浏览器安全上下文和设备。公开部署之前关闭演示登录和测试支付。正式外部渠道和支付网关协议参见 [联调说明](docs/integrations.md)。

## 验收

- [架构与流程](docs/architecture.md)
- [素材来源与测点](docs/sources.md)
- [验收记录](docs/acceptance.md)
- [顾客端验收](docs/customer-qa.md)
- [桌面工作台](docs/screenshots/workbench.png)
- [多图叠放](docs/screenshots/workbench-layers.png)
- [模特出图](docs/screenshots/workbench-portrait.png)
- [门店 SKU](docs/screenshots/store-sku.png)
- [手机门店管理](docs/screenshots/store-polish-mobile.png)
- [手机商品页](docs/screenshots/customer-mobile.png)
- [手机试戴](docs/screenshots/tryon-mobile.png)
- [五图模卡](docs/screenshots/card-mobile.png)
- [付款结果](docs/screenshots/paid-mobile.png)


## 本轮更新

一次上传同款的正面、背面、展开侧面、45° 和俯视原图。主画布默认展示原图，「智能去背」根据原文件自动生成单独的透明结果，也可随时回到原图。在「素材」主画布点击「3D 模型」生成或查看模型。生成的模型可在素材库「3D」中打开，也可在该页对照实拍和导出 GLB。生成前无需去背、描点或填写尺寸。

当前浏览器建模最多分析同款 24 张原图。正面识别双侧镜片和外框，并在高分辨率原图复核轮廓和可辨别的镜框两端。背面可反向配准修正开口。侧面与俯视提供镜腿路径。缺少侧照时，清晰斜视中可稳定辨认的镜腿尾端可配合俯视补估下弯，实际用途与估算状态在结果面板显示。比例预览需实物测点或同款工程模型校验。高级编辑保留人工复核和换件。网格同拍资料收录在 DW5877。XINADU-2 使用 Realibox 原始分享查看器，原始 GLB 待来源方提供。

3D 主画布的「背景」默认根据镜架材质颜色推荐，可选其他预设或透明。渲染页沿用当前款的背景，也可自定义纯色和导出透明 PNG。发布时保存当时使用的颜色，新发布的顾客 3D 页面沿用该纯色。

「素材」页打开或生成 3D 后，主画布自动应用棚拍布光及预览材质。照片重新生成时会优先沿用与当前原图匹配的人工轮廓和镜腿描点。

「素材」页的普通照片也可以从主画布右上方更换纯色、透明或自定义照片背景。换底复用智能去背，可下载合成 PNG，或从「查看原图」恢复原始画面。

渲染与发布均可保存到所属门店的同一 SKU 草稿，制作更新保留门店价格、库存和既有发布版本。确认发布后顾客端读取该版本的模型、图片和试戴图。

已标定方向的商品和工作台生成的商品，试戴优先载入同一发布版本的 GLB。浏览器用面部关键点调整镜架转动，并用面部深度遮挡镜腿。WebGL 或模型不可用时可回退到同一款的透明照片。虚拟试戴支持观察外观，实际鼻托接触、镜腿贴合与验配仍需实物检验。

开发说明见 [本轮开发提示词](docs/本轮开发提示词.md)，逐项验证见 [本轮功能验收](docs/本轮功能验收.md)。

```powershell
node tests/commerce.mjs
node tests/store-sync.mjs
node tests/photo-model.mjs
node tests/photo-view-tracking.mjs
node tests/lens-contour.mjs
node tests/subject-photo.mjs
node tests/grid-calibration.mjs
node tests/run-browser.mjs fit-browser.mjs customer-browser.mjs store-browser.mjs studio-browser.mjs resource-layer-browser.mjs
node tests/editor-controls-browser.mjs
node tests/run-browser.mjs real-photo-model-browser.mjs
node tests/run-browser.mjs frame-variation-browser.mjs
```

框型回归默认使用项目中的实拍和工程渲染。设置 `FRAME_ARCHIVE_DIR` 可加测原归档的儿童运动镜、混合架和金属太阳镜，将各款 `3D效果图` 下的 `1.png` 至 `4.png` 分别命名为 `sport-1.png` 至 `sport-4.png`、`mixed-1.png` 至 `mixed-4.png` 和 `metalsun-1.png` 至 `metalsun-4.png`。测试将对照图、参考比例及识别结果保存到 `docs/frame-variation`。
