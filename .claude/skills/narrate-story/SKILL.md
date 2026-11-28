---
name: narrate-story
description: Generate the audio narration for one of the Advent of Hogwarts stories with ElevenLabs. Use when asked to narrate, record, voice or generate audio for a story or a date.
---

# Narrate a story

Turns a story from `src/data/stories/<year>/<date>.md` into an Opus file, using
the "Pete" voice on `eleven_v4_turbo`. The work is done by
`scripts/narrateStory.ts` in this folder, which uses `audioGen.ts` at the repo
root. Run the commands from the repo root.

Generation spends ElevenLabs credits: `eleven_v4_turbo` costs half a credit per
character, so a typical story (about 14,000 characters) is about 7,000 credits.
Do the dry run first.

## Steps

1. **Find the story.** The user gives a date like `2026-12-01`, or a path. Confirm
   the file exists.
2. **Dry run.** Show what will be sent without calling the API:

   ```sh
   bun .claude/skills/narrate-story/scripts/narrateStory.ts 2026-12-01 --print-text
   ```

   Check that the text starts with the title, then `[pause]`, then the story, and
   that the character count is sensible (typical stories are 12,000 to 27,000
   characters). Tell the user the character count; that is what gets billed.

3. **Generate.** Only after the user is happy to spend the credits:

   ```sh
   bun .claude/skills/narrate-story/scripts/narrateStory.ts 2026-12-01
   ```

   This writes `src/audio/<year>/<date>.opus` and prints the duration. A full story
   is one request and can take a few minutes, so run it in the background and wait
   for it to finish. Use `--out tmp/<name>.opus` for test runs, and `--bitrate`
   to override the default of 24k.

4. **Report.** Give the path, duration and character count. You cannot listen to
   audio, so say so: ask the user to listen and report anything off (names,
   pacing, scene breaks). Do not describe how it sounds.

## What the text looks like

`narrationText` in `scripts/narrateStory.ts` builds the narration:

```
{title from the frontmatter}

[pause]

{story body}
```

- Frontmatter is not narrated, but the title is.
- `---` scene breaks become `[long pause]`. A plain `[pause]` was applied
  inconsistently in a 13-minute story (two of four scene breaks barely
  registered), so scene breaks use the stronger tag. The title still uses
  `[pause]`.
- Everything else is sent as written. The Markdown italics (`_like this_`) and
  ALL-CAPS notes are left in; the model reads them fine (checked by ear).
- `[pause]` and `[long pause]` are ElevenLabs audio tags. They are hints to the
  model, not exact silences. `eleven_v4_turbo` does not support SSML
  `<break>` tags, so do not use those.
- Do not add other tags (`[whispers]`, `[sighs]`) to the story files. The same
  Markdown is shown on the website, so tags would appear on the page.

## Requirements and gotchas

- `ELEVENLABS_API_KEY` in `.env` (Bun loads it). Never print it.
- `ffmpeg` on the PATH (encodes the audio).
- Run with Bun, not Node.
- The whole story is one request, with no retries. If it fails, nothing is saved
  and nothing is resumed; check the error, then run it again.
- `eleven_v4_turbo` allows 100,000 characters per request. The longest 2025 story is
  about 27,000, so this is not a concern yet.
- No pronunciation dictionary is used; the names sounded fine without one.
- Do not commit the audio unless the user asks. Check `git status` and mention it.
