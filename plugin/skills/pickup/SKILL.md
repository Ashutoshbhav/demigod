---
name: pickup
description: Carry on with the unfinished job saved in an earlier session. Use when the user says carry on, continue, pick up where we left off, or asks where things stand.
---

The unfinished job was given to you at the start of this conversation, under "An unfinished job was saved". If it is not there, tell the user nothing unfinished is saved for this folder, and ask what they want to do.

1. Open the files it names and check that the finished steps still hold. Say plainly if something has changed since.
2. Tell the user in a few lines: the goal, what is done, the next step.
3. Start on the next step. Do not redo finished work. If the step needs something only the user can give, ask for it first.
4. Call save_progress after each finished step.
