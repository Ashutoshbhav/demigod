---
name: quest
description: Run one big job through the whole crew - plan, research, build, attack, judge
argument-hint: "[the job]"
disable-model-invocation: true
---

The job: $ARGUMENTS

If no job is given, ask for it and stop.

Run it in this order. Tell the user in one line when each stage starts.

1. **Plan.** Give demigod:planner the job and the folder. Show the user the plan, with any conflict or gap at the top. Wait for their yes if the plan would change or delete something that is hard to get back, or if a conflict needs their choice. Otherwise carry on.
2. **Save it.** Call save_progress with the goal, the steps and the next step. Update it after every finished step.
3. **Research.** For each fact the plan depends on and nobody has proved, send one demigod:researcher. Run them at the same time.
4. **Build.** Give demigod:builder one step at a time, with its check. Run steps together only when they touch different files.
5. **Attack.** Give demigod:critic the original job and the result. Do not tell it what you think of the work.
6. **Fix and attack again** until nothing serious is left, at most three rounds. If the critic and the builder disagree, demigod:judge decides.
7. **Report.** What was done, what was checked and the real result of each check, what was not checked, and anything the user must decide. Mark the job finished with save_progress.

The user typed this command because they want the crew. The planner, the builder and the critic always run, however small the job looks: keep their briefs short for a small one. Researchers run only when a fact needs proving, and the judge only when there is something to settle. Say in the report which of the five worked and what the critic found.
