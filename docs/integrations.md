# 渠道、二维码与付款联调

## 实际环境

| 依赖 | 环境和实测结果 | 下一项验收 |
| --- | --- | --- |
| 独立站 | 本地 API 实测固化商品、QR PNG、ZIP、版本隔离和撤回 | 配置门店可达的公开 HTTPS 域名，用另一部手机及微信扫码 |
| 淘宝天猫 | 本地任务显示缺少授权。开放平台入口的一跳重定向至 HTTP，HTTPS 客户端拒绝跟随 | 商户开放平台应用授权、品类资质及真实平台回执 |
| 京东 | 开放平台入口 HTTP 200。本地任务显示缺少授权 | 商户开放平台应用授权、品类资质及真实平台回执 |
| 拼多多 | 开放平台入口 HTTP 200。本地任务显示缺少授权 | 商户开放平台应用授权、品类资质及真实平台回执 |
| 抖音 | 抖店开放平台入口 HTTP 200。本地任务显示缺少授权 | 商户开放平台应用授权、品类资质及真实平台回执 |
| 微信支付 | 商户平台入口 HTTP 200。测试订单由本应用 HMAC 回调结算 | 商户开通支付，经商户网关对接实际付款、异步回执及退款 |
| 相机和分享 | 支持浏览器能力检测。系统分享操作、保存、设备报告和奖励分别留存 | 真机微信容器对相机、分享、保存及重定向逐一实测 |

开放平台入口。[淘宝开放平台](https://open.taobao.com) · [京东开放平台](https://open.jd.com) · [拼多多开放平台](https://open.pinduoduo.com) · [抖店开放平台](https://op.jinritemai.com) · [微信商户平台](https://pay.weixin.qq.com)

## 照片建模与试戴服务调研

- Jeeliz 新版可根据商品页照片制作试戴模型并提供网站集成代码。旧版 Widget 支持试戴已有模型。公开资料未确认新版独立 GLB 交付、生成 API 和尺寸误差。 [Jeeliz](https://jeeliz.com/) · [Widget 文档](https://github.com/jeeliz/jeelizGlassesVTOWidget)
- My LooC 的消费端主要用于试戴镜架库。其开发商另提供从商品图片、实镜架或工程文件制作试戴资产的商用服务，公开页面未提供模型生成接口、交付格式和量测验收。 [My LooC App](https://apps.apple.com/cn/app/my-looc-virtual-try-on/id1463380262) · [LooC 商用服务](https://www.looc.io/en/web-try-on/)
- Solos VTO 的历史资料介绍了前后相机试戴及分享。旧应用商店链接已无法打开，未确认建模接口。 [历史应用资料](https://apkpure.net/solos-vto-tryon-glasses/hk.com.solos.vto)
- COLMAP 一类摄影测量依赖重叠视图、视差及匹配特征。转台的固定背景可用掩码排除。Apple Object Capture 提醒细薄、高反光和透明物体难以重建，并建议漫射光及较高的相邻照片重合。照片链路使用现有工作台内的分视角轮廓和镜腿证据，确切毫米尺寸用同平面比例尺或实测复核。 [COLMAP](https://colmap.github.io/tutorial.html) · [COLMAP 遮罩](https://colmap.github.io/faq.html#mask-image-regions) · [Apple Object Capture](https://developer.apple.com/documentation/realitykit/capturing-photographs-for-realitykit-object-capture)

## 独立站与二维码

设定 PUBLIC_BASE_URL 为顾客实际可访问的公开 HTTPS 站点。启用 HTTPS 反向代理后按实际拓扑配置 TRUST_PROXY。商品版本一经确认即固化商品资料。顾客详情实时读取该门店 SKU 的可售库存。展示链接、二维码和商品包均由实际发布版本派生。

## 门店与角色配置

生产运行设置 DEMO_MODE=0，并为每个账号使用独立密码。总店账号为 admin-main，密码由 ADMIN_PASSWORD 提供。门店配置按上级在前的顺序设置 STORES_JSON。在 OPERATOR_ACCOUNTS_JSON 设定 id、label、role、storeId、passwordEnv。passwordEnv 为独立密码环境变量的名称。role 支持 admin、staff 和 promoter。门店管理员编辑并发布本店 SKU，门店人员能保存草稿和选品，推广员登录后查看所关联推广码及归因记录。通过「推广与奖励」创建推广员时可关联本店的推广员账号。

    STORES_JSON=[{"id":"branch","name":"戴么眼镜 · 城南门店","parent":"main"}]
    OPERATOR_ACCOUNTS_JSON=[{"id":"staff-branch","label":"城南门店人员","role":"staff","storeId":"branch","passwordEnv":"BRANCH_STAFF_PASSWORD"}]

## 商户授权发布网关

外部渠道需要商户部署授权网关。网关实现平台正式登录及商户 OAuth 授权、令牌刷新、平台签名、图片或视频平台上传、商品资质校验、官方发布接口及回执验证。应用内的环境、状态、重试和物料包共用同一确认版本。应用自动化验收覆盖缺授权、幂等与重试。网关及平台 API 待商户联调。

各店独立设置 CHANNEL_{门店 ID 大写}_{TAOBAO/JD/PDD/DOUYIN}_{GATEWAY/TOKEN/ENVIRONMENT}。例如 CHANNEL_BRANCH_JD_GATEWAY。总店可使用不含门店前缀的 CHANNEL_JD_GATEWAY。GATEWAY 要求 HTTPS，TOKEN 为网关凭证，ENVIRONMENT 为 sandbox 或 production。渠道字段在 SKU 的「发布渠道和商品资质」填写。

| 平台 | 当前应用预校验字段 |
| --- | --- |
| 淘宝天猫、京东、抖音 | 类目编号 categoryId、品牌编号 brandId、资质编号 qualificationId |
| 拼多多 | 类目编号 categoryId、商品类型 goodsType、资质编号 qualificationId |

应用请求以同一任务 ID 作为 Idempotency-Key，并发送 Authorization Bearer 凭证。JSON 包含 channel、storeId、versionId、sku、fields、environment。网关应按相同任务 ID 处理重试。在确认官方回执后返回 {"status":"published","remoteId":"平台回执中的商品编号","environment":"sandbox"}，生产联调用 production。返回 401 或 403 将显示缺少授权。缺资质可返回 {"status":"missing_qualification"}。实际还有平台和各类目专属字段，由商户网关完成校验及映射。

## 支付回调

在 DEMO_MODE=1 下使用 PAYMENT_MODE=test 跑通数据。调用测试支付时，应用生成本地签名回执。正式联调使用 PAYMENT_MODE=gateway、PAYMENT_GATEWAY、PAYMENT_GATEWAY_TOKEN 和 PAYMENT_CALLBACK_SECRET。商户网关处理用户向平台支付、平台回调签名核验以及结果查询。正式订单超时后若出现平台晚支付，网关需按商户规则进行对账及退款。

支付网关接收应用的商户鉴权 HTTPS POST，JSON 包含 orderId、整数分 amount 和 currency: CNY。请求头 Idempotency-Key 为订单号。网关返回 HTTPS paymentUrl，客户完成支付后由网关发回已核验的结果。

回执 URL 为 POST /api/payment/callback。JSON 含 id、orderId、amount、result 和 Unix 毫秒 timestamp。amount 用整数分，result 用 success 或 failure。X-Payment-Signature 为 PAYMENT_CALLBACK_SECRET 对 JSON.stringify([id, orderId, amount, result, timestamp]) 计算的 HMAC-SHA256 小写十六进制值。服务端校验 5 分钟时间窗、签名、订单金额、库存和回调幂等。顾客可主动刷新订单读取服务端结果。可选 PAYMENT_QUERY_GATEWAY 接收与付款请求同字段的 HTTPS POST，处理中返回 {"status":"pending"}，有已核验结果时返回 {"event":{…},"signature":"HMAC"}。查询回执与异步回调共用校验及幂等。

## 重现本地验收

在项目根目录执行下列命令。使用隔离的临时 SQLite，并在完成后自动清理。

    node tests/commerce.mjs

覆盖真实 GLB 响应、二维码与 ZIP、上下级目录与权限、SKU 固化发布及撤回、外部渠道状态与重试、素材访问权限、推广奖励去重、付款失败、金额与签名拒绝、重复回执、并发库存、超时与取消。
