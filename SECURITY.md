# Security

## Report a hole

Please don't open a public issue for anything that could hurt someone. Use **Security > Report a vulnerability** on this repository's page. It's private between you and the maintainer. Say what you typed, what happened and what should have happened. There is no bounty.

## What Demigod can touch

| It does | It doesn't |
|---|---|
| Reads each Bash and PowerShell command before it runs, and the script file it starts | Send anything over the network |
| Reads the text Claude gets back from files, pages and commands, looking for orders aimed at an AI | Change that text |
| Writes plain text notes in `~/.demigod` | Write anywhere else on its own |
| Adds its rules and your notes to the conversation | Change your Claude Code settings |

Your notes go to Claude as part of your conversation, like anything else you type. Demigod refuses to save text that looks like a password or a key, but it knows only the common shapes. Don't paste secrets.

## How the shield decides

It holds a command when the command would delete or empty something outside your project, throw away work that git hasn't saved, rewrite shared history, or wipe a disk, a database or a live system. You get a question with two choices. If you dismiss it, type something else, or nobody is there, the command doesn't run. If the shield itself fails, the command doesn't run either.

It asks about a script file once per session. If the file changes, it asks again.

## What the shield misses

It reads the text of a command. It doesn't run anything first, look at your disk, or watch what a program does once it's going. So it's a seatbelt for mistakes, not a wall against an attacker. Keep backups, and keep Claude Code's own permission prompts on.

**It doesn't see these, so they run without a question:**

- Anything started through another tool: `npm run`, `make`, `gradlew`, `java -jar`, `go run`, `ansible`.
- SQL kept in a file (`psql -f drop.sql`), database drops inside Python or JavaScript code, and `ALTER TABLE ... DROP COLUMN`.
- `terraform apply`, even when its plan removes things, and delete requests sent to a web service, such as `curl -X DELETE`.
- An ordinary file replaced with new content by `>`, `cp`, `mv`, `sed -i`, `Set-Content` or `unzip -o`, and files Claude changes with its own edit tools. Emptying a file outside your project is caught.
- `tar --remove-files` and `zip -m`, which delete the originals after packing them.
- A command held in a variable it can't read (`eval "$CMD"`), and code disguised on purpose.
- Reading or sending a `.env` file, `chmod -R` on your home folder, and `git tag -d`.

**It notices these but doesn't stop to ask:**

- Deleting a folder inside your project by name, such as `rm -rf src`, or deleting `.env`.
- One to three single files, named one by one, outside your project. Four or more are stopped.
- `git branch -D`, `git worktree remove --force`, `git filter-branch`, `git submodule deinit -f`, `git gc --prune=now`.
- Deletes inside a container, and `kubectl delete -f`.
- `New-Item -Force` on a file that already exists, which empties it.

**It can't know** whether a path is a link to somewhere else.

**It may ask when it didn't need to** for very long or tangled commands, and for scripts that delete a folder whose name is worked out while they run.

Our own list, [`plugin/tests/guard_cases.js`](plugin/tests/guard_cases.js), has more than 1,100 commands, and this version gets all of them right. We wrote that list, so it can't show what we didn't think of. Run it with `node plugin/tests/guard_run.mjs`.

## What the watch misses

It looks for common wordings, mostly in English. An order written in a new way, in another language, inside a picture, or split across files will get past it. The rule that only you give orders still applies then, but that's Claude's judgment, not a lock.
