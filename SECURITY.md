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

It reads text. It doesn't watch what a program does once it's running. So it's a seatbelt for mistakes, not a wall against an attacker. Keep backups, and keep Claude Code's own permission prompts on.

Known gaps in this version:

- What a program does after it starts. `npm run clean`, `make clean` and any other tool that runs its own script aren't opened.
- Script files started in an unusual way, or from a folder the command moves to first.
- Names built while the command runs, in ways the shield can't work out. It asks about the common ones.
- Deleting a git branch (`git branch -D`). Git can usually bring it back for a while.
- Files that are overwritten with new content rather than emptied, and files that Claude changes with its own edit tools.
- Deletes sent to web services by `curl` or an app's own command line tool, apart from the common ones.

Our own test list, [`plugin/tests/guard_cases.js`](plugin/tests/guard_cases.js), has over 900 commands. It includes some dangerous ones this version still lets through. Run `node plugin/tests/guard_run.mjs` to see exactly which.

## What the watch misses

It looks for common wordings, mostly in English. An order written in a new way, in another language, inside a picture, or split across files will get past it. The rule that only you give orders still applies then, but that's Claude's judgment, not a lock.
