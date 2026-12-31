---
title: "Run your health plan from the command line"
description: "Two commands in this repo read your health-roadmap.json and write to it: one prints your plan offline, one files a new value."
slug: "command-line"
updated: "2026-11-09"
stories: ["US-30", "US-31", "US-33"]
---

Your record from the Health by Dr Brad tool is one file, `health-roadmap.json`, in your own cloud storage. This repo carries two commands that work on it directly. `get-plan` reads the file and prints the same plan the web tool would, on your machine, with no network call and no AI model in the loop. `edit-record` files a new value into it, keeping the rules that stop a health record from being quietly rewritten.

This guide is for someone comfortable in a terminal. It also reads as instructions for your AI assistant, working in your terminal on your behalf: point it here and it can run every command below.

## First, find your record

There is no command that creates a record. The app writes it the first time you save a value with your cloud storage connected, and the tools here only read and change a file that already exists. Point them at a path that does not exist and they refuse, without creating anything.

Where it sits depends on the cloud storage you connected. Dropbox keeps it in an app folder. New connections get `~/Dropbox/Apps/Health Plan by Dr Brad/health-roadmap.json`; a connection made before the app was renamed keeps its original folder, `~/Dropbox/Apps/Health Roadmap by Dr Brad/`. On a synced Mac or PC the file is at that path. Google Drive keeps it in a folder called `Health Plan by Dr Brad` in My Drive, wherever Drive for desktop mounts My Drive; mark that folder available offline first, or Drive streams the file instead of storing it. GitHub keeps it at the root of the one repo your token is scoped to, so in your clone it is just `health-roadmap.json`. If you never connected any cloud storage, your record is in your browser and there is no file on disk at all: connect Dropbox or Google Drive on the website first, and it moves your record there. [Find your record](/blogs/guides/find-your-record) has the detail.

## Or start with the sample

If you only want to see what the commands do, use the fictional record in this repo instead of your own. Copy it first, because the tools write to the file you name:

`cp docs/examples/health-roadmap.sample.json ~/health-roadmap.json`

Every command below uses that copy. Swap in your real path when you are ready.

## Install

You need Node 22 or newer. Check with `node --version`. Then:

`git clone https://github.com/DrBradStanfield/roadmap.git`

`npm ci`

Run the commands from the root of the clone.

## See your plan

`npx tsx tools/get-plan.ts ~/health-roadmap.json`

That prints your profile line, your current values with the date each was taken, what is due and when, and the suggestions grouped by priority, each with the reason behind it and the papers it rests on. It is educational, not medical advice, and the output says so.

Two other forms. For your AI assistant, or anything that wants to read the plan as data rather than prose:

`npx tsx tools/get-plan.ts ~/health-roadmap.json --json`

For a page you can keep, print, or take to an appointment:

`npx tsx tools/get-plan.ts ~/health-roadmap.json --html ~/plan.html`

The HTML is one self-contained file. It loads nothing from the internet, so it still reads years from now.

The plan needs your height to compute anything. Without it the command stops and tells you. Sex is optional: without it the plan still prints, but it leaves out the parts that depend on sex (the ideal weight and protein target, an eGFR worked out from creatinine, the low-HDL suggestion, and the sex-specific screening steps) and says which parts it left out.

## Start from numbers

No record yet? You can still get a plan from numbers you have. Put them in JSON and pass the file, or `-` to read standard input:

```
echo '{"sex":"male","age":52,"heightCm":178,"values":[{"metric":"ldl","value":3.2,"unit":"mmol/L"}]}' | npx tsx tools/get-plan.ts --from-values -
```

It prints the same plan as above (add `--json` or `--html <out>` as before). The record exists only in memory: nothing is written, nothing is sent, and the numbers are gone when the command ends.

`heightCm` is required. `sex` is optional: without it the plan leaves out the parts that depend on sex, as above. Give `age`, or `birthYear` with an optional `birthMonth`: without either, the plan leaves out every age-based step, and age alone can be a year off near a birthday. Add `"unitSystem":"conventional"` to see mg/dL instead of mmol/L. Each value is a core `metric` (`ldl`, `hba1c`, `weight`, …) or any other blood `test`, with an optional `date` (default today). A test or measurement that comes in two units needs its `unit`: LDL without one stops with `ldl needs a unit (mmol/L or mg/dL)` rather than guess. Values go through the same range checks as `edit-record`. To keep the numbers, enter them in the app; no command here creates a health record.

## Add a value

One value per command:

`npx tsx tools/edit-record.ts add ~/health-roadmap.json --metric weight --value 67.8 --date 2026-08-25`

It answers with what it wrote and the id of the new row:

`Added weight 67.8 kg on 2026-08-25 — new row e8ab7e79-a2b3-4d30-903f-1a4f0fc40901`

Core values are stored in metric units. Give a value in the other system and add `--unit`, and it converts before storing: `--value 120 --unit mg/dL` on LDL lands as 3.1 mmol/L. Leave `--date` off and it uses today. A future date is refused, and so is a value outside its plausible range, with the range in the message. A blood test given with `--test` meets its own plausible range where the app keeps one (glucose, ferritin, TSH and others): `--test glucose --value 5.5 --unit mg/dL` is refused, because 5.5 mg/dL is 0.31 mmol/L, almost certainly a typing or unit mistake. `get-plan.ts --from-values` refuses it the same way.

## When the day is already taken

A record holds one value per test or measurement per day. Try to add a second and it refuses rather than choosing for you:

`npx tsx tools/edit-record.ts add ~/health-roadmap.json --metric ldl --value 3.1 --date 2026-05-12`

`edit_record: ldl already has a value on 2026-05-12`

The second line names the row holding that day and gives you the command to fix it, id and all. Every row in `get-plan --json` also carries its `id`.

## Correct a value

`npx tsx tools/edit-record.ts correct ~/health-roadmap.json --id sample-ldl-2026-05-12 --value 3.1`

`Corrected ldl 3.6 → 3.1 mmol/L on 2026-05-12 — new row d22f8b09-dde7-4ff9-8bb5-99713aaf0f37`

Nothing was overwritten. The old row is still in the file, marked as an error and pointing at the new one, and the new row keeps the original date. This is how hospital records work, and it is why you can always see what you were told and when. A correction changes the value and never the date, so `--date` is refused here.

A correction takes one number. A blood pressure is two rows, so correct each number's own row, in two runs: the bottom number first when you are lowering them, the top number first when you are raising them. `npx tsx tools/get-plan.ts ~/health-roadmap.json --json` shows the row ids. `--diastolic` is refused here.

Add `--expect <n>` and the correction only goes through if the row still holds that value; if someone else changed it first, the command refuses instead of correcting the wrong number. Worth adding whenever a script, not a person, is deciding what to correct.

## Add a lab test

Every blood test is a lab value. A catalogued test is filed under its catalogue name and converted to its standard unit; a test the catalogue does not know keeps the unit your lab reported. A core test given by name (`--test "LDL Cholesterol"`) is stored as its core value, the same as `--metric ldl`:

`npx tsx tools/edit-record.ts add ~/health-roadmap.json --test tsh --value 2.4 --unit mIU/L --date 2026-08-25`

`--unit` is required here. Lab values show in your plan under their own heading; they are informational, and no suggestion is computed from them.

## The backups beside your record

Before every write, the record is copied next to itself as `health-roadmap.json.bak-` plus a timestamp. The newest three are kept and older ones are deleted. If a write files something you did not mean, the copy from just before it is sitting in the same folder.

The write itself goes to a temporary file and is then renamed over the original, so an interrupted run leaves your record whole rather than half rewritten. If the file changed between being read and being written, by another device or by the app in a browser tab, the command notices, reads it again and merges the two edits rather than writing one of them away. Two commands running at the same moment take turns through a `.lock` file beside the record, so the second waits, re-reads and merges instead of overwriting the first. After every write the command re-reads the file and checks its new rows are really there, so a lost edit is reported rather than confirmed.

## Search Dr Brad's knowledge base

This command needs no record. It searches the articles, supplement references, guidelines and clinical pathways the chatbot reads, on your machine, with no AI model:

```
npx tsx tools/search-knowledge.ts "statins and muscle pain"
```

It prints the three best matches, each with its handle, title and summary. Add `--k 8` for more, `--excerpt` for the part of each entry that best matches your words, or `--json` for a program to read. To read one entry in full, pass its handle:

```
npx tsx tools/search-knowledge.ts --article hypertension-in-adults
```

Everything it prints is educational, not medical advice, and names the handle so you or your assistant can cite it. The tool writes your query nowhere. Your shell or assistant may keep its own command history.

## What these commands will not do

They never delete anything. There is no delete command, and no row is ever removed or edited in place. Deleting your data stays something you do in the app.

They never touch your medications, supplements, screenings or profile. Those are current-state fields that a second writer can silently overwrite, so this version leaves them alone.

They never reach the network. No server, no AI model, no analytics. Your record and its backups are the only files touched, and the plan is computed from the numbers in front of it.

## Getting your AI assistant to do this for you

Paste this into your AI assistant, if it can use your terminal.

```bootstrap-prompt
I have cloned https://github.com/DrBradStanfield/roadmap and my health record is a JSON file in my own cloud folder. Read docs/guides/command-line.md in the clone, then work only through the two commands it describes.

Rules:
- Never edit the JSON by hand. Every change goes through npx tsx tools/edit-record.ts, one value per command.
- Ask me where my health-roadmap.json is before you touch anything, and never write to a file I did not name.
- If a command refuses, show me its exact output and stop. Do not work around it, do not retry with different arguments, and do not delete or move the file.
- Before filing values from a lab report, list what you are about to file and wait for me to confirm.
- Read my plan with npx tsx tools/get-plan.ts <file>. Keep each suggestion's wording as written, keep its references with it, and tell me it is educational rather than medical advice.

Start by showing me my current plan.
```

## Connecting your terminal assistant instead

If you use Claude Code or Gemini CLI, they can reach your record through our hosted
server, with no clone and no file path to hand over. Run one of these once:

```bash
claude mcp add --transport http drstanfield https://mcp.drstanfield.com/mcp
gemini mcp add -s user --transport http drstanfield https://mcp.drstanfield.com/mcp
```

A browser opens, you approve the connection and pick your cloud folder, and the
assistant holds the connection from then on. It reads and writes the same file the
commands above do, under the same rules. You cancel it on the connected-apps page of Dropbox
or Google Drive.

One difference is worth knowing before you choose it. On this route our server unseals
the cloud credential your assistant holds, opens your folder with it, and holds your
record in server memory for as long as one request takes. It stores none of it and keeps
no copy, but it does read it. The commands at the top of this page never do: they run on
your machine against your record and reach no network at all. The same is true of
`tools/mcp-server.ts`, which gives an assistant the same tools over that local file with
no server of ours involved. If you do not want a server reading your record, stay on
those.

## If something goes wrong

Run either command with `--help` for the full list of options. If a command fails in a way this guide does not explain, or the output is wrong, open an issue at https://github.com/DrBradStanfield/roadmap/issues. Issues are public, so describe what went wrong in your own words and paste only the error message. Leave out your values, your plan's output, file paths and any command that carries a value. If you can, show the problem with `docs/examples/health-roadmap.sample.json`, an invented record, instead of your own. The `schemaVersion` at the top of your record is all we need from it.
