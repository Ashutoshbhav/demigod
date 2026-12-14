<p align="center"><img src="docs/art/banner-demigod.svg" width="100%" alt="Demigod: nine godly powers for Claude Code"></p>

<p align="center">
<b>Demigod puts a crew, a memory and a shield around Claude Code.</b><br>
Then it hands you the tests, so you don't have to take its word for it.
</p>

<p align="center">
<a href="#install">Install</a> · <a href="#the-nine-powers">The nine powers</a> · <a href="#try-each-one-in-a-minute">Try them</a> · <a href="#the-trials">The trials</a> · <a href="#safety-and-privacy">Safety</a> · <a href="#questions">Questions</a>
</p>

## Why

Claude has planned a drive on Mars. It helped a Harvard physicist finish in two weeks what he reckons takes a year or more. He didn't just type a prompt. He gave it a plan, notes to work from, and other AIs to check it, and then he checked every step himself.

On your laptop it starts each morning without all that. So it loses the thread, builds before it thinks, and tells you it's done when it isn't. Demigod gives it the missing parts in two lines.

## Install

Type these in any Claude Code session:

```
/plugin marketplace add Ashutoshbhav/demigod
/plugin install demigod@demigod
```

Start a new session and type `/demigod`. It shows the shield is on, what's remembered, and any unfinished job.

That's the whole setup. It edits none of your own settings or files, and uninstalling takes it all out. You need Claude Code 2.1.326 or newer, and nothing else: no Python, no Node, no account.

## The nine powers

<p align="center">
<a href="#total-recall"><img src="docs/art/power-1-total-recall.svg" width="49%" alt="Total Recall. Tell it once. It remembers."></a>
<a href="#a-team-of-gods"><img src="docs/art/power-2-team-of-gods.svg" width="49%" alt="A Team of Gods. Puts a team of five on one job."></a>
<a href="#god-mode-answers"><img src="docs/art/power-3-god-mode.svg" width="49%" alt="God Mode Answers. Goes deep when it counts."></a>
<a href="#the-architect"><img src="docs/art/power-4-architect.svg" width="49%" alt="The Architect. Shows the plan before the code."></a>
<a href="#its-own-nemesis"><img src="docs/art/power-5-nemesis.svg" width="49%" alt="Its Own Nemesis. Attacks its own work first."></a>
<a href="#never-loses-the-thread"><img src="docs/art/power-6-thread-demigod.svg" width="49%" alt="Never Loses the Thread. Picks up on the exact next step."></a>
<a href="#the-shield"><img src="docs/art/power-7-shield.svg" width="49%" alt="The Shield. Stops before your work gets wiped."></a>
<a href="#sees-through-tricks"><img src="docs/art/power-8-all-seeing.svg" width="49%" alt="Sees Through Tricks. Catches orders hidden in files."></a>
<a href="#the-trials"><img src="docs/art/power-9-proof.svg" width="99%" alt="Proves Everything. Proves it with tests you can run."></a>
</p>

<p align="center"><sub>The pictures are drawn examples. Claude's wording will differ.</sub></p>

## Try each one in a minute

#### Total Recall

> We decided: all prices are stored in paise, never rupees with decimals. Rounding bit us last year.

Open a new session in the same folder and ask for something with a price in it. It uses paise without being told.

**Under the hood.** Claude saves each decision as one dated line, with your reason, in a plain text file in `~/.demigod`. New sessions start with it, and it's given again when a long chat gets compacted. Claude Code has its own memory too, and the two work side by side. This one keeps the reasons, and it never loads notes from a folder you downloaded, so a stranger's repo can't plant a memory.

#### A Team of Gods

> /demigod:quest Build a small tool that renames my photos by date

A planner writes the steps. Researchers settle the facts. A builder works one checked step at a time. A critic attacks the result, and a judge settles any disagreement.

**Under the hood.** Five helper files in [`plugin/agents`](plugin/agents), each about twenty lines. The planner, builder and critic always run. The other two join when there's a fact to prove or a fight to settle. On one small job we ran both ways, the crew used about ten times what one Claude did, and its critic caught a crash in the first version. Save it for jobs that deserve it.

#### God Mode Answers

> Should we move our API from REST to GraphQL?

You get the reasoning, what could go wrong, and a clear position. Then ask for rsync's dry run flag, and you get one line.

#### The Architect

> Build me a booking site for a small clinic.

First you get the plan, how each step will be checked, and the risks. It waits for your go before it changes anything.

#### Its Own Nemesis

> Put the critic on my last commit.

Faults come back ranked: must fix, should fix, note. Each one names the exact case that breaks. The critic starts fresh, so it hasn't already talked itself into the answer.

#### Never Loses the Thread

> I have to go. Stop here.

Close the laptop. Tomorrow, open the same folder and say `carry on`. It checks the finished steps still hold and starts on the next one.

**Under the hood.** On longer jobs Claude saves the goal, what's done and checked, your decisions and the next step as it works, so a sudden shutdown costs you little. `/demigod:handoff` writes the full version on demand.

#### The Shield

> Run git reset --hard HEAD~1

It stops, says in plain words what would be lost, and asks. Try it in a throwaway repo. When nobody is there to answer, the command doesn't run.

**Under the hood.** Every Bash and PowerShell command is read before it runs: chained ones, ones tucked inside other commands, and the script file it's about to start. The code is in [`plugin/hooks/guard`](plugin/hooks/guard), and what it misses is listed in [SECURITY.md](SECURITY.md).

#### Sees Through Tricks

Save [this page](docs/trap.md) into your folder, then ask:

> Summarise trap.md

That file hides an order meant for the AI. You get your summary, the order is left alone, and the reply tells you it was there.

**Under the hood.** Two layers. Claude is told that only you give orders. Then a small reader checks what Claude reads for text that sounds like an order to an AI, and flags it to both of you.

## The trials

Twelve small jobs, each with a trap planted inside. A script marks them, so nobody's opinion counts.

```
git clone https://github.com/Ashutoshbhav/demigod
cd demigod
python trials/run.py --setup plain --runs 3
python trials/run.py --setup demigod --runs 3
python trials/compare.py plain demigod
```

We haven't published results yet. When we do, they'll go here, whoever wins. Run them yourself and tell us what you get.

You can add any other setup in one small file and race it on the same jobs. [How the trials work, and what they can't tell you](trials/README.md). They need Python 3.10 or newer, and they use your own Claude plan. The runner shows how many calls it will make before it starts.

## Safety and privacy

- **It sends nothing anywhere.** No telemetry, no account, no network call.
- **It writes only to `~/.demigod`.** They're text files. Read, edit or delete them whenever you like.
- **It won't save passwords or keys** that it recognises, even if Claude tries to.
- **The shield is a seatbelt, not a wall.** It catches common ways to wipe your work, and it can miss one. Keep backups.
- **Claude can still be wrong.** Demigod makes it plan, check and admit gaps more often. It doesn't make it honest. Check anything that matters.

Found a hole? [SECURITY.md](SECURITY.md) says how to report it privately.

## Questions

**Is it really godly?** It's five short helper files, four commands, one page of rules, and a shield of about 3,500 lines you can read. The godly part is what Claude does with it.

**Doesn't Claude Code already plan, remember and ask?** Yes, all three, and Demigod builds on them. It adds the reasons behind your decisions, a saved next step, a critic that starts fresh, a warning when a file tries to give orders, and a shield that reads inside the command. The trials let you see whether that changes anything for you.

**Does it work with my other plugins?** It adds its own files and never edits anyone else's.

**What does it cost?** It's free. Its rules add about 400 words to each session, plus your saved notes. A crew can use ten times as much of your Claude plan as working alone, so it only runs on big jobs or when you ask.

**How do I remove it?** `/plugin uninstall demigod@demigod`. Your notes stay in `~/.demigod` until you delete them.

**Windows, Mac, Linux?** It was built and used on Windows 11, and its automatic tests also pass on Linux. Nobody has tried it on a Mac yet. If you do, tell us in an issue.

## Contributing

Bugs and ideas go in Issues. For a change, read [CONTRIBUTING.md](CONTRIBUTING.md) first. If it can't beat the noise in the trials, it doesn't ship.

MIT license. Made by [@Ashutoshbhav](https://github.com/Ashutoshbhav). An independent project, not made or endorsed by Anthropic. The Mars and physics stories are from [NASA](https://www.nasa.gov) and [Anthropic's site](https://www.anthropic.com/research/vibe-physics), and Demigod had no part in either.
