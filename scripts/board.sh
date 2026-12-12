#!/usr/bin/env bash
# Move issues on the team board (the SatcherInstitute org project used for tracker work).
#
#   scripts/board.sh set <issue-number> "<Status>"   # Backlog | Up Next | In Progress | Done
#   scripts/board.sh add <issue-number>              # put the issue on the board, status unchanged
#
# The board needs GitHub GraphQL, which cloud sessions refuse. In a cloud session this
# dispatches .github/workflows/boardMove.yml instead, which makes the same calls with its own
# GitHub App token. Callers should report a failure and carry on, never stop.
# The GraphQL documents below use $variables that GraphQL, not the shell, must see.
# shellcheck disable=SC2016
set -euo pipefail

PROJECT_ID="PVT_kwDOBCaVcM4BeXhW"
STATUS_FIELD_ID="PVTSSF_lADOBCaVcM4BeXhWzhYyS0g"

usage() { echo "usage: scripts/board.sh set <issue> <Backlog|Up Next|In Progress|Done> | add <issue>" >&2; exit 2; }

CMD="${1:-}"; ISSUE="${2:-}"; STATUS="${3:-}"
[[ "$ISSUE" =~ ^[0-9]+$ ]] || usage
case "$CMD" in
  set)
    case "$STATUS" in
      "Backlog") OPTION_ID="f75ad846" ;;
      "Up Next") OPTION_ID="d6a0bd53" ;;
      "In Progress") OPTION_ID="47fc9ee4" ;;
      "Done") OPTION_ID="98236657" ;;
      *) usage ;;
    esac ;;
  add) ;;
  *) usage ;;
esac

if [ "${CLAUDE_CODE_REMOTE:-}" = "true" ]; then
  # Cloud sessions can't reach the org project; hand the move to the boardMove.yml workflow
  TARGET="${STATUS:-add}"
  if gh api -X POST 'repos/{owner}/{repo}/actions/workflows/boardMove.yml/dispatches' \
       -f ref=main -f "inputs[issue]=$ISSUE" -f "inputs[status]=$TARGET" > /dev/null; then
    echo "Board: requested #$ISSUE -> $TARGET through boardMove.yml (its run in Actions shows the result)"
  else
    echo "Board: skipped #$ISSUE (couldn't start boardMove.yml; move it by hand or from a local session)"
  fi
  exit 0
fi

REPO=$(gh api 'repos/{owner}/{repo}' -q .full_name)

# The issue's node id, then each project item as "<project id>:<item id>"
OUT=$(gh api graphql \
  -f query='query($owner: String!, $name: String!, $number: Int!) {
    repository(owner: $owner, name: $name) { issue(number: $number) {
      id projectItems(first: 20) { nodes { id project { id } } } } } }' \
  -f owner="${REPO%/*}" -f name="${REPO#*/}" -F number="$ISSUE" \
  -q '.data.repository.issue | .id + " " + ([.projectItems.nodes[] | .project.id + ":" + .id] | join(" "))')
NODE_ID=${OUT%% *}
ITEM_ID=$(tr ' ' '\n' <<<"$OUT" | grep "^$PROJECT_ID:" | cut -d: -f2 | head -1 || true)

if [ -z "$ITEM_ID" ]; then
  ITEM_ID=$(gh api graphql \
    -f query='mutation($project: ID!, $content: ID!) {
      addProjectV2ItemById(input: { projectId: $project, contentId: $content }) { item { id } } }' \
    -f project="$PROJECT_ID" -f content="$NODE_ID" -q .data.addProjectV2ItemById.item.id)
  echo "Board: added #$ISSUE"
fi

if [ "$CMD" = "set" ]; then
  gh api graphql \
    -f query='mutation($project: ID!, $item: ID!, $field: ID!, $option: String!) {
      updateProjectV2ItemFieldValue(input: { projectId: $project, itemId: $item, fieldId: $field,
        value: { singleSelectOptionId: $option } }) { projectV2Item { id } } }' \
    -f project="$PROJECT_ID" -f item="$ITEM_ID" -f field="$STATUS_FIELD_ID" -f option="$OPTION_ID" > /dev/null
  echo "Board: #$ISSUE -> $STATUS"
fi
