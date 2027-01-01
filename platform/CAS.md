# 数智黄淮校园统一身份认证（CAS）

数智黄淮支持通过校园统一身份认证登录。管理员可为 CAS 启用「首次登录自动开通」，让首次通过认证的师生直接加入指定工作区。电脑和手机浏览器使用同一登录流程。Windows 客户端通过浏览器申请授权，学校只需登记平台的 HTTPS 回调，客户端的本机回环地址由平台检查。

**已有平台邮箱账号的用户，请先用邮箱和密码登录数智黄淮，再到「个人设置 → 我的快捷登录」绑定本人的校园身份。** 平台不会按邮箱自动匹配或合并账号。启用自动开通后，未绑定的用户直接选择校园登录，可能会得到一个独立的新账号。

## 管理员配置

1. **启用前先保留并试用一个能通过邮箱和密码登录的平台管理员账号**，以便校园认证中断时仍能管理平台。
2. 将 `PLATFORM_ORIGIN` 设置为用户实际访问的平台 HTTPS 根地址。确认用户浏览器能访问并信任平台和校园登录站点，平台服务器能连通验票接口并信任其 HTTPS 证书链。在反向代理中关闭登录回调查询串和认证请求体的记录。
3. 进入「个人设置 → 平台登录方式 → 新增登录方式」，选择「校园统一认证（CAS）」，填写标识与显示名。下表使用示例域名，请按校方身份中心提供的实际地址填写。CAS 各端点须为同源 HTTPS 地址，不含查询参数、锚点或账号密码。
4. 请校方登记并确认完整的 `service` 回调规则。以标识 `campus` 为例，实际地址为 `https://portal.example.org/oauth/providers/campus/callback?state=<随机值>`。白名单只允许该来源、路径和一个长度为 43 的 Base64URL 状态值。浏览器返回时应保留原查询参数并追加一次性 `ticket`。
5. 与校方核对验票地址和成功响应，确认 `user` 是每位师生稳定、唯一的字符串。按下节选择是否自动开通，再启用并保存登录方式。更换身份来源或端点时，需使用新的登录方式标识，变更前请先安排已有账号的登录与绑定方式。

| 字段 | 示例 | 说明 |
| --- | --- | --- |
| CAS 登录地址 | `https://sso.example.org/cas/` | 完整入口，平台只追加 `service`。若需要 `/login`，请填写完整路径 |
| 票据校验地址 | `https://sso.example.org/cas/serviceValidate` | 留空时从登录路径去掉末尾的 `/login` 并追加 `/serviceValidate`。也可明确填写 `/cas/p3/serviceValidate` |
| CAS 注销地址 | `https://sso.example.org/cas/logout` | 可选，按学校提供的原路径填写。退出控制台后，用户可另行注销校园单点登录 |

平台按原 `service` 和 `ticket` 发起 GET 验票，只接受成功响应中的 `serviceResponse.authenticationSuccess.user` 字符串。支持 CAS 命名空间 XML 和对应 JSON。校方需确认实际接口及响应格式。校验流程遵循 [Apereo CAS 验票规范](https://apereo.github.io/cas/development/protocol/CAS-Protocol-Specification.html)。平台不跟随验票或公钥请求的重定向。

## 首次登录自动开通

此选项仅适用于 CAS。平台管理员先在「工作区与账号」确认目标工作区，再编辑对应的 CAS 登录方式，勾选「首次登录自动开通」，选择默认工作区，填写初始每人月预算并保存。

**每人月预算须填写整数，最少 1 点，最多 100000000 点。** 例如填 `60`，每位新成员的初始月预算为 60 点。常规预算设置中的 `0` 表示不设限，因此自动开通时填 `0` 会被拒绝。工作区总预算和模型访问权限仍然生效。

| 登录时的情况 | 平台如何处理 |
| --- | --- |
| 校园身份未绑定，自动开通已启用 | 认证成功后创建账号、绑定校园身份，以普通成员身份加入默认工作区，并设置一次初始月预算 |
| 校园身份未绑定，自动开通未启用 | 提示未绑定。使用已有平台账号登录后绑定，或联系管理员 |
| 校园身份已绑定正常账号 | 登录原账号。不会新建账号、重新分配工作区或覆盖现有预算 |
| 管理员已移除成员或调整预算 | 再次登录不会恢复已移除的成员资格，也不会重设预算 |
| 校园身份绑定的平台账号已停用 | 拒绝登录，不能借自动开通重新建号绕过停用 |

新账号使用平台生成的内部登录标识。平台不会分配邮箱或登录密码，用户以后仍从对应的校园登录入口进入。**自动开通时绑定的原始校园身份不可解绑。**

修改默认工作区或初始月预算只影响之后新开通的账号。关闭「首次登录自动开通」后，已绑定用户仍可正常登录。停用整个 CAS 登录方式会使该入口对所有用户失效。

## 登录与验收

1. 启用自动开通后，用未绑定的校园测试身份登录，核对账号、默认工作区、普通成员角色和个人月预算。再用一个已绑定账号登录，确认仍进入原账号。
2. 调整测试成员的预算后重新登录，确认设置保留。移除该测试成员后再次登录，确认不会自动加回。停用测试账号后，应无法通过校园入口登录。
3. 在 Windows 客户端发起浏览器登录。校园认证成功后，仍须核对平台账号并允许本次客户端授权。
4. 退出控制台只结束当前平台会话。选择校园注销链接会影响其他使用单点登录的系统。桌面授权、控制台和校园登录分别管理。当前支持用户主动跳转到 CAS 注销入口，未接入服务端推送的全局单点登出。

授权状态只在发起流程的浏览器中有效，五分钟内限用一次。超时、服务重启、配置修改或登录方式被禁用后，原请求失效。验票失败时先核对完整入口、服务白名单、时间、证书和响应字段，不要提供真实票据或密钥排查。

## 移动应用可选的 JWT 入口

仅当学校或受信的移动签发服务能满足以下约定时，勾选「额外启用移动应用 JWT」。移动应用验证成功后沿用同一 CAS 入口的绑定和首次开通规则。启用自动开通仍需遵守同源请求和一次性随机值约定。仅凭一个公钥地址无法确定第三方移动应用是否支持该流程。暂不满足时可继续使用手机浏览器的 CAS 登录。

- JWT 公钥地址须与 CAS 登录入口同源且使用 HTTPS。填写固定签发方 `iss`、校方为数智黄淮约定的专用受众 `aud` 和稳定标识字段（默认 `sub`）。公钥接口返回 RSA 公钥，至少 2048 位，支持 SPKI PEM、Base64 编码的 SPKI DER，或把上述字符串放在 JSON 的 `publicKey` 字段中。私钥只由受信签发方保存。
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
