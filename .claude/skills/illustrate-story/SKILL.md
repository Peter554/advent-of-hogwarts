---
name: illustrate-story
description: Generate the illustration for a story or a date
---

- Story text found in `src/data/stories/<year>/<date>.md`. Read it to find the scene to illustrate.
- Image should go in `src/images/<year>/<date>.<ext>`, where `<ext>` comes from the `mimeType` Gemini returns (usually `jpg`).
- Use `imageGen.ts` for calling the Gemini API.
  - Use `generateImage(prompt, referenceImages, { aspectRatio: "16:9", imageSize: "1K" })`.
  - Pass 2 to 4 reference images, each with a description of what to take from it.
    - Always first: `src/images/2025/2025-12-11.png`, a fixed anchor for the characters and the style. It shows all four friends with clear faces and their house colours, in a plain composition. Describe it as "the four friends, for their faces, hair and house colours, and the drawing style". Say to ignore its composition, the text on the book cover and the small star in the bottom corner.
    - Then the previous day's image from `src/images/<year>/`, for the current palette and style. If it doesn't exist (for example on Dec 1), skip it.
    - Add one more only if the scene needs a character who isn't one of the four friends (for example Amara, Wren or a professor): choose an earlier image that shows them.
- Prompt:
  - Style: warm, hand-inked storybook illustration (soft cel shading, visible ink outlines, rich colours), as in the existing images.
  - No text, lettering, signs or writing anywhere in the image, including on book spines and banners.
  - Clear focal point and a simple background; it must read on a phone screen.
  - Describe the characters in the scene using `context/characters.md` (hair, glasses, house colours), so they match earlier images.
- Generate up to 3 candidates into `<repo>/tmp/img/<year>/<date>-<variant>.<ext>`. Look at each with the Read tool before choosing: check there is no text in the image, the characters look right, and the scene matches the story. Then copy the chosen one to `src/images/`.
- The API key (`GEMINI_API_KEY`) lives in the `.env` so should be already available to you. Run scripts from the repo root.
- You can use `<repo>/tmp/` for temporary scripts.
- Generation spends Gemini credits - don't retry endlessly, stop and ask.
- Use Bun, not Node.
- Do not edit the stories in any way.
- Do not commit the images unless asked.
