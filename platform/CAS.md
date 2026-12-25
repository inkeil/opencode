# 校园统一身份认证

Prism 支持浏览器 CAS 验票。Windows 客户端仍通过浏览器向平台申请授权。学校只需登记平台的 HTTPS 回调，客户端的本机回环地址由平台检查。手机浏览器使用同一流程。

## 管理员配置

1. 将 `PLATFORM_ORIGIN` 设置为用户实际访问的平台 HTTPS 根地址。确认校园浏览器能访问登录入口、平台服务能访问验票接口，并在反向代理中关闭登录回调查询串和认证请求体的记录。
2. 进入「个人设置 → 平台登录方式 → 新增登录方式」，选择 CAS，填写标识与显示名。下表使用示例域名，按身份中心提供的实际地址配置。各项须为同源 HTTPS 地址，不含查询参数、锚点或账号密码。
3. 将界面给出的回调地址交给身份中心登记。以标识 `campus` 为例，实际 `service` 为 `https://portal.example.org/oauth/providers/campus/callback?state=<随机值>`。白名单只允许该来源、路径和一个长度为 43 的 Base64URL 状态值。浏览器返回时应保留原查询参数并追加一次性 `ticket`。
4. 确认验票结果中的 `user` 是稳定且唯一的字符串，启用并保存。更换身份来源或需要改变端点时，使用新标识并重新绑定。保留一个可通过密码登录的平台管理员账号，避免统一认证中断时无法管理。

| 字段 | 示例 | 说明 |
| --- | --- | --- |
| CAS 登录地址 | `https://sso.example.org/cas/` | 完整入口，平台只追加 `service`。若需要 `/login`，请填写完整路径 |
| 票据校验地址 | `https://sso.example.org/cas/serviceValidate` | 留空时从登录路径去掉末尾的 `/login` 并追加 `/serviceValidate`。也可明确填写 `/cas/p3/serviceValidate` |
| CAS 注销地址 | `https://sso.example.org/cas/logout` | 可选，按学校提供的原路径填写。退出控制台后，用户可另行注销校园单点登录 |

平台按原 `service` 和 `ticket` 发起 GET 验票，只接受成功响应中的 `serviceResponse.authenticationSuccess.user` 字符串。支持 CAS 命名空间 XML 和对应 JSON。校方需确认实际接口及响应格式。校验流程遵循 [Apereo CAS 验票规范](https://apereo.github.io/cas/development/protocol/CAS-Protocol-Specification.html)。平台不跟随验票或公钥请求的重定向。

## 用户登录与验收

1. 首次用已有平台账号登录，在「个人设置 → 我的快捷登录」选择绑定。在学校页面核对本人的校园身份，成功后返回设置页。未绑定身份不会自动注册或根据邮箱匹配账号。
2. 退出控制台，在快捷登录区选择学校入口。回到控制台后确认账号和工作区。再试用 Windows 客户端的浏览器登录，学校认证后仍须核对平台账户并允许本次客户端授权。
3. 退出控制台只结束当前平台会话。选择校园注销链接会影响其他使用单点登录的系统。桌面授权、控制台和校园登录分别管理。当前支持用户主动跳转到 CAS 注销入口，未接入服务端推送的全局单点登出。
4. 授权状态只在发起流程的浏览器中有效，五分钟内限用一次。超时、重启、配置修改或被禁用后需重新发起。验票失败时先核对完整入口、服务白名单、时间、证书和响应字段，不要提供真实票据或密钥排查。

## 移动应用可选的 JWT 入口

仅当学校或受信的移动签发服务能满足以下约定时，勾选「额外启用移动应用 JWT」。本节描述 Prism 的接口。仅凭一个公钥地址无法确定第三方移动应用是否支持，尤其要核对随机值的签发方式。暂不满足时可继续使用手机浏览器的 CAS 登录。

- 在同一 HTTPS 登录站点填写 JWT 公钥地址、固定签发方 `iss`、Prism 专用受众 `aud` 和稳定标识字段（默认 `sub`）。公钥接口返回 RSA 公钥，至少 2048 位，支持 SPKI PEM、Base64 编码的 SPKI DER，或把上述字符串放在 JSON 的 `publicKey` 字段中。私钥只由受信签发方保存。
- 使用同一个加载平台网站的浏览器或 WebView。请求为同源 POST，携带平台 Cookie、浏览器生成的 `Origin` 和 `Content-Type: application/json`。应用需要实现获取本次已签名令牌的桥接步骤。桌面客户端和手机浏览器无需调用此入口。
- 签发方只能为已认证的本人签发。使用 RS256，在令牌中写入平台返回的 `nonce`、完全匹配的字符串 `iss` 和 `aud`、以秒表示的整数 `iat` 和 `exp`，有效期不超过 300 秒。若含 `nbf`，当前时间必须达到该值。稳定标识的字符串必须与同一用户的 PC 验票 `user` 完全相同，包括前导零。校验策略参考 [JWT 安全实践 RFC 8725](https://www.rfc-editor.org/rfc/rfc8725.html)。
- 令牌只放入提交请求的正文。不要放在地址栏、前端持久存储或日志中。以下函数运行在平台同源页面，`requestSignedJwt` 由移动应用提供。绑定已有登录账号时将 `mode` 改为 `bind`。

```js
async function mobileLogin(requestSignedJwt, mode = "login") {
  async function post(path, body) {
    const url = new URL(path, location.origin)
    if (url.origin !== location.origin) throw Error("需要同源接口")
    const response = await fetch(url, {
      method: "POST",
      credentials: "same-origin",
      redirect: "error",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
    if (!response.ok) throw Error("请重新发起认证")
    return response.json()
  }

  const { nonce, callback } = await post("/api/experimental/console/action", {
    action: "发起快捷登录",
    id: "campus",
    mode,
    mobile: true,
  })
  const jwt = await requestSignedJwt(nonce)
  const result = await post(callback, { nonce, jwt })
  if (new URL(result.location).origin !== location.origin) throw Error("无效的返回地址")
  location.assign(result.location)
}
```

平台返回的 `callback` 形如 `https://portal.example.org/oauth/providers/campus/mobile`，同时设置短时 HttpOnly Cookie。验证请求必须带回该 Cookie。返回 JSON 中的 `status` 表示登录成功 `login`、绑定成功 `bound`、未绑定 `unbound`、身份冲突 `conflict` 或验证失败 `failed`。仅 `login` 会签发新的平台会话。返回地址可显示后续提示。
