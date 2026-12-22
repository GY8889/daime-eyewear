# 戴么眼镜

产品工作台提供素材录入、修图、尺寸校验、建模、渲染及发布。多级门店提供 SKU、发布记录、推广奖励和订单管理。顾客端提供商品查看、3D、试戴和五图模卡。

需要 Node.js 24 或更新版本。图像自动处理依赖 Python 3.11、NumPy 和 Pillow。

```sh
npm ci
python -m pip install -r requirements.txt
npm run build
npm start
```

本机默认访问 http://localhost:8787/。开发时可运行 `npm run dev`。按 `.env.example` 配置本地环境。

云端部署设置 `NODE_ENV=production`、`DEMO_MODE=0`、`ADMIN_PASSWORD` 和 `PUBLIC_BASE_URL`。使用持久目录保存 `DATA_DIR` 中的数据库和上传素材。支付和外部渠道按实际商户授权配置。

GitHub Pages 使用 `gh-pages` 分支作为分享入口，应用和数据库运行在云端。生产密码、分享令牌和上传数据通过私有配置管理。
