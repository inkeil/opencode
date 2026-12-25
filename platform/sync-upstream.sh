#!/usr/bin/env bash
set -euo pipefail

branch=agent-platform
apply=0
push=0
from_origin=0

fail() { printf '停止同步：%s\n' "$*" >&2; exit 1; }
usage() {
  echo '用法：bash platform/sync-upstream.sh [--from-origin] [--apply [--push]]'
  echo '默认只预检。--apply 合并到当前工作分支，--push 同时发布，--from-origin 使用已同步的 origin/dev。'
}
for opt in "$@"; do
  case "$opt" in
    --apply) apply=1 ;;
    --push) push=1 ;;
    --from-origin) from_origin=1 ;;
    -h|--help) usage; exit 0 ;;
    *) usage >&2; fail "未知参数 $opt" ;;
  esac
done
(( !push || apply )) || fail '--push 必须与 --apply 一起使用'

cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
[[ $(git rev-parse --is-shallow-repository) == false ]] || fail '需要完整历史，请先执行 git fetch --unshallow origin'

check_worktree() {
  local state status
  [[ $(git symbolic-ref --quiet --short HEAD) == "$branch" ]] || fail "请先切换到 $branch"
  for state in MERGE_HEAD CHERRY_PICK_HEAD REVERT_HEAD REBASE_HEAD rebase-merge rebase-apply sequencer BISECT_START; do
    [[ ! -e $(git rev-parse --git-path "$state") ]] || fail "请先结束当前 Git 操作 ($state)"
  done
  status=$(git status --porcelain=v1 --untracked-files=normal --ignore-submodules=none) || fail '无法检查工作区'
  [[ -z $status ]] || fail '工作区存在未提交或未跟踪文件'
}

check_url() {
  local repo=$1 url=$2
  case "${url%.git}" in
    "https://github.com/$repo"|"git@github.com:$repo"|"ssh://git@github.com/$repo"|"ssh://git@ssh.github.com:443/$repo") ;;
    *) fail "远程地址不唯一或不指向 github.com/$repo，请检查 git remote -v" ;;
  esac
}

# 固定远端提交，避免后台 fetch 覆盖 FETCH_HEAD 或变更本地分支。
fetch_tip() {
  local ref oid
  ref=$(git ls-remote --exit-code --refs "$1" "refs/heads/$2") || fail "无法读取 $1 的 $2"
  oid=${ref%%$'\t'*}
  [[ $ref == "$oid"$'\t'"refs/heads/$2" ]] || fail "远程 $1 未返回唯一且准确的 $2 引用"
  if ! git cat-file -e "$oid^{commit}" 2>/dev/null; then
    git fetch --quiet --no-write-fetch-head --no-tags --no-recurse-submodules --refmap= "$1" "$oid" || fail "无法获取 $1 的 $2"
  fi
  git rev-parse --verify "$oid^{commit}"
}

check_worktree
head=$(git rev-parse HEAD)
check_url inkeil/opencode "$(git remote get-url --all origin)"
if (( push )); then
  check_url inkeil/opencode "$(git remote get-url --push --all origin)"
  [[ $(git config --bool --get remote.origin.mirror) != true ]] || fail 'origin 配置为 mirror，不能安全推送'
fi
source_repo=https://github.com/anomalyco/opencode.git
if (( !from_origin )); then
  if git remote | grep -Fxq upstream; then
    check_url anomalyco/opencode "$(git remote get-url --all upstream)"
    source_repo=upstream
  else
    check_url anomalyco/opencode "$(git ls-remote --get-url "$source_repo")"
  fi
fi

mirror=$(fetch_tip origin dev)
remote_head=$(fetch_tip origin "$branch")
git merge-base --is-ancestor "$remote_head" "$head" || fail "本地 $branch 落后或已分叉，请先核对并整合 origin/$branch"
tip=$mirror
if (( !from_origin )); then
  tip=$(fetch_tip "$source_repo" dev)
  git merge-base --is-ancestor "$mirror" "$tip" || fail 'origin/dev 无法快进到上游 dev，请人工核对镜像'
fi

base=$(git merge-base "$head" "$tip") || fail '工作分支与来源没有共同祖先'
printf '来源 dev %s，镜像待更新 %s 个提交，工作分支待合并 %s 个提交，本地待发布 %s 个提交。\n' \
  "$tip" "$(git rev-list --count "$mirror..$tip")" "$(git rev-list --count "$head..$tip")" "$(git rev-list --count "$remote_head..$head")"
if [[ $base != "$tip" ]]; then
  git diff --quiet "$base" "$tip" -- platform/ || fail '上游改动涉及 platform/，请人工评审'
  if ! preview=$(git merge-tree --write-tree --name-only "$head" "$tip"); then
    printf '%s\n' "$preview" >&2
    fail '合并预检失败，工作分支未改变。请核对冲突或 Git 版本'
  fi
  refresh=0
  if ! git diff --quiet "$head" "${preview%%$'\n'*}" -- packages/core/src/models-dev/snapshot.txt; then
    refresh=1
    echo '模型目录有更新，合并时将用 Bun 离线重建 platform/models-dev.json。'
  fi
  if (( apply )); then
    check_worktree
    [[ $(git rev-parse HEAD) == "$head" ]] || fail '预检后 HEAD 已变化，请重新执行'
    if (( refresh )); then
      command -v bun >/dev/null || fail '请安装 Bun 以更新模型目录'
      git merge --no-ff --no-commit --no-overwrite-ignore -m "chore(platform): merge upstream dev into $branch" "$tip"
      bun --no-env-file platform/sync-models.ts --from-index || fail '模型目录生成失败，合并尚未提交。请检查上游格式或用 git merge --abort 退出'
      git add -- platform/models-dev.json
      git commit --no-edit
    else
      git merge --no-ff --no-edit --no-overwrite-ignore -m "chore(platform): merge upstream dev into $branch" "$tip"
    fi
    head=$(git rev-parse HEAD)
  fi
else
  echo '工作分支已包含来源提交。'
fi

if (( !apply )); then
  echo '预检结束，未合并、未推送。'
elif (( push )); then
  check_worktree
  [[ $(git rev-parse HEAD) == "$head" ]] || fail '推送前 HEAD 已变化，请重新执行'
  refs=()
  if [[ $mirror != "$tip" ]]; then refs+=("$tip:refs/heads/dev"); fi
  if [[ $head != "$remote_head" ]]; then refs+=("$head:refs/heads/$branch"); fi
  if (( ${#refs[@]} )); then
    git push --atomic --no-follow-tags --recurse-submodules=no origin "${refs[@]}"
  else
    echo '远端已是当前版本，无需推送。'
  fi
else
  echo '本地同步完成，未推送。'
fi
