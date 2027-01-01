// Use one table definition for both engines, including the order of legacy columns.
const definition = `
create table if not exists users(email text primary key, password text, root integer default 0,status text not null default '正常');
create table if not exists login_providers(
 id text primary key, name text not null, config text not null, scope text not null,
 sealed text not null, enabled integer not null, revision text not null
);
create table if not exists login_identities(
 provider text not null references login_providers(id), subject text not null,
 email text not null references users(email) on delete cascade,
 primary key(provider,subject), unique(provider,email)
);
create table if not exists sessions(hash text primary key,email text references users,expires integer);
create table if not exists device_sessions(
 session text primary key references sessions(hash) on delete cascade,
 device_name text, remembered integer not null, created integer not null, refreshed integer not null,
 access_hash text unique, access_expires integer not null
);
create table if not exists device_refreshes(
 hash text primary key, session text not null references device_sessions(session) on delete cascade,
 used integer not null default 0
);
create index if not exists device_refresh_session on device_refreshes(session);
create unique index if not exists device_refresh_current on device_refreshes(session) where used=0;
create table if not exists cas_sessions(
 hash text primary key references sessions(hash) on delete cascade,
 provider text not null references login_providers(id) on delete cascade
);
create table if not exists client_settings(
 slot text primary key, revision text not null, brand text not null, config text not null, logo text not null
);
create table if not exists client_skills(
 id text primary key, name text not null, description text not null, body text not null,
 version integer not null, sha256 text not null, published integer not null,
 revision text not null, updated integer not null
);
create table if not exists client_releases(
 channel text not null, version text not null, sha256 text not null, state text not null, time integer not null,
 primary key(channel,version)
);
create table if not exists client_builds(
 id text primary key, name text not null, version text not null, channel text not null,
 state text not null, created integer not null, updated integer not null, detail text not null,
 preset text not null, lease text not null default '', sha256 text not null default '', size integer not null default 0
);
create unique index if not exists build_versions on client_builds(channel,version) where state in ('排队中','构建中','已完成');
create table if not exists client_build_logs(
 job text not null references client_builds(id) on delete cascade, step integer not null,
 node text not null, time integer not null, level text not null, message text not null,
 primary key(job,step)
);
create table if not exists spaces(id integer primary key,name text unique,budget integer default 0,balance integer default 0 check(balance between 0 and 9000000000000),plan text,expires integer default 0,quota integer default 0,used integer default 0 check(used between 0 and quota),status text not null default '正常');
create table if not exists campus_enrollment(
 provider text primary key references login_providers(id) on delete cascade,
 space integer not null references spaces(id),
 budget integer not null check(budget between 1 and 100000000)
);
create table if not exists campus_accounts(
 email text primary key references users(email) on delete cascade,
 provider text not null,
 foreign key(provider,email) references login_identities(provider,email)
);
create table if not exists members(space integer references spaces,email text references users,role text,budget integer default 0,primary key(space,email));
create table if not exists removed_budgets(space integer references spaces,email text references users,budget integer not null,primary key(space,email));
create table if not exists client_passes(
 id integer primary key autoincrement, hash text unique not null,
 session text not null references sessions(hash) on delete cascade,
 space integer not null, email text not null,
 foreign key(space,email) references members(space,email) on delete cascade
);
create index if not exists passes_session on client_passes(session);
create table if not exists keys(id integer primary key,space integer references spaces,email text references users,name text,prefix text,hash text unique,revoked integer default 0,hidden integer not null default 0);
create table if not exists providers(name text primary key,slot text,enabled integer);
create table if not exists provider_credentials(
 name text primary key references providers(name) on delete cascade,
 url text not null, sealed text not null
);
create table if not exists models(name text primary key,provider text references providers,remote text,price integer,enabled integer);
create table if not exists model_profiles(model text primary key references models(name) on delete cascade,source text,profile text not null);
create table if not exists model_code_modes(model text primary key references models(name) on delete cascade,mode text not null check(mode in ('on','off')));
create table if not exists grants(space integer references spaces,model text references models,primary key(space,model));
create index if not exists models_provider on models(provider);
create index if not exists grants_model on grants(model);
create table if not exists plans(name text primary key,days integer,quota integer);
create table if not exists billing_settings(
 slot text primary key check(slot='platform'), mode text not null check(mode in ('internal','commercial')), revision text not null
);
create table if not exists ledger(id integer primary key,space integer references spaces,email text,ref text,route text,model text,amount integer,state text,tokens integer,closed integer,time integer,
 mode text not null default 'commercial',cost integer,outcome text,unique(space,ref));
create index if not exists charges on ledger(space,state,time);
create table if not exists audit(id integer primary key,space integer,email text,action text,target text,time integer);
create index if not exists events on audit(space,id);
`
export const tables = [
  "users",
  "login_providers",
  "login_identities",
  "spaces",
  "campus_enrollment",
  "campus_accounts",
  "members",
  "removed_budgets",
  "sessions",
  "device_sessions",
  "device_refreshes",
  "cas_sessions",
  "client_settings",
  "client_skills",
  "client_releases",
  "client_builds",
  "client_build_logs",
  "client_passes",
  "keys",
  "providers",
  "provider_credentials",
  "models",
  "model_profiles",
  "model_code_modes",
  "grants",
  "plans",
  "billing_settings",
  "ledger",
  "audit",
] as const
export const identities = ["spaces", "client_passes", "keys", "ledger", "audit"]
export const legacyColumns = [
  ["users", "status", "text not null default '正常'"],
  ["spaces", "status", "text not null default '正常'"],
  ["keys", "hidden", "integer not null default 0"],
  ["ledger", "mode", "text not null default 'commercial'"],
  ["ledger", "cost", "integer"],
  ["ledger", "outcome", "text"],
] as const

export function schema(postgres: boolean) {
  const sql = postgres
    ? definition
        .replaceAll("integer", "bigint")
        .replace(/bigint primary key( autoincrement)?/g, "bigint generated by default as identity primary key")
    : definition
  return sql
    .split(";")
    .map((statement) => statement.trim())
    .filter(Boolean)
}
