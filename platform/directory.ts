import { fail, log, rows, run } from "./store"

export async function directory() {
  return {
    workspaces: await rows(
      `select s.id,s.name,s.status,s.plan,s.expires,s.balance,
       coalesce(m.total,0) members,coalesce(k.total,0) "activeKeys"
       from spaces s
       left join (select space,count(*) total from members group by space) m on m.space=s.id
       left join (select space,count(*) total from keys where revoked=0 group by space) k on k.space=s.id
       order by s.id desc`,
    ),
    accounts: await rows(
      `select u.email,u.root,u.status,i.subject "campusId",case when c.email is null then 0 else 1 end campus,
       coalesce(m.total,0) memberships,
       coalesce(m.managed,0) managed,coalesce(k.total,0) "activeKeys"
       from users u
       left join campus_accounts c on c.email=u.email
       left join login_identities i on i.provider=c.provider and i.email=c.email
       left join (select email,count(*) total,count(case when role='管理员' then 1 end) managed from members group by email) m on m.email=u.email
       left join (select email,count(*) total from keys where revoked=0 group by email) k on k.email=u.email
       order by u.root desc,u.email`,
    ),
  }
}

function field(value: unknown) {
  if (typeof value !== "string" || !value.trim() || value.length > 100 || /[\x00-\x1f]/.test(value))
    fail(400, "请检查必填项及长度")
  return value.trim()
}

function transition(action: string, status: string) {
  if (action.startsWith("恢复")) {
    if (status === "正常") fail(409, "已恢复，请刷新列表")
    return "正常"
  }
  if (status === "已删除") fail(409, "已删除，请先恢复")
  if (action.startsWith("删除")) return "已删除"
  if (status !== "正常") fail(409, "已停用，请刷新列表")
  return "停用"
}

// Called inside the platform administrator's write transaction, after authentication.
export async function directoryAction(
  action: string,
  data: Record<string, unknown>,
  email: string,
  digest: string,
): Promise<object | undefined> {
  if (["重命名工作区", "停用工作区", "恢复工作区", "删除工作区"].includes(action)) {
    const raw = data.targetId
    if ((typeof raw !== "string" && typeof raw !== "number") || !/^[1-9]\d*$/.test(String(raw)))
      fail(400, "请选择目标工作区")
    const id = Number(raw)
    if (!Number.isSafeInteger(id)) fail(400, "工作区编号无效")
    const item = (await rows<{ name: string; status: string }>("select name,status from spaces where id=?", id))[0]
    if (!item) fail(404, "工作区不存在")
    const target = "#" + id + " " + item.name
    if (action === "重命名工作区") {
      if (item.status === "已删除") fail(409, "请先恢复工作区")
      const name = field(data.name)
      if (item.name === name) fail(400, "请输入不同的新名称")
      if ((await rows("select 1 from spaces where name=?", name)).length)
        fail(409, "名称已占用，请同时检查已删除的工作区")
      await run("update spaces set name=? where id=?", name, id)
      await log(0, email, action, target + " → " + name)
    } else {
      const status = transition(action, item.status)
      if (status === "已删除" && (await rows("select 1 from ledger where space=? and state='预占' limit 1", id)).length)
        fail(409, "工作区还有请求处理中，待结算后再删除")
      await run("update spaces set status=? where id=?", status, id)
      if (status !== "正常") {
        // Sessions belong to the account. Revoke only this workspace's connections.
        await run("delete from client_passes where space=?", id)
        await run("update keys set revoked=1 where space=? and revoked=0", id)
      }
      await log(0, email, action, target)
    }
    return String(data.space) === String(id) ? { resetSpace: true } : {}
  }

  if (!["重置密码", "停用账号", "恢复账号", "删除账号"].includes(action)) return
  const target = field(data.email).toLowerCase()
  const user = (await rows<{ status: string; root: number }>("select status,root from users where email=?", target))[0]
  if (!user) fail(404, "账号不存在")
  if (target === email || user.root) fail(400, "不能管理本人或其他平台管理员账号")
  if (action === "重置密码") {
    if (user.status === "已删除") fail(409, "请先恢复账号")
    if ((await rows("select 1 from campus_accounts where email=?", target)).length)
      fail(403, "校园账号的密码由学校统一管理")
    if (!digest) fail(400, "请设置新密码")
    await run("update users set password=? where email=?", digest, target)
    await run("delete from sessions where email=?", target)
  } else {
    const status = transition(action, user.status)
    if (status !== "正常") {
      if ((await rows("select 1 from members where email=? and role='管理员' limit 1", target)).length)
        fail(409, "该账号仍是工作区管理员，请先在成员管理中调整角色")
      if (
        status === "已删除" &&
        (await rows("select 1 from ledger where email=? and state='预占' limit 1", target)).length
      )
        fail(409, "账号还有请求处理中，待结算后再删除")
      // client_passes.session uses ON DELETE CASCADE for web and desktop sign-outs.
      await run("delete from sessions where email=?", target)
      await run("update keys set revoked=1 where email=? and revoked=0", target)
    }
    await run("update users set status=? where email=?", status, target)
  }
  await log(0, email, action, target)
  return {}
}
