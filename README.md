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

上传清晰正面照片后会尝试生成独立眼镜轮廓的 3D 预览，比例待确认。尺寸确认后可重新生成、导出 GLB、保存透明试戴图。网格同拍资料收录在 DW5877，校准记录可人工确认带入标称尺寸。二维码中的 XINADU-2 使用 Realibox 原始分享查看器，原始 GLB 待来源方提供。

照片建模分别保留左右镜片开口。可在「建模」描绘外沿和中梁，按侧照与俯照补左右镜腿走向，并录入实测的镜架厚度、前框弧深和镜腿高度。生成后可用「对照实拍与模型」检查正面、侧面与俯视。DW5877 的「正面 · 同拍网格」可载入该款的描点参考。多视图模型用于外观复核和展示，镜圈截面、鼻托、铰链结构及误差以同款实物测点或工程模型确认。

渲染与发布均可保存到所属门店的同一 SKU 草稿，制作更新保留门店价格、库存和既有发布版本。确认发布后顾客端读取该版本的模型、图片和试戴图。

开发说明见 [本轮开发提示词](docs/本轮开发提示词.md)，逐项验证见 [本轮功能验收](docs/本轮功能验收.md)。

```powershell
node tests/commerce.mjs
node tests/store-sync.mjs
node tests/photo-model.mjs
node tests/lens-contour.mjs
node tests/subject-photo.mjs
node tests/grid-calibration.mjs
node tests/run-browser.mjs fit-browser.mjs customer-browser.mjs store-browser.mjs studio-browser.mjs resource-layer-browser.mjs
node tests/editor-controls-browser.mjs
node tests/run-browser.mjs real-photo-model-browser.mjs
```
