---
name: narrate-story
description: Generate the audio narration for a story or a date
---

- Story text found in `src/data/stories/<year>/<date>.md`.
- Audio should go in `src/audio/<year>/<date>.opus`.
- Use `audioGen.ts` for calling Elevenlabs API.
  - Use `prepareText` to prepare the story text before calling `narrate`.
  - Each story is short enough to fit in a single `narrate` request.
  - Use voice `sKb8eicbLlrSA7FfisJx` (PetePro).
  - Use the default model.
  - Format: opus, bitrate 24k.
  - Pass `previousRequestIds` if narrating multiple stories, to ensure continuity of voice.
    Take requestId from the previous narrate result.
  - Use `saveNarration` to save the output of `narrate`.
- The API key lives in the `.env` so should be already available to you. Run scripts from the repo root.
- You can use `<repo>/tmp/` for temporary scripts.
- Generation spends ElevenLabs credits - don't retry endlessly, stop and ask.
- Use Bun, not Node.
- Do not edit the stories in any way.
- Do not commit the audio unless asked.
