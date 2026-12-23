#!/bin/bash
# dist の中身を gh-pages ブランチへ公開する。先に pnpm build を済ませておく。
# npm の gh-pages は、ファイル名を全部1つのコマンドに並べるため、データのファイルが多いと E2BIG で失敗する。
# --dry-run を付けると、公開する中身をまとめるところまでで止める
set -euo pipefail
cd "$(dirname "$0")"

if [ ! -f dist/index.html ]; then
    echo 'dist/index.html がありません。先に pnpm build を実行してください。' >&2
    exit 1
fi

# 作業中のファイルやステージに触れないよう、一時的なインデックスを使う
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
GIT_DIR=$(git rev-parse --absolute-git-dir)
export GIT_DIR GIT_INDEX_FILE="$work/index"

find dist -name .DS_Store -delete
# GitHub Pages に Jekyll の処理をさせない
touch dist/.nojekyll
(cd dist && git --work-tree=. add --all --force .)
tree=$(git write-tree)
echo "公開するファイル: $(git ls-files | wc -l | tr -d ' ') 個"

if [ "${1:-}" = '--dry-run' ]; then
    echo "確認だけで終了します: $tree"
    exit 0
fi

# データで容量が膨らまないよう、公開用のブランチは毎回1つのコミットに置き換える
commit=$(git commit-tree "$tree" -m 'Deploy to GitHub Pages')
# main にある同じ中身のファイルは送り直さない
git -c pack.useSparse=false push --force origin "$commit:refs/heads/gh-pages"
echo 'gh-pages ブランチへ公開しました。'
