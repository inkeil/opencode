import { useEffect, useState } from "react"
import { Plus, ExternalLink } from "lucide-react"
import { defaultBrand, useBrand } from "./Brand"
import { useConsole } from "./context"
import { startLogin } from "./QuickLogin"
import { Badge, Button, CopyValue, Field, Modal, Notice, Panel } from "./ui"

const idPattern = "[a-z][a-z0-9\\-]{0,39}"
const endpoints = [
  ["authorizeUrl", "授权地址"],
  ["tokenUrl", "令牌地址"],
  ["userUrl", "用户信息地址"],
]

function CasFields({ provider, editing, spaces }) {
  const [mobile, setMobile] = useState(!!provider.publicKeyUrl)
  const [autoRegister, setAutoRegister] = useState(provider.autoRegister ?? false)
  const active = spaces.filter((space) => space.status === "正常")
  const urls = [
    ["authorizeUrl", "CAS 登录地址", "填写认证中心提供的完整入口。"],
    ["validateUrl", "票据校验地址", "可选。默认根据登录入口推导 serviceValidate，可指定 p3/serviceValidate。"],
    ["logoutUrl", "CAS 注销地址", "可选。退出控制台后可选择同时注销校园账号。"],
  ]
  if (mobile) urls.push(["publicKeyUrl", "JWT 公钥地址", "填写公钥接口的地址，不要粘贴令牌或私钥。"])
  return (
    <>
      <Notice>
        请将上方回调地址登记为 CAS 服务，允许动态 state 参数。登录、校验及注销等地址应使用同一个 HTTPS 站点。
      </Notice>
      <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-3.5">
        <label className="flex items-center gap-2 font-medium">
          <input
            type="checkbox"
            name="autoRegister"
            checked={autoRegister}
            onChange={(e) => setAutoRegister(e.target.checked)}
          />
          首次登录自动开通
        </label>
        <p className="text-[13px] leading-relaxed text-slate-600">
          开启后，新用户通过校园认证即可开通账号，以成员身份加入默认工作区。工作区和预算设置只对新账号生效。
          已有账号请先用邮箱登录，再到「个人设置」绑定校园身份，避免重复开通。
        </p>
        {autoRegister && (
          <div className="grid items-start gap-3 sm:grid-cols-2">
            <Field label="默认工作区">
              <select
                name="defaultSpace"
                defaultValue={active.some((space) => space.id === provider.defaultSpace) ? provider.defaultSpace : ""}
                required
              >
                <option value="" disabled>
                  请选择工作区
                </option>
                {active.map((space) => (
                  <option key={space.id} value={space.id}>
                    {space.name} · #{space.id}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="个人初始月预算（点）" hint="填写 1 到 100000000 之间的整数。">
              <input
                name="initialBudget"
                type="number"
                inputMode="numeric"
                required
                min={1}
                max={100000000}
                step={1}
                defaultValue={provider.initialBudget || 1000}
              />
            </Field>
            <p className="text-xs leading-relaxed text-slate-600 sm:col-span-2">
              月预算仅限制平台共享模型，客户端个人模型不扣此额度。
            </p>
            {!active.length && (
              <Notice tone="amber" className="sm:col-span-2">
                暂无可选工作区。请先在「工作区与账号」创建或恢复工作区，再开启自动开通。
              </Notice>
            )}
          </div>
        )}
      </div>
      <label className="flex items-center gap-2 text-[13px]">
        <input type="checkbox" checked={mobile} disabled={editing} onChange={(e) => setMobile(e.target.checked)} />
        额外启用移动应用 JWT（手机浏览器登录无需勾选）
      </label>
      <div className="grid items-start gap-3 sm:grid-cols-2">
        {urls.map(([key, label, hint]) => (
          <Field key={key} label={label} hint={hint}>
            <input
              name={key}
              type="url"
              defaultValue={provider[key]}
              placeholder="https://"
              required={key === "authorizeUrl" || key === "publicKeyUrl"}
              readOnly={editing}
              maxLength={2048}
              pattern="https://[^?#]+"
            />
          </Field>
        ))}
        {mobile && (
          <>
            <Field label="签发方（iss）">
              <input name="issuer" defaultValue={provider.issuer} required readOnly={editing} maxLength={512} />
            </Field>
            <Field label="受众（aud）">
              <input name="audience" defaultValue={provider.audience} required readOnly={editing} maxLength={512} />
            </Field>
            <Field className="sm:col-span-2" label="用户标识字段" hint="字段的值须与 CAS 票据返回的 user 一致。">
              <input
                name="subjectField"
                defaultValue={provider.subjectField || "sub"}
                required
                readOnly={editing}
                maxLength={64}
                pattern="[A-Za-z_][A-Za-z0-9_\-]*"
              />
            </Field>
            <Notice tone="amber" className="sm:col-span-2">
              与认证中心确认支持 RS256、指定受众和一次性 nonce 后再启用。令牌有效期最长为 5 分钟。
            </Notice>
          </>
        )}
      </div>
    </>
  )
}

function Editor({ provider, spaces, callbackBase, onClose, onSave, busy }) {
  const { brand } = useBrand()
  const editing = !!provider.id
  const [type, setType] = useState(provider.type || "github")
  const [id, setId] = useState(provider.id || "github")
  const [name, setName] = useState(provider.name || "GitHub")
  const [error, setError] = useState("")
  function changeType(value) {
    setType(value)
    setId(value === "github" ? "github" : value === "cas" ? "cas" : "")
    const school = brand.name === defaultBrand.name ? "黄淮学院" : "校园"
    setName(value === "github" ? "GitHub" : value === "cas" ? school + "统一身份认证" : "")
  }
  async function submit(e) {
    e.preventDefault()
    const data = Object.fromEntries(new FormData(e.currentTarget))
    if (type === "cas") {
      data.autoRegister = !!data.autoRegister
      data.defaultSpace = Number(data.defaultSpace ?? 0)
      data.initialBudget = Number(data.initialBudget ?? 1000)
    }
    setError("")
    try {
      await onSave({ ...data, type, id, name: name.trim(), editing, enabled: !!data.enabled })
    } catch (err) {
      setError(err.message)
    }
  }
  return (
    <Modal
      wide
      title={editing ? "编辑登录方式" : "新增登录方式"}
      description={
        editing
          ? "如需修改应用标识、端点或账号标识字段，请新增登录方式。"
          : "请先把回调地址登记到认证平台，再填写对应配置。"
      }
      onClose={onClose}
    >
      <form onSubmit={submit} className="space-y-3">
        <div className="grid items-start gap-3 sm:grid-cols-3">
          <Field label="类型">
            <select value={type} disabled={editing} onChange={(e) => changeType(e.target.value)}>
              <option value="github">GitHub</option>
              <option value="oauth2">通用 OAuth 2.0</option>
              <option value="cas">校园统一认证（CAS）</option>
            </select>
          </Field>
          <Field label="标识" hint="小写字母开头，可含数字和短横线">
            <input
              value={id}
              onChange={(e) => setId(e.target.value)}
              required
              readOnly={editing}
              maxLength={40}
              pattern={idPattern}
            />
          </Field>
          <Field label="显示名称">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              maxLength={50}
              placeholder="例如企业账号"
            />
          </Field>
        </div>
        <div>
          <p className="mb-1.5 text-[13px] font-medium text-slate-700">回调地址</p>
          {new RegExp("^" + idPattern + "$").test(id) ? (
            <CopyValue value={callbackBase + id + "/callback"} />
          ) : (
            <p className="text-[13px] text-slate-500">填写有效的标识后显示回调地址</p>
          )}
        </div>
        {type === "cas" ? (
          <CasFields provider={provider} editing={editing} spaces={spaces} />
        ) : (
          <div key={type} className="grid gap-3 sm:grid-cols-2">
            <Field label="Client ID">
              <input
                name="clientId"
                defaultValue={provider.clientId}
                autoComplete="off"
                required
                readOnly={editing}
                maxLength={255}
                pattern="[!-~]+"
              />
            </Field>
            <Field label="Client Secret">
              <input
                name="clientSecret"
                type="password"
                autoComplete="new-password"
                maxLength={4096}
                pattern="[!-~]+"
                placeholder={provider.configured ? "留空保留现有密钥" : "请输入应用密钥"}
                required={!provider.configured}
              />
            </Field>
          </div>
        )}
        {type === "oauth2" && (
          <>
            <Notice>
              授权平台需支持 PKCE S256、表单提交密钥（client_secret_post）和 Bearer
              令牌读取用户信息。请填写无查询参数和片段的 HTTPS 地址。
            </Notice>
            <div className="grid gap-3 sm:grid-cols-2">
              {endpoints.map(([key, label]) => (
                <Field key={key} label={label} className={key === "userUrl" ? "sm:col-span-2" : ""}>
                  <input
                    name={key}
                    type="url"
                    defaultValue={provider[key]}
                    placeholder="https://"
                    required
                    readOnly={editing}
                    maxLength={2048}
                    pattern="https://[^?#]+"
                  />
                </Field>
              ))}
              <Field label="授权范围（Scope）" hint="多个范围请用空格分隔">
                <input name="scope" defaultValue={provider.scope} maxLength={500} />
              </Field>
              <Field label="用户唯一标识字段" hint="使用稳定的用户 ID，不能用邮箱、姓名或登录名">
                <input
                  name="subjectField"
                  defaultValue={provider.subjectField || "sub"}
                  required
                  readOnly={editing}
                  maxLength={64}
                  pattern="[A-Za-z_][A-Za-z0-9_\-]*"
                />
              </Field>
            </div>
          </>
        )}
        <label className="inline-flex items-center gap-2 text-[13px]">
          <input type="checkbox" name="enabled" defaultChecked={provider.enabled ?? true} />
          启用后在登录页显示
        </label>
        <div className="modal-actions sticky -bottom-5 -mb-5 bg-white pb-5 sm:-bottom-6 sm:-mb-6 sm:pb-6">
          {error && (
            <Notice tone="red" className="w-full">
              {error}
            </Notice>
          )}
          <Button variant="secondary" disabled={busy} onClick={onClose}>
            取消
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? "正在保存" : "保存"}
          </Button>
        </div>
      </form>
    </Modal>
  )
}

export default function LoginMethods() {
  const { s, call, confirm, toast, busy } = useConsole()
  const [data, setData] = useState(null)
  const [draft, setDraft] = useState(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState("")
  const disabled = pending || busy
  async function load() {
    setError("")
    try {
      setData(await call("登录方式"))
    } catch (err) {
      setError(err.message)
    }
  }
  useEffect(() => {
    load()
  }, [s])

  async function save(action, fields) {
    setPending(true)
    try {
      await call(action, fields)
      setDraft(null)
      toast("登录方式已更新")
      await load()
    } finally {
      setPending(false)
    }
  }
  async function update(provider, action) {
    const { id, name } = provider
    const body = {
      解绑: "解绑后，你将无法再使用这个账号快捷登录。请确保你仍可通过邮箱和密码登录。",
      停用: "所有用户将无法再使用此方式登录或绑定。已有绑定保留，重新启用后可继续使用。",
      删除: "将从平台删除此登录方式及应用凭据。仍有账号绑定时无法删除。",
    }[action]
    if (body && !(await confirm({ title: action + " " + name, body, danger: true, confirm: action }))) return
    try {
      if (action === "绑定") {
        setPending(true)
        await startLogin(id, "bind", call)
      } else if (action === "启用" || action === "停用") {
        await save("登录方式状态", { id, enabled: action === "启用" })
      } else await save(action + "登录方式", { id })
    } catch (err) {
      setPending(false)
      toast(err.message, "error")
    }
  }

  if (error)
    return (
      <Notice tone="red">
        {error}{" "}
        <Button variant="link" size="sm" onClick={load}>
          重新加载登录方式
        </Button>
      </Notice>
    )
  if (!data)
    return (
      <p role="status" className="text-slate-500">
        正在加载登录方式
      </p>
    )
  const managed = data.providers.some((p) => p.managedBinding)
  const personal = data.providers.filter((p) => p.bound || (!managed && p.enabled))
  const admin = s.user.root && data.admin
  if (!admin && !personal.length) return null
  return (
    <>
      <Panel
        title="我的快捷登录"
        description={
          managed
            ? "本账号使用校园身份登录，不能解绑或添加其他登录方式。"
            : "绑定后即可通过对应账号登录控制台和桌面端。请只绑定你本人控制的账号。"
        }
      >
        {!personal.length && <p className="px-5 pb-5 text-slate-500">暂无启用的登录方式</p>}
        {personal.map((p) => (
          <div
            key={p.id}
            className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-5 py-3"
          >
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <span className="font-medium wrap-anywhere">{p.name}</span>
              {p.managedBinding ? (
                <Badge tone="blue">校园身份</Badge>
              ) : (
                <Badge tone={p.bound ? "green" : "gray"}>{p.bound ? "已绑定" : "未绑定"}</Badge>
              )}
              {!p.enabled && <Badge tone="amber">平台已停用</Badge>}
            </div>
            {!managed && (
              <Button variant="secondary" disabled={disabled} onClick={() => update(p, p.bound ? "解绑" : "绑定")}>
                {!p.bound && <ExternalLink size={14} />}
                {p.bound ? "解绑" : "绑定"}
              </Button>
            )}
          </div>
        ))}
      </Panel>
      {!!admin && (
        <Panel
          title="平台登录方式"
          description="配置适用于全平台。仅开启首次登录自动开通的校园认证可以创建账号。已有账号请先登录后绑定。"
          actions={
            <Button disabled={disabled} onClick={() => setDraft({})}>
              <Plus size={15} />
              新增登录方式
            </Button>
          }
        >
          {data.providers.map((p) => (
            <div
              key={p.id}
              className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-5 py-4"
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium wrap-anywhere">{p.name}</span>
                  <Badge tone={p.enabled ? "green" : "gray"}>{p.enabled ? "已启用" : "已停用"}</Badge>
                  {p.type === "cas" && p.autoRegister && <Badge tone="blue">首次登录自动开通</Badge>}
                </div>
                <p className="mt-1 text-xs wrap-anywhere text-slate-500">
                  {p.type === "cas" ? "CAS" : p.type === "github" ? "GitHub" : "OAuth 2.0"} · {p.id} ·{" "}
                  {p.type === "cas"
                    ? p.publicKeyUrl
                      ? "网页认证与移动 JWT"
                      : "网页认证"
                    : p.configured
                      ? "已配置密钥"
                      : "未配置密钥"}
                </p>
              </div>
              <div className="flex gap-2">
                <Button size="sm" variant="secondary" disabled={disabled} onClick={() => setDraft(p)}>
                  编辑
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={disabled}
                  onClick={() => update(p, p.enabled ? "停用" : "启用")}
                >
                  {p.enabled ? "停用" : "启用"}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-red-700"
                  disabled={disabled}
                  onClick={() => update(p, "删除")}
                >
                  删除
                </Button>
              </div>
            </div>
          ))}
        </Panel>
      )}
      {!!admin && draft && (
        <Editor
          provider={draft}
          spaces={data.spaces ?? []}
          callbackBase={data.callbackBase}
          onClose={() => !pending && setDraft(null)}
          onSave={(fields) => save("保存登录方式", fields)}
          busy={disabled}
        />
      )}
    </>
  )
}
