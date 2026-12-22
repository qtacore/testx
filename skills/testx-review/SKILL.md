---
name: testx-review
description: Process TestX diff review comments submitted from testxify. Use when the user asks to handle review feedback, when comments were submitted in `testx testxify --review`, or when an agent should wait for and address the next review round.
---

# TestX review comments

TestX stores diff review comments in a local, Git-excluded review store. A human
writes draft comments in `testxify`'s Review view and submits them as an immutable
round. The agent claims the round, edits the test cases, validates them, and replies
to every comment. Only a human confirms a comment as resolved or reopens it.

## Workflow

1. Fetch the next submitted round:

   ```bash
   testx review next --format=json
   ```

   When the user asks you to wait for new comments in an active session, use:

   ```bash
   testx review next --wait --timeout=60 --agent=<your-name> --format=json
   ```

   The response is `{ "ok": true, "round": ... }`. If `round` is `null`, no round is
   pending; report that and stop.

2. For each comment in `round.comments`:

   - Read the comment `body`, optional `category`/`severity`, and `anchor`:
     `kind` is `case`, `field`, `tag`, `step`, `dir`, or `round`; `file`, `caseId`,
     `field`, `tag`, `stepIndex`, `stepField`, `dir`, `side` (`base` or `head`), and
     `quote` identify the exact semantic target. A `dir` anchor targets a directory:
     `dir` is the directory path (`""` for the repository root), `file` is that
     directory's `.testx.yaml`, and `field` (optional) names a metadata field such as
     `title`, `description`, or `meta`. Directory grouping comments have no `field`;
     edit the directory's `.testx.yaml` when the comment asks for metadata changes.
     `anchorStatus` is `valid`, `changed`, `relocated`, or `outdated`: `outdated` and
     `changed` anchors still need a reply (check the quoted context and current file;
     never silently drop such comments).
   - Open the relevant case file and make the smallest change that addresses the
     comment. Handle comments about the same file together, but do not modify
     unrelated cases or files.
   - For a `needs-info` comment, make no speculative edits; explain what is missing.
   - For a `declined` comment, explain why the feedback should not be applied.
   - Do not edit the review store (`.git/testx/reviews/**`) by hand.

3. Validate and format every changed case before replying:

   ```bash
   testx validate
   testx fmt
   testx fmt --check
   ```

   Keep validation output and changed file paths for your replies.

4. Reply to every comment in the round with a structured result:

   ```bash
   testx review reply <comment-id> \
     --outcome=addressed \
     --summary="What you changed and why" \
     --file=cases/example.testx.yaml \
     --case=<case-id> \
     --agent=<your-name> \
     --format=json
   ```

   Allowed outcomes:

   - `addressed`: the case was changed to address the comment.
   - `needs-info`: the comment is unclear or needs a human decision; explain the
     question in `summary` and do not guess.
   - `declined`: the feedback should not be applied; explain why in `summary`.

   Reply to every comment in the claimed round, including comments you declined or
   could not act on. Do not leave a comment without a reply.

5. Stop after replying. Do not resolve comments yourself, even when your change is
   complete. A human reviews your replies in `testxify` and marks each comment
   `resolved` or `reopen`. If a human reopens a comment, the round returns to
   `submitted` and `testx review next` will return it to you again.

## Rules

- Never run a command that resolves or reopens comments; only the human UI confirms
  resolution. There is no `testx review resolve` command, and the store must not be
  edited directly.
- Never claim a comment is `addressed` without actually changing the case and running
  `testx validate` / `testx fmt`.
- Do not commit, push, or rewrite Git history as part of processing review comments
  unless the user explicitly asks.
- If `testx review` exits with an error code (`TX401`-`TX407`), report the code and
  message instead of retrying blindly. `TX406` means another agent holds the store
  lock or the claim is stale; do not force it.
- Summarize the round id, each comment id and outcome, and the files changed in your
  final response.
