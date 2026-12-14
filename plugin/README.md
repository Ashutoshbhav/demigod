# Demigod

Gives Claude Code a memory, a crew of five, a plan, a critic, and a shield that asks before your work gets wiped.

Install it from any Claude Code session:

```
/plugin marketplace add Ashutoshbhav/demigod
/plugin install demigod@demigod
```

Start a new session and type `/demigod` to see that the shield is on, what is remembered, and any unfinished job. Commands: `/demigod:quest`, `/demigod:handoff`, `/demigod:pickup`, `/demigod:remember`. Notes are kept as plain text in `~/.demigod`. It needs Claude Code 2.1.326 or newer and nothing else. It edits none of your own settings or files and sends nothing anywhere.

The full guide, the tests and the list of what the shield misses are in the [main repository](https://github.com/Ashutoshbhav/demigod).
