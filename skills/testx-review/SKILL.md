---
name: testx-review
description: Process TestX diff review comments submitted from testxify. Use when the user asks to handle review feedback, when comments were submitted in `testx testxify --review`, when an agent should make the review UI available to a human, or when an agent should wait for and automatically process the next review round.
---

# TestX review comments

TestX stores diff review comments in a local, Git-excluded review store. A human
writes draft comments in `testxify`'s Review view and submits them as an immutable
round. The agent claims the round, edits the test cases, validates them, and replies
to every comment. Only a human confirms a comment as resolved or reopens it.

## Workflow

1. Make sure the review service is running and give the human a connection.

   Check the default URL first:

   ```bash
   curl -sS "http://127.0.0.1:4173/api/review/state?range=HEAD..WORKTREE"
   ```

   - `"enabled": true` means a review-mode `testxify` server is already running.
   - `"enabled": false` means a read-only server occupies the port; do not use it
     for review comments.
   - A connection error means no server is running.

   If no review-mode server is running, start one in the background so the same
   session can keep waiting:

   ```bash
   testx testxify --review --port=4173 --format=json
   ```

   If port 4173 is occupied by a read-only instance or another service, use
   `--port=0` (or another free port) and read the actual `url` from the JSON output.
   Keep the server running while the human reviews; it serves the live working tree,
   so edits do not need a restart. Give the human the link to the Review view for the
   changes under discussion, for example:

   ```text
   http://127.0.0.1:4173/?view=review&range=HEAD..WORKTREE
   ```

   Tell the human to comment in the Review view and submit the round in the Issues
   tab. If the human already started a server, reuse it instead of starting a second
   instance.

2. Fetch the next submitted round:

   ```bash
   testx review next --format=json
   ```

   When the user asks you to wait for new comments in an active session, use:

   ```bash
   testx review next --wait --timeout=60 --agent=<your-name> --format=json
   ```

   The response is `{ "ok": true, "round": ... }`. If `round` is `null`, no round is
   pending: for a one-shot request, report that and stop. If the user asked you to
   wait for or automatically process rounds, repeat the `--wait` call while the
   session is active instead of stopping after one timeout, and continue waiting
   after each round has been answered.

   `--wait` watches the review store (recursive `fs.watch` plus a fallback poll) and
   claims a submitted or reopened round atomically before returning, so there is no
   need for a separate claim command or a manual sleep loop. Always use `--wait`
   rather than rapidly polling without it, and do not run parallel `review next`
   processes because they can conflict on the claim.

3. For each comment in `round.comments`:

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

4. Validate and format every changed case before replying:

   ```bash
   testx validate
   testx fmt
   testx fmt --check
   ```

   Keep validation output and changed file paths for your replies.

5. Reply to every comment in the round with a structured result:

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

6. Stop processing this round after replying. Do not resolve comments yourself, even
   when your change is complete. A human reviews your replies in `testxify` and marks
   each comment `resolved` or `reopen`. If a human reopens a comment, the round
   returns to `submitted` and the next `review next --wait` call returns it to you
   again. In continuous waiting mode, return to step 2 after replying; otherwise stop
   and let the human review.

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
