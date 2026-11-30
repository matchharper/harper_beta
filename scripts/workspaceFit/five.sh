#!/bin/sh
# The five opportunities from clearly wrong to clearly right (docs/evaluation/career-workspace-fit, E08~).
#   sh scripts/workspaceFit/five.sh <label-prefix> [runs] [grades, e.g. "1 3"]
prefix=$1; runs=${2:-3}; grades=${3:-"1 2 3 4 5"}
mkdir -p docs/evaluation/career-workspace-fit/runs
one() {
  pnpm -s eval:workspace-fit --label "$prefix-g$1" --variant floor80 --runs "$runs" --role "$2" --role-label "$3" \
    > "docs/evaluation/career-workspace-fit/runs/$prefix-g$1.log" 2>&1
}
started=0
for grade in $grades; do
  case $grade in
    1) one 1 fa80f46d-8040-44af-a9df-9e6b1941b29e "Search OS · [Search OS] FDE(Forward Deployed Engineer) 신입 채용" & ;;
    2) one 2 8706e5cb-5a77-4a8f-91d1-535550ada035 "워프스페이스 · LLM Engineer" & ;;
    3) one 3 e9a20d32-5b15-4cd5-acd6-67701363d241 "라이너 · AI Engineer(전문연구요원 가능)" & ;;
    4) one 4 ff8060f1-008a-4225-b938-25ad8c195997 "채널톡 · Applied AI Engineer" & ;;
    5) one 5 f7be314a-1c50-5bed-b60c-7c63f441606c "OpenAI · Forward Deployed Engineer - Seoul" & ;;
  esac
  started=$((started + 1))
  [ $((started % 3)) -eq 0 ] && wait
done
wait
for grade in $grades; do python3 scripts/workspaceFit/show.py "$prefix-g$grade"; done
