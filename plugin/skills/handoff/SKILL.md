---
name: handoff
description: Save where this job stands so a fresh session can carry on from the exact next step. Use when the user wants to stop for the day, hand over, or start a new session.
argument-hint: "[what the next session should do first]"
---

Call the save_progress tool with the whole picture. Write for someone who has not seen this conversation.

- **goal**: what the user asked for, in their words, with every requirement still in force.
- **done**: each finished step and how it was checked. Work you did not check goes under left, marked "done, not checked".
- **left**: what remains, in order, and anything waiting on the user.
- **decisions**: what was chosen or refused, and why.
- **files**: full paths of files made or changed.
- **next**: the one next step, exact enough to start on. $ARGUMENTS

Save lasting decisions with the remember tool too. Then tell the user it is saved and where, and that in a new session they can say "carry on" or type `/demigod:pickup`. If a save failed, say so plainly and paste the notes into your reply.
