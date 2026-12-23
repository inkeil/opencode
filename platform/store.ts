import { Database } from "bun:sqlite"
import { randomBytes } from "node:crypto"

process.umask(0o077)
export const db = new Database(Bun.env.PLATFORM_DB || "platform.sqlite", { create: true, strict: true })
db.exec(`
pragma journal_mode=WAL;
pragma busy_timeout=5000;
pragma foreign_keys=on;
create table if not exists users(email text primary key, password text, root integer default 0);
create table if not exists sessions(hash text primary key,email text references users,expires integer);
create table if not exists spaces(id integer primary key,name text unique,budget integer default 0,balance integer default 0 check(balance between 0 and 9000000000000),plan text,expires integer default 0,quota integer default 0,used integer default 0 check(used between 0 and quota));
create table if not exists members(space integer references spaces,email text references users,role text,budget integer default 0,primary key(space,email));
create table if not exists removed_budgets(space integer references spaces,email text references users,budget integer not null,primary key(space,email));
create table if not exists client_passes(
 id integer primary key autoincrement, hash text unique not null,
 session text not null references sessions(hash) on delete cascade,
 space integer not null, email text not null,
 foreign key(space,email) references members(space,email) on delete cascade
);
create index if not exists passes_session on client_passes(session);
create table if not exists keys(id integer primary key,space integer references spaces,email text references users,name text,prefix text,hash text unique,revoked integer default 0);
create table if not exists providers(name text primary key,slot text,enabled integer);
create table if not exists provider_credentials(
 name text primary key references providers(name) on delete cascade,
 url text not null, sealed text not null
);
create table if not exists models(name text primary key,provider text references providers,remote text,price integer,enabled integer);
create table if not exists grants(space integer references spaces,model text references models,primary key(space,model));
create index if not exists models_provider on models(provider);
create index if not exists grants_model on grants(model);
create table if not exists plans(name text primary key,days integer,quota integer);
create table if not exists ledger(id integer primary key,space integer references spaces,email text,ref text,route text,model text,amount integer,state text,tokens integer,closed integer,time integer,unique(space,ref));
create index if not exists charges on ledger(space,state,time);
create table if not exists audit(id integer primary key,space integer,email text,action text,target text,time integer);
create index if not exists events on audit(space,id);
`)
// Migrate existing single-file installations in place. Keep revoked key IDs for ledger references.
db.transaction(() => {
  for (const [table, column, type] of [
    ["users", "status", "text not null default '正常'"],
    ["spaces", "status", "text not null default '正常'"],
    ["keys", "hidden", "integer not null default 0"],
  ] as const) {
    if (!rows("select 1 from pragma_table_info(?) where name=?", table, column).length)
      db.exec("alter table " + table + " add column " + column + " " + type)
  }
}).immediate()
type Param = string | number
export function rows<T = Record<string, Param>>(sql: string, ...args: Param[]) {
  return db.query<T, Param[]>(sql).all(...args)
}
export function run(sql: string, ...args: Param[]) {
  return db.query(sql).run(...args)
}
export function fail(status: number, message: string, code?: string): never {
  throw new Response(JSON.stringify({ error: { message, type: "platform_error", code } }), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  })
}
export function secret() {
  return randomBytes(32).toString("hex")
}
export function hash(s: string) {
  return new Bun.CryptoHasher("sha256").update(s).digest("hex")
}
export function log(space: number, email: string, action: string, target: string) {
  run("insert into audit(space,email,action,target,time) values(?,?,?,?,?)", space, email, action, target, Date.now())
}
export function month(time = Date.now()) {
  const now = new Date(time)
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)
}
export function finish(id: number, tokens?: number) {
  db.transaction(() => {
    const hold = rows<{ space: number; amount: number }>(
      "select space,amount from ledger where id=? and state='预占'",
      id,
    )[0]
    if (!hold) return
    if (tokens === undefined) run("update spaces set balance=balance-?,used=used-1 where id=?", hold.amount, hold.space)
    run(
      "update ledger set state=?,tokens=?,closed=? where id=?",
      tokens === undefined ? "已释放" : "已结算",
      tokens ?? 0,
      Date.now(),
      id,
    )
  }).immediate()
}
// Only recover after the hard upstream deadline, including across process restarts.
function recover() {
  rows<{ id: number }>("select id from ledger where state='预占' and time<?", Date.now() - 240000).forEach((x) =>
    finish(x.id),
  )
  run("delete from sessions where expires<=?", Date.now())
}
recover()
setInterval(recover, 60000).unref()
